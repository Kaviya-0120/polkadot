import { Router } from "express";
import { analyzeRisk } from "../services/riskEngine.js";
import { evaluateViaPVM } from "../services/contractService.js";
import { eventStore } from "../services/eventStore.js";

export const analyzeRouter = Router();
const CRITICAL = parseFloat(process.env.CRITICAL_THRESHOLD || "85");

// ── POST /api/analyze-transaction ─────────────────────────────────────────
analyzeRouter.post("/analyze-transaction", async (req, res) => {
  try {
    const txData = req.body;
    if (!txData || (!txData.calldata && !txData.to && !txData.isXcm)) {
      return res.status(400).json({ error: "Transaction data required: calldata, to, or isXcm" });
    }

    const result = await analyzeRisk(txData);

    eventStore.emit("TRANSACTION_ANALYZED", {
      wallet:           txData.from || "unknown",
      score:            result.score,
      level:            result.level,
      pvmStage:         result.pvmResult?.pvmStage,
      ruleFlags:        result.ruleFlags,
      rulesFired:       result.rulesFired,
      defenseTriggered: result.defenseTrigger,
    });

    return res.json({ success: true, ...result });
  } catch (err) {
    console.error("Analysis error:", err);
    return res.status(500).json({ error: err.message });
  }
});

// ── POST /api/simulate-attack ─────────────────────────────────────────────
analyzeRouter.post("/simulate-attack", async (req, res) => {
  try {
    const { attackType, wallet = "0x1234567890abcdef1234567890abcdef12345678" } = req.body;

    const ATTACKS = {
      unlimited_approval: {
        from: wallet,
        to: "0xdeadbeef00000000000000000000000000000001",
        calldata: "0x095ea7b3000000000000000000000000deadbeef00000000000000000000000000000001" +
                  "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
        value: "0", contractAge: 6, isVerified: false,
        walletBalance: "2.5", txCountLastHour: 1,
      },
      drain_attack: {
        from: wallet,
        to: "0xdead000000000000000000000000000000000002",
        calldata: "0x853828b6",
        value: "2.4", contractAge: 2, isVerified: false,
        walletBalance: "2.5", txCountLastHour: 12, recipientFlagged: true,
      },
      xcm_attack: {
        from: wallet,
        to: "0x0000000000000000000000000000000000000800",
        calldata: "0x01020304",
        value: "50", isXcm: true, xcmCountLast10Min: 7,
        xcmValueUsd: 150000, walletBalance: "55", txCountLastHour: 8,
      },
      velocity_attack: {
        from: wallet,
        to: "0xabcdef1234567890abcdef1234567890abcdef12",
        calldata: "0xa9059cbb",
        value: "0.1", contractAge: 500, isVerified: true,
        walletBalance: "2", txCountLastHour: 18,
      },
      safe_transaction: {
        from: wallet,
        to: "0x6b175474e89094c44da98b954eedeac495271d0f",
        calldata: "0xa9059cbb000000000000000000000000abcdef1234567890abcdef1234567890abcdef12" +
                  "0000000000000000000000000000000000000000000000000de0b6b3a7640000",
        value: "0", contractAge: 2000, isVerified: true,
        walletBalance: "5", txCountLastHour: 2,
      },
    };

    const txData = ATTACKS[attackType] ?? ATTACKS.safe_transaction;
    const result = await analyzeRisk(txData);

    let defenseResult = null;
    if (result.score >= CRITICAL) {
      defenseResult = {
        action: "WALLET_FLAGGED",
        txHash: `0xmock_defense_${Date.now().toString(16)}`,
        wallet,
        score: result.score,
        timestamp: new Date().toISOString(),
      };
    }

    eventStore.emit("ATTACK_SIMULATED", {
      attackType,
      wallet,
      score:            result.score,
      level:            result.level,
      pvmStage:         result.pvmResult?.pvmStage,
      ruleFlags:        result.ruleFlags,
      rulesFired:       result.rulesFired,
      defenseTriggered: result.defenseTrigger,
      txHash:           defenseResult?.txHash,
    });

    res.json({ success: true, attackType, ...result, defenseResult });
  } catch (err) {
    console.error("Simulation error:", err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/pvm-evaluate — direct PVM engine call, no contract write ─────
analyzeRouter.post("/pvm-evaluate", async (req, res) => {
  try {
    const wallet = req.body.from || "0x0000000000000000000000000000000000000000";
    const result = await evaluateViaPVM(wallet, req.body);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

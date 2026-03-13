// backend/src/services/riskEngine.js
// PVM-first risk pipeline.
// Order: SecurityOracle on-chain → pvm-risk-engine dev server → inline fallback
// Rust HTTP + AI are enrichment only (analytics, non-blocking).

import fetch from "node-fetch";
import { evaluateViaPVM, decodeRuleFlags } from "./contractService.js";

const PVM_URL  = process.env.PVM_ENGINE_URL  || "http://localhost:3003";
const RUST_URL = process.env.RUST_ENGINE_URL || "http://localhost:3001";
const AI_URL   = process.env.AI_MODEL_URL    || "http://localhost:3002";
const CRITICAL = parseFloat(process.env.CRITICAL_THRESHOLD || "85");

// ── Stage 1: PVM evaluation (authoritative score) ──────────────────────────
async function pvmEvaluate(wallet, txData) {
  // 1a. On-chain SecurityOracle → PolkaVM precompile
  try {
    const result = await evaluateViaPVM(wallet, txData);
    if (result && result.score !== undefined) return { ...result, pvmStage: result.source };
  } catch (err) {
    console.warn("[PVM] On-chain call failed:", err.message);
  }

  // 1b. pvm-risk-engine dev server (same Rust logic, off-chain)
  try {
    const body = {
      method_sig:           txData.calldata?.slice(0, 10) ?? null,
      approval_amount:      txData.calldata?.length >= 74 ? "0x" + txData.calldata.slice(42, 74) : null,
      is_unknown_contract:  !txData.to || txData.isUnknownContract || false,
      contract_age_hours:   txData.contractAge ?? 720,
      is_verified:          txData.isVerified !== false,
      transfer_value_wei:   txData.value ? String(Math.floor(parseFloat(txData.value) * 1e18)) : "0",
      wallet_balance_wei:   txData.walletBalance
                              ? String(Math.floor(parseFloat(txData.walletBalance) * 1e18))
                              : "1000000000000000000",
      tx_count_last_hour:   txData.txCountLastHour ?? 0,
      recipient_flagged:    txData.recipientFlagged ?? false,
      gas_price_gwei:       txData.gasPriceGwei ?? 30,
      avg_gas_price_gwei:   txData.avgGasPriceGwei ?? 30,
      is_xcm_transfer:      txData.isXcm ?? false,
      xcm_count_last_10min: txData.xcmCountLast10Min ?? 0,
      xcm_value_usd:        txData.xcmValueUsd ?? 0,
    };
    const res = await fetch(`${PVM_URL}/pvm/evaluate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const d = await res.json();
      return {
        pvmStage:        "pvm-dev-server",
        source:          "pvm-dev-server",
        score:           d.score,
        scoreScaled:     d.score_scaled,
        level:           d.level,
        levelName:       d.level_name,
        ruleFlags:       d.rule_flags,
        ruleFingerprint: d.rule_fingerprint,
        rulesFired:      (d.rules_fired || []).map(r => r.name),
        abiHex:          d.abi_hex,
        defenseTrigger:  d.score >= CRITICAL,
        engine:          d.engine,
      };
    }
  } catch (err) {
    console.warn("[PVM] Dev server unavailable:", err.message);
  }

  // 1c. Inline Rust-logic fallback (deterministic, no network)
  return inlineFallback(wallet, txData);
}

// ── Stage 2: Rust HTTP enrichment (optional analytics) ────────────────────
async function rustEnrich(txData) {
  try {
    const res = await fetch(`${RUST_URL}/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        method_signature:     txData.calldata?.slice(0, 10) ?? null,
        approval_amount:      txData.calldata?.length >= 74 ? "0x" + txData.calldata.slice(42, 74) : null,
        is_unknown_contract:  !txData.to,
        contract_age_hours:   txData.contractAge ?? 720,
        is_verified_contract: txData.isVerified !== false,
        transfer_value_eth:   parseFloat(txData.value || "0"),
        wallet_balance_eth:   parseFloat(txData.walletBalance || "1"),
        tx_count_last_hour:   txData.txCountLastHour ?? 0,
        recipient_flagged:    txData.recipientFlagged ?? false,
        gas_price_gwei:       txData.gasPriceGwei ?? 30,
        avg_gas_price_gwei:   30,
        is_xcm_transfer:      txData.isXcm ?? false,
        xcm_transfer_count_10min: txData.xcmCountLast10Min ?? 0,
        xcm_value_usd:        txData.xcmValueUsd ?? 0,
      }),
      signal: AbortSignal.timeout(3000),
    });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}

// ── Stage 3: AI enrichment (optional analytics) ────────────────────────────
async function aiEnrich(txData) {
  try {
    const res = await fetch(`${AI_URL}/predict`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(txData),
      signal: AbortSignal.timeout(3000),
    });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}

// ── Main export ────────────────────────────────────────────────────────────
export async function analyzeRisk(txData) {
  const wallet = txData.from || "0x0000000000000000000000000000000000000000";

  const [pvmResult, rustResult, aiResult] = await Promise.all([
    pvmEvaluate(wallet, txData),
    rustEnrich(txData),
    aiEnrich(txData),
  ]);

  const score     = pvmResult.score ?? 0;
  const levelName = pvmResult.levelName ?? toLevel(score);

  return {
    score,
    level:          levelName,
    pvmResult,
    rustResult:     rustResult ?? null,
    aiResult:       aiResult   ?? null,
    rulesFired:     pvmResult.rulesFired    ?? [],
    ruleFlags:      pvmResult.ruleFlags     ?? 0,
    ruleFingerprint:pvmResult.ruleFingerprint ?? 0,
    defenseTrigger: score >= CRITICAL,
    explanation:    `PVM: ${levelName} ${score}/100 [${pvmResult.pvmStage}]` +
                    (pvmResult.rulesFired?.length ? ` · Rules: ${pvmResult.rulesFired.join(", ")}` : ""),
    pipeline: {
      pvmSource:  pvmResult.pvmStage  ?? "unknown",
      rustOnline: !!rustResult,
      aiOnline:   !!aiResult,
    },
  };
}

// ── Inline fallback — matches Rust lib.rs evaluate_risk() exactly ──────────
function inlineFallback(wallet, txData) {
  const sig   = (txData.calldata?.slice(0, 10) ?? "0x00000000").toLowerCase();
  const APPROVE = "0x095ea7b3";
  const DRAINS  = ["0x853828b6", "0xd9caed12", "0x2e1a7d4d"];

  let score = 0, flags = 0;

  if (sig === APPROVE) {
    const amt = txData.calldata?.slice(42, 74) ?? "";
    if (/^f+$/i.test(amt) || amt === "f".repeat(64)) { score += 70; flags |= 1; }
  }
  if (DRAINS.includes(sig))                            { score += 50; flags |= 2; }
  if (!txData.to || txData.isUnknownContract)          { score += 15; flags |= 4; }
  if ((txData.contractAge ?? 720) < 72)                { score += 25; flags |= 8; }
  if (txData.isVerified === false)                     { score += 10; flags |= 16; }
  if ((txData.txCountLastHour ?? 0) > 10)              { score += 30; flags |= 64; }
  if (txData.recipientFlagged)                         { score += 50; flags |= 128; }
  const val = parseFloat(txData.value || "0");
  const bal = parseFloat(txData.walletBalance || "1");
  if (bal > 0 && val / bal > 0.8)                      { score += 40; flags |= 32; }
  if (txData.isXcm && (txData.xcmCountLast10Min ?? 0) >= 6)    { score += 40; flags |= 512; }
  if (txData.isXcm && (txData.xcmValueUsd ?? 0) > 100000)      { score += 30; flags |= 1024; }

  score = Math.min(score, 100);
  const level = score >= 85 ? 3 : score >= 60 ? 2 : score >= 30 ? 1 : 0;
  const LEVELS = ["SAFE", "MEDIUM", "HIGH", "CRITICAL"];

  return {
    pvmStage:       "inline-fallback",
    source:         "pvm-inline-fallback",
    score,
    scoreScaled:    score * 100,
    level,
    levelName:      LEVELS[level],
    ruleFlags:      flags,
    ruleFingerprint:flags ^ 0x9e3779b9,
    rulesFired:     decodeRuleFlags(flags),
    defenseTrigger: score >= CRITICAL,
    engine:         "protego-pvm-rust/1.0.0-inline",
    wallet,
  };
}

function toLevel(s) {
  return s >= 85 ? "CRITICAL" : s >= 60 ? "HIGH" : s >= 30 ? "MEDIUM" : "SAFE";
}

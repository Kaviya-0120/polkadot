import { Router } from "express";
import fetch from "node-fetch";
import { eventStore } from "../services/eventStore.js";

export const statsRouter = Router();

const PVM_URL  = process.env.PVM_ENGINE_URL  || "http://localhost:3003";
const RUST_URL = process.env.RUST_ENGINE_URL || "http://localhost:3001";
const AI_URL   = process.env.AI_MODEL_URL    || "http://localhost:3002";
const HUB_RPC  = process.env.POLKADOT_HUB_RPC;

async function probe(url, timeout = 2000) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeout) });
    return res.ok;
  } catch { return false; }
}

// ── GET /api/engine-status ─────────────────────────────────────────────────
statsRouter.get("/engine-status", async (req, res) => {
  const [pvmDev, rustHttp, aiModel] = await Promise.all([
    probe(`${PVM_URL}/pvm/health`),
    probe(`${RUST_URL}/health`),
    probe(`${AI_URL}/health`),
  ]);

  // Check on-chain connection by attempting a JSON-RPC eth_blockNumber call
  let pvmOnChain = false;
  if (HUB_RPC && HUB_RPC !== "https://rpc.polkadot-hub.network") {
    try {
      const r = await fetch(HUB_RPC, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", method: "eth_blockNumber", params: [], id: 1 }),
        signal: AbortSignal.timeout(3000),
      });
      pvmOnChain = r.ok;
    } catch {}
  }

  const pvmMode = pvmOnChain
    ? "on-chain SecurityOracle"
    : pvmDev
    ? "pvm-dev-server"
    : "inline-fallback";

  res.json({
    pvmOnChain,
    pvmDevServer: pvmDev,
    rustHttp,
    aiModel,
    pvmMode,
    mockContracts: process.env.MOCK_CONTRACTS === "true",
  });
});

// ── GET /api/pvm-status ────────────────────────────────────────────────────
statsRouter.get("/pvm-status", async (req, res) => {
  try {
    const r = await fetch(`${PVM_URL}/pvm/health`, { signal: AbortSignal.timeout(3000) });
    if (r.ok) {
      const data = await r.json();
      return res.json({ success: true, online: true, ...data });
    }
  } catch {}
  res.json({
    success: true, online: false,
    service: "protego-pvm-risk-engine",
    mode: "inline-fallback",
    note: "Start with: cd pvm-risk-engine && ./build-pvm.sh server",
  });
});

// ── GET /api/dashboard-stats ───────────────────────────────────────────────
statsRouter.get("/dashboard-stats", (req, res) => {
  const all      = eventStore.getRecent(500);
  const analyzed = all.filter(e => ["TRANSACTION_ANALYZED", "ATTACK_SIMULATED"].includes(e.type));
  const xcm      = all.filter(e => e.type === "XCM_EVENT");
  const critical = analyzed.filter(e => e.data?.level === "CRITICAL");
  const defended = analyzed.filter(e => e.data?.defenseTriggered);

  res.json({
    totalAnalyzed:      analyzed.length,
    criticalThreats:    critical.length,
    xcmEventsMonitored: xcm.length,
    defensesTriggered:  defended.length,
  });
});

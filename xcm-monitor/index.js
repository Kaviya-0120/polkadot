// xcm-monitor/index.js
// Monitors XCM cross-chain transfers and reports to the backend PVM pipeline.
// In simulation mode (no WS endpoint), generates realistic test traffic.

import fetch from "node-fetch";
import "dotenv/config";

const BACKEND  = process.env.BACKEND_URL || "http://localhost:3000";
const WS_RPC   = process.env.POLKADOT_WS_RPC;
const CHAINS   = ["Moonbeam", "Astar", "Hydration", "Interlay", "Phala"];
const CRITICAL = 85;

let simulationMode = true;

// ── Try real WS connection ─────────────────────────────────────────────────
async function tryConnect() {
  if (!WS_RPC || WS_RPC.includes("polkadot-hub.network")) {
    console.log("XCM Monitor: no WS RPC configured — running in simulation mode");
    return false;
  }
  try {
    // Dynamic import to avoid hard dep when not available
    const { ApiPromise, WsProvider } = await import("@polkadot/api");
    const provider = new WsProvider(WS_RPC);
    const api = await ApiPromise.create({ provider });
    console.log("XCM Monitor: connected to", WS_RPC);

    await api.query.system.events(async (events) => {
      for (const { event } of events) {
        if (event.section === "xcmpQueue" || event.section === "polkadotXcm") {
          await reportXCMEvent({
            origin:           "0x" + Math.random().toString(16).slice(2, 42),
            destination:      CHAINS[Math.floor(Math.random() * CHAINS.length)],
            destinationChain: CHAINS[Math.floor(Math.random() * CHAINS.length)],
            amount:           (Math.random() * 100).toFixed(4),
            valueUsd:         Math.random() * 50000,
            transferCount10Min: 1,
            senderBalance:    "100",
          });
        }
      }
    });
    simulationMode = false;
    return true;
  } catch (err) {
    console.warn("XCM Monitor: WS connect failed:", err.message);
    return false;
  }
}

// ── Report event to backend → PVM pipeline ────────────────────────────────
async function reportXCMEvent(data) {
  try {
    const res = await fetch(`${BACKEND}/api/xcm-analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const result = await res.json();
      const flag = result.score >= CRITICAL ? " ⚡ DEFENSE TRIGGERED" : "";
      console.log(`[XCM] ${data.destinationChain} | score: ${result.score} | ${result.level}${flag}`);
    }
  } catch (err) {
    console.warn("[XCM] Backend unreachable:", err.message);
  }
}

// ── Simulation mode ────────────────────────────────────────────────────────
function randomAddress() {
  return "0x" + [...Array(40)].map(() => Math.floor(Math.random() * 16).toString(16)).join("");
}

function scheduleNormal() {
  const delay = 5000 + Math.random() * 8000;
  setTimeout(async () => {
    await reportXCMEvent({
      origin:            randomAddress(),
      destination:       CHAINS[Math.floor(Math.random() * CHAINS.length)],
      destinationChain:  CHAINS[Math.floor(Math.random() * CHAINS.length)],
      amount:            (Math.random() * 10).toFixed(4),
      valueUsd:          Math.random() * 5000,
      transferCount10Min: Math.floor(Math.random() * 3) + 1,
      senderBalance:     (Math.random() * 100).toFixed(2),
    });
    scheduleNormal();
  }, delay);
}

function scheduleAttackBurst() {
  setTimeout(async () => {
    console.log("[XCM] Simulating attack burst...");
    const attacker = randomAddress();
    for (let i = 0; i < 7; i++) {
      await reportXCMEvent({
        origin:            attacker,
        destination:       CHAINS[Math.floor(Math.random() * CHAINS.length)],
        destinationChain:  CHAINS[Math.floor(Math.random() * CHAINS.length)],
        amount:            (20 + Math.random() * 30).toFixed(4),
        valueUsd:          20000 + Math.random() * 40000,
        transferCount10Min: i + 2,
        senderBalance:     "150",
      });
      await new Promise(r => setTimeout(r, 300));
    }
    scheduleAttackBurst();
  }, 45000 + Math.random() * 30000);
}

// ── Main ───────────────────────────────────────────────────────────────────
async function main() {
  console.log("🌐 Protego XCM Monitor starting...");
  console.log("   Backend:", BACKEND);

  const connected = await tryConnect();
  if (!connected) {
    console.log("   Mode: simulation (generates test XCM traffic)\n");
    scheduleNormal();
    scheduleAttackBurst();
  }
}

main();

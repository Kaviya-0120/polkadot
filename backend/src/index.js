import "dotenv/config";
import express from "express";
import cors from "cors";
import { analyzeRouter } from "./routes/analyze.js";
import { defenseRouter } from "./routes/defense.js";
import { xcmRouter }     from "./routes/xcm.js";
import { statsRouter }   from "./routes/stats.js";
import { eventStore }    from "./services/eventStore.js";
import { initContracts } from "./services/contractService.js";

const app  = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: "1mb" }));

app.get("/health", (req, res) => res.json({
  status:    "ok",
  service:   "protego-backend",
  version:   "2.0.0",
  pvmMode:   process.env.MOCK_CONTRACTS === "true" ? "mock" : "live",
  timestamp: new Date().toISOString(),
}));

app.use("/api", analyzeRouter);
app.use("/api", defenseRouter);
app.use("/api", xcmRouter);
app.use("/api", statsRouter);

app.get("/api/events/stream", (req, res) => {
  res.setHeader("Content-Type",  "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection",    "keep-alive");
  res.flushHeaders();
  const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
  eventStore.subscribe(send);
  eventStore.getRecent(20).forEach(send);
  req.on("close", () => eventStore.unsubscribe(send));
});

initContracts();

app.listen(PORT, () => {
  console.log(`\n🛡️  Protego Backend v2.0 — http://localhost:${PORT}`);
  console.log(`   PVM Engine URL:   ${process.env.PVM_ENGINE_URL  || "http://localhost:3003"}`);
  console.log(`   Mock contracts:   ${process.env.MOCK_CONTRACTS  === "true"}`);
  console.log(`   Polkadot Hub RPC: ${process.env.POLKADOT_HUB_RPC || "(not set)"}\n`);
});

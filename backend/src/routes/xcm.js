import { Router } from "express";
import { eventStore } from "../services/eventStore.js";
import { analyzeRisk } from "../services/riskEngine.js";

export const xcmRouter = Router();
const CRITICAL = parseFloat(process.env.CRITICAL_THRESHOLD || "85");

xcmRouter.get("/xcm-events", (req, res) => {
  res.json({ success: true, events: eventStore.getByType("XCM_EVENT", 100) });
});

xcmRouter.get("/xcm-threat-alerts", (req, res) => {
  const alerts = eventStore
    .getByType("XCM_EVENT", 100)
    .filter(e => (e.data?.riskScore ?? 0) >= 60);
  res.json({ success: true, alerts });
});

xcmRouter.post("/xcm-analyze", async (req, res) => {
  try {
    const xcm = req.body;
    const result = await analyzeRisk({
      from: xcm.origin,
      isXcm: true,
      xcmCountLast10Min: xcm.transferCount10Min || 1,
      xcmValueUsd: xcm.valueUsd || 0,
      walletBalance: xcm.senderBalance || "100",
    });

    eventStore.emit("XCM_EVENT", {
      origin:           xcm.origin,
      destination:      xcm.destination,
      destinationChain: xcm.destinationChain,
      amount:           xcm.amount,
      valueUsd:         xcm.valueUsd,
      riskScore:        result.score,
      riskLevel:        result.level,
      pvmStage:         result.pvmResult?.pvmStage,
      defenseTriggered: result.score >= CRITICAL,
    });

    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

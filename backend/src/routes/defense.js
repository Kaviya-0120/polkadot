import { Router } from "express";
import { eventStore } from "../services/eventStore.js";

export const defenseRouter = Router();

defenseRouter.get("/defense-events", (req, res) => {
  const events = [
    ...eventStore.getByType("DEFENSE_TRIGGERED", 100),
    ...eventStore.getByType("ATTACK_SIMULATED",  100),
    ...eventStore.getByType("TRANSACTION_ANALYZED", 100).filter(e => e.data?.defenseTriggered),
  ]
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
    .slice(0, 100);
  res.json({ success: true, events });
});

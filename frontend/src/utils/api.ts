const BASE = import.meta.env.VITE_API_URL || "http://localhost:3000";

export interface TxData {
  from?: string;
  to?: string;
  calldata?: string;
  value?: string | number;
  contractAge?: number;
  isVerified?: boolean;
  isUnknownContract?: boolean;
  walletBalance?: string | number;
  txCountLastHour?: number;
  recipientFlagged?: boolean;
  gasPriceGwei?: number;
  avgGasPriceGwei?: number;
  isXcm?: boolean;
  xcmCountLast10Min?: number;
  xcmValueUsd?: number;
}

export interface RiskResult {
  score: number;
  level: string;
  rulesFired: string[];
  ruleFlags: number;
  ruleFingerprint: number;
  defenseTrigger: boolean;
  explanation: string;
  pvmResult: {
    source: string;
    pvmStage: string;
    scoreScaled: number;
    level: number;
    levelName: string;
    abiHex?: string;
    engine?: string;
  };
  rustResult: any | null;
  aiResult: any | null;
  pipeline: {
    pvmSource: string;
    rustOnline: boolean;
    aiOnline: boolean;
  };
  defenseResult?: any;
}

async function post(path: string, body: object): Promise<any> {
  const r = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
  return r.json();
}

async function get(path: string): Promise<any> {
  const r = await fetch(`${BASE}${path}`);
  if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
  return r.json();
}

export const api = {
  // ── Core pipeline ──────────────────────────────────────────────────────
  analyzeTransaction: (tx: TxData): Promise<RiskResult> =>
    post("/api/analyze-transaction", tx),

  simulateAttack: (attackType: string, wallet?: string): Promise<RiskResult & { attackType: string }> =>
    post("/api/simulate-attack", { attackType, wallet }),

  // ── PVM engine direct ──────────────────────────────────────────────────
  pvmEvaluate: (tx: TxData): Promise<any> =>
    post("/api/pvm-evaluate", tx),

  pvmStatus: (): Promise<any> =>
    get("/api/pvm-status"),

  // ── Defense ────────────────────────────────────────────────────────────
  getDefenseEvents: (): Promise<{ events: any[] }> =>
    get("/api/defense-events"),

  // ── XCM ───────────────────────────────────────────────────────────────
  getXCMEvents: (): Promise<{ events: any[] }> =>
    get("/api/xcm-events"),

  getXCMAlerts: (): Promise<{ alerts: any[] }> =>
    get("/api/xcm-threat-alerts"),

  // ── Stats ──────────────────────────────────────────────────────────────
  getDashboardStats: (): Promise<any> =>
    get("/api/dashboard-stats"),

  getEngineStatus: (): Promise<any> =>
    get("/api/engine-status"),

  // ── SSE stream ────────────────────────────────────────────────────────
  subscribeToEvents(onEvent: (e: any) => void): EventSource {
    const es = new EventSource(`${BASE}/api/events/stream`);
    es.onmessage = (e) => { try { onEvent(JSON.parse(e.data)); } catch {} };
    return es;
  },
};

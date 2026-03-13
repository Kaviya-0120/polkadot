import React, { useState } from "react";
import { Search, ChevronDown, ChevronUp, Terminal } from "lucide-react";
import RiskScoreGauge from "../components/RiskScoreGauge";
import ThreatBadge from "../components/ThreatBadge";
import { api, TxData } from "../utils/api";

const DEFAULT: TxData = {
  from: "", to: "", calldata: "", value: "0",
  contractAge: 720, isVerified: true, isUnknownContract: false,
  walletBalance: "1", txCountLastHour: 0,
  recipientFlagged: false, gasPriceGwei: 30,
};

const PRESETS = [
  { label: "Unlimited Approval", data: { calldata: "0x095ea7b3000000000000000000000000deadbeef00000000000000000000000000000001ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff", to: "0xdeadbeef00000000000000000000000000000001", contractAge: 6, isVerified: false }},
  { label: "Drain Attack",       data: { calldata: "0x853828b6", to: "0xdead000000000000000000000000000000000002", contractAge: 2, isVerified: false, recipientFlagged: true, txCountLastHour: 12, value: "2.4", walletBalance: "2.5" }},
  { label: "XCM Burst",         data: { isXcm: true, xcmCountLast10Min: 7, xcmValueUsd: 150000, value: "50", walletBalance: "55" }},
  { label: "Safe Transfer",     data: { calldata: "0xa9059cbb0000000000000000000000006b175474e89094c44da98b954eedeac495271d0f0000000000000000000000000000000000000000000000000de0b6b3a7640000", to: "0x6b175474e89094c44da98b954eedeac495271d0f", contractAge: 2000, isVerified: true }},
];

const RULE_DESCS: Record<string, string> = {
  UNLIMITED_APPROVAL:  "ERC-20 approve() with MaxUint256 — full spending authorization",
  MALICIOUS_SIG:       "Calldata matches known drain method signature",
  UNKNOWN_CONTRACT:    "Sending to an unregistered or zero address",
  NEW_CONTRACT:        "Contract deployed less than 72 hours ago",
  UNVERIFIED_CONTRACT: "Contract source code not verified on-chain",
  LARGE_TRANSFER:      "Transfer exceeds 80% of wallet balance",
  HIGH_VELOCITY:       "More than 10 transactions in the past hour",
  FLAGGED_RECIPIENT:   "Recipient address found in threat database",
  GAS_ANOMALY:         "Gas price is more than 3× the network average",
  XCM_VELOCITY:        "6+ XCM transfers in the last 10 minutes",
  XCM_LARGE_VALUE:     "XCM transfer value exceeds $10,000",
};

export default function AnalyzerPage() {
  const [form, setForm] = useState<TxData>(DEFAULT);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState("");
  const [showRaw, setShowRaw] = useState(false);

  const set = (k: keyof TxData) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm(p => ({ ...p, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  const applyPreset = (data: Partial<TxData>) =>
    setForm(p => ({ ...DEFAULT, ...p, ...data }));

  const analyze = async () => {
    if (!form.to && !form.calldata && !form.isXcm) {
      setError("Enter a contract address, calldata, or enable XCM mode");
      return;
    }
    setLoading(true); setError(""); setResult(null);
    try {
      const data = await api.analyzeTransaction({
        ...form,
        contractAge: Number(form.contractAge),
        txCountLastHour: Number(form.txCountLastHour),
        gasPriceGwei: Number(form.gasPriceGwei),
        walletBalance: String(form.walletBalance),
      });
      setResult(data);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="font-display font-bold text-2xl text-white flex items-center gap-3">
          <Search className="w-6 h-6 text-brand-400" />
          Transaction Analyzer
        </h1>
        <p className="text-slate-500 mono text-sm mt-1">
          Evaluate any transaction through the PVM security pipeline before signing
        </p>
      </div>

      {/* Quick presets */}
      <div className="flex flex-wrap gap-2">
        {PRESETS.map(p => (
          <button key={p.label} onClick={() => applyPreset(p.data)}
            className="px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs mono text-slate-400
              hover:text-slate-200 hover:border-brand-500/40 transition-all">
            {p.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Input form */}
        <div className="glass p-6 glow-border space-y-4">
          <div className="font-display font-semibold text-white">Transaction Metadata</div>

          {[
            { key: "from" as const,     label: "From (Wallet)",   placeholder: "0x..." },
            { key: "to" as const,       label: "To (Contract)",   placeholder: "0x..." },
            { key: "calldata" as const, label: "Calldata",        placeholder: "0x095ea7b3..." },
          ].map(({ key, label, placeholder }) => (
            <div key={key}>
              <label className="text-xs mono text-slate-500 mb-1.5 block">{label}</label>
              <input value={String(form[key] ?? "")} onChange={set(key)} placeholder={placeholder}
                className="w-full bg-black/30 border border-white/10 rounded-xl px-4 py-2.5
                  text-slate-300 mono text-sm focus:outline-none focus:border-brand-500/50 placeholder-slate-700" />
            </div>
          ))}

          <div className="grid grid-cols-2 gap-3">
            {[
              { key: "value" as const,            label: "ETH Value" },
              { key: "walletBalance" as const,    label: "Balance (ETH)" },
              { key: "contractAge" as const,      label: "Contract Age (hrs)" },
              { key: "txCountLastHour" as const,  label: "Tx/hour" },
              { key: "gasPriceGwei" as const,     label: "Gas (Gwei)" },
              { key: "xcmValueUsd" as const,      label: "XCM Value ($)" },
            ].map(({ key, label }) => (
              <div key={key}>
                <label className="text-xs mono text-slate-500 mb-1.5 block">{label}</label>
                <input value={String(form[key] ?? "")} onChange={set(key)} type="number"
                  className="w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2
                    text-slate-300 mono text-sm focus:outline-none focus:border-brand-500/50" />
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3">
            {[
              { key: "isVerified" as const,       label: "Contract Verified" },
              { key: "isUnknownContract" as const, label: "Unknown Contract" },
              { key: "recipientFlagged" as const,  label: "Recipient Flagged" },
              { key: "isXcm" as const,             label: "XCM Transfer" },
            ].map(({ key, label }) => (
              <label key={key} className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={Boolean(form[key])} onChange={set(key)}
                  className="w-4 h-4 accent-brand-500 rounded" />
                <span className="text-xs mono text-slate-400">{label}</span>
              </label>
            ))}
          </div>

          {error && <div className="text-red-400 text-xs mono p-2 bg-red-500/10 rounded-lg">{error}</div>}

          <button onClick={analyze} disabled={loading}
            className="w-full btn-primary flex items-center justify-center gap-2 disabled:opacity-50 py-3">
            {loading
              ? <><div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />Analyzing via PVM...</>
              : <><Search className="w-4 h-4" />Analyze Transaction</>}
          </button>
        </div>

        {/* Result panel */}
        {result ? (
          <div className={`glass p-6 space-y-5
            ${result.level === "CRITICAL" ? "glow-border-critical" : result.level === "HIGH" ? "border border-orange-500/30" : "glow-border-safe"}`}>

            <div className="flex items-center justify-between">
              <div className="font-display font-semibold text-white">PVM Risk Assessment</div>
              <ThreatBadge level={result.level} />
            </div>

            <div className="flex justify-center">
              <RiskScoreGauge score={result.score} size={140} />
            </div>

            {/* PVM execution info */}
            <div className="p-3 bg-brand-900/30 border border-brand-800/40 rounded-xl">
              <div className="text-xs mono text-brand-400 mb-2 font-semibold">PVM Execution</div>
              <div className="space-y-1 text-xs mono">
                <div className="flex justify-between">
                  <span className="text-slate-500">Source</span>
                  <span className="text-slate-300">{result.pvmResult?.source ?? "—"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Stage</span>
                  <span className="text-slate-300">{result.pvmResult?.pvmStage ?? "—"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Score (scaled)</span>
                  <span className="text-brand-400">{result.pvmResult?.scoreScaled ?? "—"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Rule flags</span>
                  <span className="text-brand-400">0x{(result.ruleFlags ?? 0).toString(16).padStart(4, "0").toUpperCase()}</span>
                </div>
                {result.pvmResult?.engine && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Engine</span>
                    <span className="text-slate-400">{result.pvmResult.engine}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Enrichment sources */}
            <div className="flex gap-2 text-xs mono">
              <div className={`flex-1 text-center py-1.5 rounded-lg border
                ${result.pipeline?.rustOnline ? "border-orange-500/30 text-orange-400 bg-orange-500/5" : "border-white/5 text-slate-700"}`}>
                Rust {result.pipeline?.rustOnline ? "✓" : "—"}
              </div>
              <div className={`flex-1 text-center py-1.5 rounded-lg border
                ${result.pipeline?.aiOnline ? "border-cyan-500/30 text-cyan-400 bg-cyan-500/5" : "border-white/5 text-slate-700"}`}>
                AI {result.pipeline?.aiOnline ? "✓" : "—"}
              </div>
            </div>

            {/* Fired rules */}
            {result.rulesFired?.length > 0 && (
              <div>
                <div className="text-xs mono text-slate-500 uppercase tracking-wider mb-2">Threats Detected</div>
                <div className="space-y-1.5">
                  {result.rulesFired.map((rule: string) => (
                    <div key={rule} className="p-2.5 bg-red-500/5 border border-red-500/15 rounded-lg">
                      <div className="text-orange-400 text-xs mono font-semibold">{rule}</div>
                      <div className="text-slate-500 text-xs mono mt-0.5">{RULE_DESCS[rule] ?? rule}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Defense triggered */}
            {result.defenseResult && (
              <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-xl text-xs mono">
                <div className="text-red-400 font-semibold mb-1">⚡ DefenseExecutor Triggered</div>
                <div className="text-slate-500 truncate">{result.defenseResult.txHash}</div>
              </div>
            )}

            {/* Raw PVM ABI output toggle */}
            {result.pvmResult?.abiHex && (
              <div>
                <button onClick={() => setShowRaw(p => !p)}
                  className="flex items-center gap-1.5 text-xs mono text-slate-600 hover:text-slate-400 transition-colors">
                  <Terminal className="w-3 h-3" />
                  {showRaw ? "Hide" : "Show"} raw ABI output
                  {showRaw ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </button>
                {showRaw && (
                  <div className="mt-2 p-3 bg-black/40 rounded-lg border border-white/5 text-xs mono text-slate-500 break-all">
                    {result.pvmResult.abiHex}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="glass p-6 glow-border h-full flex flex-col items-center justify-center text-center gap-4 min-h-64">
            <Search className="w-8 h-8 text-slate-700" />
            <div>
              <div className="font-display text-slate-500">Ready to analyze</div>
              <div className="text-slate-600 text-xs mono mt-1">Select a preset or enter transaction details</div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

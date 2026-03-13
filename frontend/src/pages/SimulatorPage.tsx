import React, { useState } from "react";
import { Zap, Play, CheckCircle, Circle, Loader } from "lucide-react";
import RiskScoreGauge from "../components/RiskScoreGauge";
import ThreatBadge from "../components/ThreatBadge";
import { api } from "../utils/api";

const ATTACKS = [
  {
    id: "unlimited_approval",
    name: "Unlimited ERC-20 Approval",
    badge: "CRITICAL",
    desc: "Malicious dApp requests MaxUint256 token approval. The PVM engine detects the method signature 0x095ea7b3 with maxUint256 parameter.",
    calldata: "0x095ea7b3...ffffffff",
  },
  {
    id: "drain_attack",
    name: "Wallet Drain Attack",
    badge: "CRITICAL",
    desc: "withdraw-all() on a 2-hour-old unverified contract to a flagged recipient. Multiple rules fire simultaneously.",
    calldata: "0x853828b6",
  },
  {
    id: "xcm_attack",
    name: "XCM Cross-Chain Drain",
    badge: "CRITICAL",
    desc: "7 XCM transfers across parachains in 10 minutes totalling $150k. XCM velocity and value rules trigger.",
    calldata: "XCM teleport × 7",
  },
  {
    id: "velocity_attack",
    name: "Transaction Velocity Attack",
    badge: "HIGH",
    desc: "18 transactions in 1 hour from the same address — bot-pattern drain signature.",
    calldata: "0xa9059cbb",
  },
  {
    id: "safe_transaction",
    name: "Safe Transfer (Control)",
    badge: "SAFE",
    desc: "Normal DAI transfer to a verified contract with 2000-hour history. Should score near zero.",
    calldata: "0xa9059cbb (DAI)",
  },
];

const PIPELINE_STAGES = [
  { id: 1, label: "Intercept",        sub: "Capture tx metadata" },
  { id: 2, label: "SecurityOracle",   sub: "Solidity contract entry" },
  { id: 3, label: "PVM Rust Engine",  sub: "PolkaVM evaluates risk" },
  { id: 4, label: "RiskRegistry",     sub: "Score stored on-chain" },
  { id: 5, label: "DefenseExecutor",  sub: "Mitigation triggered" },
];

const BADGE_CLASS: Record<string, string> = {
  CRITICAL: "bg-red-500/15 text-red-400 border-red-500/30",
  HIGH:     "bg-orange-500/15 text-orange-400 border-orange-500/30",
  HIGH_EST: "bg-orange-500/15 text-orange-400 border-orange-500/30",
  SAFE:     "bg-green-500/15 text-green-400 border-green-500/30",
};

const RULE_DESCS: Record<string, string> = {
  UNLIMITED_APPROVAL:  "+70 — MaxUint256 approval detected",
  MALICIOUS_SIG:       "+50 — drain method signature matched",
  NEW_CONTRACT:        "+25 — contract < 72 hrs old",
  UNKNOWN_CONTRACT:    "+15 — unknown contract address",
  UNVERIFIED_CONTRACT: "+10 — source code not verified",
  FLAGGED_RECIPIENT:   "+50 — address in threat database",
  HIGH_VELOCITY:       "+30 — >10 tx/hour detected",
  XCM_VELOCITY:        "+40 — 6+ XCM transfers in 10 min",
  XCM_LARGE_VALUE:     "+30 — XCM value > $10,000",
  LARGE_TRANSFER:      "+40 — >80% of wallet balance",
};

export default function SimulatorPage() {
  const [selected, setSelected] = useState(ATTACKS[0]);
  const [wallet, setWallet] = useState("0x1234567890abcdef1234567890abcdef12345678");
  const [running, setRunning] = useState(false);
  const [stage, setStage] = useState(0);
  const [result, setResult] = useState<any>(null);

  const run = async () => {
    setRunning(true); setResult(null); setStage(0);
    for (let i = 1; i <= PIPELINE_STAGES.length; i++) {
      await new Promise(r => setTimeout(r, i === 3 ? 700 : 450)); // PVM stage slightly longer
      setStage(i);
    }
    try {
      const data = await api.simulateAttack(selected.id, wallet);
      setResult(data);
    } catch (e: any) {
      setResult({ error: e.message });
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="font-display font-bold text-2xl text-white flex items-center gap-3">
          <Zap className="w-6 h-6 text-yellow-400" />
          Attack Simulator
        </h1>
        <p className="text-slate-500 mono text-sm mt-1">
          Run known Web3 attack vectors through the full PVM security pipeline
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        {/* Left: controls */}
        <div className="lg:col-span-2 space-y-4">
          <div className="glass p-5 glow-border space-y-2">
            <div className="font-display font-semibold text-white text-sm mb-3">Select Attack Vector</div>
            {ATTACKS.map(atk => (
              <button key={atk.id} onClick={() => { setSelected(atk); setResult(null); setStage(0); }}
                className={`w-full text-left p-3 rounded-xl border transition-all
                  ${selected.id === atk.id
                    ? "bg-brand-600/15 border-brand-500/40"
                    : "bg-white/2 border-white/5 hover:border-white/15"}`}>
                <div className="flex items-center justify-between mb-1">
                  <span className="font-display text-xs text-white font-medium">{atk.name}</span>
                  <span className={`text-xs mono px-1.5 py-0.5 rounded border ${BADGE_CLASS[atk.badge] ?? BADGE_CLASS.SAFE}`}>
                    {atk.badge}
                  </span>
                </div>
                <div className="text-slate-500 text-xs mono">{atk.calldata}</div>
              </button>
            ))}
          </div>

          <div className="glass p-4 glow-border">
            <label className="text-xs mono text-slate-500 mb-1.5 block">Target Wallet</label>
            <input value={wallet} onChange={e => setWallet(e.target.value)}
              className="w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2
                text-slate-300 mono text-xs focus:outline-none focus:border-brand-500/50 mb-3" />
            <button onClick={run} disabled={running}
              className="w-full btn-primary flex items-center justify-center gap-2 py-3 disabled:opacity-50">
              {running
                ? <><Loader className="w-4 h-4 animate-spin" />Running...</>
                : <><Play className="w-4 h-4" />Run Attack Simulation</>}
            </button>
          </div>

          <div className="glass p-4 border border-white/5">
            <div className="text-xs mono text-slate-500 mb-2">Attack description</div>
            <div className="text-xs mono text-slate-400 leading-relaxed">{selected.desc}</div>
          </div>
        </div>

        {/* Right: pipeline + result */}
        <div className="lg:col-span-3 space-y-4">
          {/* Pipeline execution */}
          <div className="glass p-5 glow-border">
            <div className="font-display font-semibold text-white text-sm mb-4">PVM Pipeline Execution</div>
            <div className="space-y-3">
              {PIPELINE_STAGES.map(s => {
                const done = stage >= s.id;
                const active = stage === s.id && running;
                const isPVM = s.id === 3;
                return (
                  <div key={s.id} className={`flex items-center gap-3 p-3 rounded-xl transition-all duration-300
                    ${done ? isPVM ? "bg-brand-900/40 border border-brand-700/50" : "bg-white/3 border border-white/8" : "opacity-30 border border-transparent"}`}>
                    <div className="flex-shrink-0">
                      {active
                        ? <Loader className="w-4 h-4 text-brand-400 animate-spin" />
                        : done
                        ? <CheckCircle className={`w-4 h-4 ${isPVM ? "text-brand-400" : "text-green-400"}`} />
                        : <Circle className="w-4 h-4 text-slate-700" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className={`text-xs font-display font-semibold ${done ? isPVM ? "text-brand-300" : "text-white" : "text-slate-600"}`}>
                        {s.id === 3 ? "🟣 " : ""}{s.label}
                      </div>
                      <div className="text-xs mono text-slate-500">{s.sub}</div>
                    </div>
                    {done && isPVM && result && (
                      <div className="text-xs mono text-brand-400 flex-shrink-0">
                        score: {result.pvmResult?.scoreScaled ?? result.score * 100}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Result */}
          {result && !result.error && (
            <div className={`glass p-5 space-y-4
              ${result.level === "CRITICAL" ? "glow-border-critical" : result.level === "HIGH" ? "border border-orange-500/30" : "glow-border-safe"}`}>

              <div className="flex items-center justify-between">
                <div className="font-display font-semibold text-white">Result</div>
                <ThreatBadge level={result.level} />
              </div>

              <div className="flex items-center gap-6">
                <RiskScoreGauge score={result.score} size={110} />
                <div className="flex-1 space-y-3">
                  {/* PVM details */}
                  <div className="space-y-1.5 text-xs mono">
                    <div className="flex justify-between">
                      <span className="text-slate-500">PVM source</span>
                      <span className="text-brand-400">{result.pvmResult?.source ?? "—"}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Rule flags</span>
                      <span className="text-brand-400 font-mono">
                        0x{(result.ruleFlags ?? 0).toString(16).padStart(4, "0").toUpperCase()}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Fingerprint</span>
                      <span className="text-slate-400 font-mono">
                        0x{(result.ruleFingerprint ?? 0).toString(16).padStart(8, "0")}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Rust enrichment</span>
                      <span className={result.pipeline?.rustOnline ? "text-green-400" : "text-slate-700"}>
                        {result.pipeline?.rustOnline ? "online" : "offline"}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">AI enrichment</span>
                      <span className={result.pipeline?.aiOnline ? "text-green-400" : "text-slate-700"}>
                        {result.pipeline?.aiOnline ? "online" : "offline"}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Rules fired */}
              {result.rulesFired?.length > 0 && (
                <div>
                  <div className="text-xs mono text-slate-500 uppercase tracking-wider mb-2">Rules Fired by PVM Engine</div>
                  <div className="space-y-1.5">
                    {result.rulesFired.map((rule: string) => (
                      <div key={rule} className="flex items-start gap-2 p-2.5 bg-red-500/5 border border-red-500/12 rounded-lg">
                        <span className="text-orange-400 text-xs mono font-semibold min-w-fit">{rule}</span>
                        <span className="text-slate-500 text-xs mono">{RULE_DESCS[rule] ?? ""}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {result.defenseResult && (
                <div className="p-3 bg-red-500/10 border border-red-500/25 rounded-xl text-xs mono">
                  <div className="text-red-400 font-semibold mb-1">⚡ DefenseExecutor → Wallet Flagged 24h</div>
                  <div className="text-slate-500 truncate">{result.defenseResult.txHash}</div>
                </div>
              )}
            </div>
          )}

          {result?.error && (
            <div className="glass p-4 border border-red-500/20">
              <div className="text-red-400 text-xs mono">Error: {result.error}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

import React, { useState, useEffect, useRef } from "react";
import { Activity, Shield, Zap, Lock, Flag, StopCircle, Globe } from "lucide-react";
import ThreatBadge from "../components/ThreatBadge";
import { api } from "../utils/api";

const ACTION_ICONS: Record<string, React.ReactNode> = {
  WALLET_FLAGGED:     <Flag className="w-4 h-4 text-orange-400" />,
  ASSETS_QUARANTINED: <Lock className="w-4 h-4 text-red-400" />,
  TRANSFER_BLOCKED:   <StopCircle className="w-4 h-4 text-red-400" />,
  XCM_THREAT_DETECTED:<Globe className="w-4 h-4 text-cyan-400" />,
  ALLOWANCE_ALERT:    <Zap className="w-4 h-4 text-yellow-400" />,
};

const ACTION_DESC: Record<string, string> = {
  WALLET_FLAGGED:      "Wallet added to on-chain RiskRegistry for 24 hours",
  ASSETS_QUARANTINED:  "Assets quarantined in GuardianVault for 48 hours",
  TRANSFER_BLOCKED:    "Outgoing transfer blocked by DefenseExecutor",
  XCM_THREAT_DETECTED: "XCM cross-chain threat reported to Polkadot Hub",
  ALLOWANCE_ALERT:     "Dangerous token allowance flagged for review",
};

export default function DefenseEventsPage() {
  const [events, setEvents] = useState<any[]>([]);
  const esRef = useRef<EventSource | null>(null);

  useEffect(() => {
    api.getDefenseEvents().then(d => setEvents(d.events || [])).catch(() => {});
    const es = api.subscribeToEvents(event => {
      const type = event.type;
      if (["ATTACK_SIMULATED", "DEFENSE_TRIGGERED", "TRANSACTION_ANALYZED"].includes(type)) {
        const d = event.data ?? {};
        if (d.defenseTriggered || d.level === "CRITICAL" || d.riskScore >= 85) {
          setEvents(p => [event, ...p].slice(0, 100));
        }
      }
      if (type === "XCM_EVENT" && event.data?.defenseTriggered) {
        setEvents(p => [event, ...p].slice(0, 100));
      }
    });
    esRef.current = es;
    return () => es.close();
  }, []);

  const getAction = (event: any): string => {
    const d = event.data ?? {};
    if (event.type === "XCM_EVENT") return "XCM_THREAT_DETECTED";
    if (d.attackType?.includes("approval")) return "WALLET_FLAGGED";
    if (d.attackType?.includes("drain")) return "ASSETS_QUARANTINED";
    if (d.action) return d.action;
    return "WALLET_FLAGGED";
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display font-bold text-2xl text-white flex items-center gap-3">
            <Activity className="w-6 h-6 text-orange-400" />
            Defense Events
          </h1>
          <p className="text-slate-500 mono text-sm mt-1">
            On-chain mitigation actions triggered by DefenseExecutor via PVM risk scores
          </p>
        </div>
        {events.length > 0 && (
          <div className="text-xs mono bg-orange-500/10 text-orange-400 border border-orange-500/30 px-3 py-1.5 rounded-lg">
            {events.length} events
          </div>
        )}
      </div>

      {/* Contract flow reminder */}
      <div className="glass p-4 border border-white/5 flex items-center gap-3 text-xs mono text-slate-600">
        <Shield className="w-4 h-4 text-brand-400 flex-shrink-0" />
        <span>
          PVM Engine → SecurityOracle → <span className="text-slate-500">RiskRegistry</span> →{" "}
          <span className="text-orange-400">DefenseExecutor</span> →{" "}
          <span className="text-slate-500">GuardianVault</span>
        </span>
      </div>

      <div className="glass p-6 glow-border">
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-brand-400" />
            <span className="font-display font-semibold text-white">Defense Log</span>
          </div>
          <div className="flex items-center gap-1.5 text-xs mono text-green-400">
            <div className="w-1.5 h-1.5 bg-green-400 rounded-full animate-pulse" />
            Live
          </div>
        </div>

        <div className="space-y-3 max-h-[560px] overflow-y-auto">
          {events.length === 0 ? (
            <div className="text-center py-16 space-y-3">
              <Shield className="w-10 h-10 text-slate-700 mx-auto" />
              <div className="text-slate-600 mono text-sm">No defense events yet</div>
              <div className="text-slate-700 mono text-xs">
                Trigger an attack in the Simulator to see DefenseExecutor fire
              </div>
            </div>
          ) : (
            events.map((event, i) => {
              const d = event.data ?? {};
              const action = getAction(event);
              const score = d.score ?? d.riskScore ?? 0;
              const level = d.level ?? d.riskLevel ?? (score >= 85 ? "CRITICAL" : "HIGH");
              const wallet = d.wallet ?? d.origin ?? "unknown";
              const txHash = d.txHash ?? d.defenseResult?.txHash;

              return (
                <div key={event.id ?? i}
                  className="p-4 bg-orange-500/3 border border-orange-500/12 rounded-xl space-y-2 animate-fade-in">

                  <div className="flex items-center gap-3">
                    {ACTION_ICONS[action] ?? <Zap className="w-4 h-4 text-orange-400" />}
                    <span className="font-display text-sm font-semibold text-orange-300">{action}</span>
                    <ThreatBadge level={level} />
                    <span className="ml-auto text-xs mono text-slate-600">
                      {new Date(event.timestamp).toLocaleTimeString()}
                    </span>
                  </div>

                  <div className="text-xs mono text-slate-500">
                    {ACTION_DESC[action] ?? "Defense action executed by on-chain contract"}
                  </div>

                  <div className="flex items-center gap-4 text-xs mono">
                    <div>
                      <span className="text-slate-600">Wallet: </span>
                      <span className="text-slate-400">
                        {String(wallet).slice(0, 14)}...{String(wallet).slice(-6)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-600">PVM score: </span>
                      <span className="text-red-400">{score}</span>
                    </div>
                  </div>

                  {txHash && (
                    <div className="px-3 py-2 bg-black/30 rounded-lg text-xs mono text-slate-600 truncate">
                      tx: {txHash}
                    </div>
                  )}

                  {d.attackType && (
                    <div className="text-xs mono text-slate-700">
                      Attack vector: <span className="text-slate-500">{d.attackType}</span>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

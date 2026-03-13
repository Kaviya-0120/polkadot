import React, { useState, useEffect, useRef } from "react";
import { Globe, AlertTriangle, Activity } from "lucide-react";
import ThreatBadge from "../components/ThreatBadge";
import { api } from "../utils/api";

const CHAINS = [
  { name: "Polkadot Hub", emoji: "🟣", isHub: true },
  { name: "Moonbeam",     emoji: "🌙", isHub: false },
  { name: "Astar",        emoji: "⭐", isHub: false },
  { name: "Hydration",    emoji: "💧", isHub: false },
  { name: "Interlay",     emoji: "🔗", isHub: false },
  { name: "Phala",        emoji: "🔮", isHub: false },
];

export default function XCMMonitorPage() {
  const [alerts, setAlerts] = useState<any[]>([]);
  const [events, setEvents] = useState<any[]>([]);
  const [chainCounts, setChainCounts] = useState<Record<string, number>>({});
  const esRef = useRef<EventSource | null>(null);

  useEffect(() => {
    api.getXCMAlerts().then(d => setAlerts(d.alerts || [])).catch(() => {});
    api.getXCMEvents().then(d => setEvents(d.events || [])).catch(() => {});

    const es = api.subscribeToEvents(event => {
      if (event.type === "XCM_EVENT") {
        setEvents(p => [event, ...p].slice(0, 100));
        const dest = event.data?.destinationChain ?? event.data?.destination ?? "";
        if (dest) setChainCounts(p => ({ ...p, [dest]: (p[dest] ?? 0) + 1 }));
        if ((event.data?.riskScore ?? 0) >= 60) {
          setAlerts(p => [event, ...p].slice(0, 50));
        }
      }
    });
    esRef.current = es;
    return () => es.close();
  }, []);

  const getChainEvents = (name: string) =>
    events.filter(e => {
      const d = e.data || e;
      return d.destination === name || d.destinationChain === name;
    }).length;

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="font-display font-bold text-2xl text-white flex items-center gap-3">
          <Globe className="w-6 h-6 text-cyan-400" />
          XCM Cross-Chain Monitor
        </h1>
        <p className="text-slate-500 mono text-sm mt-1">
          Real-time surveillance of cross-parachain transfers via the PVM risk engine
        </p>
      </div>

      {/* Chain activity grid */}
      <div className="glass p-6 glow-border">
        <div className="font-display font-semibold text-white mb-4">Polkadot Network Activity</div>
        <div className="grid grid-cols-3 lg:grid-cols-6 gap-3">
          {CHAINS.map((chain) => {
            const count = getChainEvents(chain.name) + (chainCounts[chain.name] ?? 0);
            const hasAlert = alerts.some(a => {
              const d = a.data || a;
              return d.destination === chain.name || d.destinationChain === chain.name;
            });
            return (
              <div key={chain.name}
                className={`p-3 rounded-xl border text-center transition-all
                  ${chain.isHub
                    ? "bg-brand-600/15 border-brand-500/40"
                    : hasAlert
                    ? "bg-red-500/10 border-red-500/30 animate-pulse"
                    : "bg-white/3 border-white/8 hover:border-white/20"}`}>
                <div className="text-xl mb-1">{chain.emoji}</div>
                <div className="font-display text-xs text-white font-medium leading-tight">{chain.name}</div>
                <div className={`text-xs mono mt-1 ${count > 0 ? "text-brand-400" : "text-slate-600"}`}>
                  {count} events
                </div>
                {hasAlert && <div className="text-red-400 text-xs mt-1">⚠ alert</div>}
              </div>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Threat alerts */}
        <div className="glass p-6 border border-red-900/30">
          <div className="flex items-center gap-2 mb-4">
            <AlertTriangle className="w-4 h-4 text-red-400" />
            <span className="font-display font-semibold text-white">XCM Threat Alerts</span>
            {alerts.length > 0 && (
              <span className="ml-auto text-xs mono bg-red-500/15 text-red-400 border border-red-500/30 px-2 py-0.5 rounded-full">
                {alerts.length}
              </span>
            )}
          </div>

          <div className="space-y-2 max-h-72 overflow-y-auto">
            {alerts.length === 0 ? (
              <div className="text-center py-10 text-slate-600 mono text-sm space-y-2">
                <div className="text-3xl opacity-30">🌐</div>
                <div>No active XCM threats</div>
                <div className="text-xs">Monitoring all parachains via PVM</div>
              </div>
            ) : (
              alerts.map((alert, i) => {
                const d = alert.data || alert;
                return (
                  <div key={alert.id ?? i} className="p-3 bg-red-500/5 border border-red-500/15 rounded-xl text-xs mono">
                    <div className="flex items-center justify-between mb-1.5">
                      <ThreatBadge level={d.riskLevel || (d.riskScore >= 85 ? "CRITICAL" : "HIGH")} />
                      <span className="text-slate-600">{new Date(alert.timestamp).toLocaleTimeString()}</span>
                    </div>
                    {d.origin && (
                      <div className="text-slate-500 truncate">
                        {String(d.origin).slice(0, 14)}...{String(d.origin).slice(-6)}
                        {d.destinationChain && <span className="text-slate-600"> → {d.destinationChain}</span>}
                      </div>
                    )}
                    <div className="flex gap-3 mt-1.5">
                      {d.riskScore !== undefined && <span className="text-red-400">PVM: {d.riskScore}</span>}
                      {d.valueUsd !== undefined && <span className="text-orange-400">${Number(d.valueUsd).toLocaleString()}</span>}
                      {d.defenseTriggered && <span className="text-orange-400">⚡ defended</span>}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Event stream */}
        <div className="glass p-6 glow-border">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-brand-400" />
              <span className="font-display font-semibold text-white">Event Stream</span>
            </div>
            <div className="flex items-center gap-1.5 text-xs mono text-green-400">
              <div className="w-1.5 h-1.5 bg-green-400 rounded-full animate-pulse" />
              Live
            </div>
          </div>

          <div className="space-y-2 max-h-72 overflow-y-auto">
            {events.length === 0 ? (
              <div className="text-center py-10 text-slate-600 mono text-sm space-y-2">
                <div className="text-3xl opacity-30">📡</div>
                <div>Waiting for XCM events...</div>
                <div className="text-xs">Start the xcm-monitor service</div>
              </div>
            ) : (
              events.map((ev, i) => {
                const d = ev.data || ev;
                const score = d.riskScore ?? 0;
                return (
                  <div key={ev.id ?? i}
                    className={`p-2.5 rounded-lg border text-xs mono
                      ${score >= 85 ? "bg-red-500/4 border-red-500/12"
                        : score >= 60 ? "bg-orange-500/4 border-orange-500/10"
                        : "bg-white/2 border-white/5"}`}>
                    <div className="flex justify-between mb-1">
                      <ThreatBadge level={d.riskLevel || (score >= 85 ? "CRITICAL" : score >= 60 ? "HIGH" : "LOW")} />
                      <span className="text-slate-600">{new Date(ev.timestamp).toLocaleTimeString()}</span>
                    </div>
                    {d.origin && (
                      <div className="text-slate-500 truncate">
                        {String(d.origin).slice(0, 12)}...
                        {d.destinationChain && <span className="text-slate-600"> → {d.destinationChain}</span>}
                      </div>
                    )}
                    <div className="flex gap-3 mt-1">
                      <span className="text-brand-400">score: {score}</span>
                      {d.valueUsd !== undefined && <span className="text-slate-500">${Number(d.valueUsd).toLocaleString()}</span>}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

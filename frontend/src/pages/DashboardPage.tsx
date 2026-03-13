import React, { useState, useEffect, useRef } from "react";
import { Shield, AlertTriangle, Activity, Globe, Cpu, Zap, CheckCircle, XCircle } from "lucide-react";
import RiskScoreGauge from "../components/RiskScoreGauge";
import ThreatBadge from "../components/ThreatBadge";
import { api } from "../utils/api";

interface Stats {
  totalAnalyzed: number;
  criticalThreats: number;
  xcmEventsMonitored: number;
  defensesTriggered: number;
}

interface EngineStatus {
  pvmOnChain: boolean;
  pvmDevServer: boolean;
  rustHttp: boolean;
  aiModel: boolean;
  pvmMode: string;
}

export default function DashboardPage() {
  const [stats, setStats] = useState<Stats>({ totalAnalyzed: 0, criticalThreats: 0, xcmEventsMonitored: 0, defensesTriggered: 0 });
  const [liveEvents, setLiveEvents] = useState<any[]>([]);
  const [engineStatus, setEngineStatus] = useState<EngineStatus | null>(null);
  const [lastScore, setLastScore] = useState(0);
  const esRef = useRef<EventSource | null>(null);

  useEffect(() => {
    api.getDashboardStats().then(setStats).catch(() => {});
    api.getEngineStatus().then(setEngineStatus).catch(() => {});

    const es = api.subscribeToEvents((event) => {
      setLiveEvents(prev => [event, ...prev].slice(0, 60));
      if (event.data?.score !== undefined) setLastScore(event.data.score);
      api.getDashboardStats().then(setStats).catch(() => {});
    });
    esRef.current = es;
    return () => es.close();
  }, []);

  const STAT_CARDS = [
    { icon: Activity,      label: "Transactions Analyzed", value: stats.totalAnalyzed,       color: "text-brand-400",  accent: "from-brand-500/20" },
    { icon: AlertTriangle, label: "Critical Threats",      value: stats.criticalThreats,      color: "text-red-400",    accent: "from-red-500/20" },
    { icon: Globe,         label: "XCM Events",            value: stats.xcmEventsMonitored,   color: "text-cyan-400",   accent: "from-cyan-500/20" },
    { icon: Shield,        label: "Defenses Triggered",    value: stats.defensesTriggered,    color: "text-orange-400", accent: "from-orange-500/20" },
  ];

  const pvmActive = engineStatus?.pvmOnChain || engineStatus?.pvmDevServer;

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display font-bold text-2xl text-white">Security Dashboard</h1>
          <p className="text-slate-500 mono text-sm mt-1">Live PVM risk evaluation and defense monitoring</p>
        </div>
        <div className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs mono
          ${pvmActive ? "bg-brand-900/40 border-brand-700/50 text-brand-400" : "bg-slate-900/40 border-slate-700/50 text-slate-500"}`}>
          <div className={`w-1.5 h-1.5 rounded-full ${pvmActive ? "bg-brand-400 animate-pulse" : "bg-slate-600"}`} />
          {pvmActive ? "PVM Engine Online" : "PVM Fallback Mode"}
        </div>
      </div>

      {/* Stat cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {STAT_CARDS.map(({ icon: Icon, label, value, color, accent }) => (
          <div key={label} className="glass p-5 glow-border relative overflow-hidden">
            <div className={`absolute inset-0 bg-gradient-to-br ${accent} to-transparent opacity-30`} />
            <div className="relative">
              <div className="flex items-center justify-between mb-3">
                <Icon className={`w-4 h-4 ${color}`} />
                <div className="w-1.5 h-1.5 bg-green-400 rounded-full animate-pulse" />
              </div>
              <div className={`font-display font-bold text-3xl ${color} mb-1`}>{value}</div>
              <div className="text-slate-500 text-xs mono">{label}</div>
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* PVM Engine Status panel */}
        <div className="glass p-6 glow-border flex flex-col gap-4">
          <div className="font-display font-semibold text-white flex items-center gap-2">
            <Cpu className="w-4 h-4 text-brand-400" />
            Engine Status
          </div>

          <div className="flex flex-col items-center gap-3 py-2">
            <RiskScoreGauge score={lastScore} size={120} />
            <div className="text-xs mono text-slate-500">Last evaluated risk</div>
          </div>

          <div className="space-y-2">
            {[
              { label: "SecurityOracle (PVM)", ok: engineStatus?.pvmOnChain, tag: "On-chain" },
              { label: "PVM Dev Server", ok: engineStatus?.pvmDevServer, tag: "Port 3003" },
              { label: "Rust HTTP Engine", ok: engineStatus?.rustHttp, tag: "Port 3001" },
              { label: "AI Model", ok: engineStatus?.aiModel, tag: "Port 3002" },
            ].map(({ label, ok, tag }) => (
              <div key={label} className="flex items-center justify-between text-xs mono">
                <div className="flex items-center gap-2">
                  {ok
                    ? <CheckCircle className="w-3 h-3 text-green-400" />
                    : <XCircle className="w-3 h-3 text-slate-600" />}
                  <span className={ok ? "text-slate-300" : "text-slate-600"}>{label}</span>
                </div>
                <span className={ok ? "text-green-400" : "text-slate-700"}>{ok ? tag : "offline"}</span>
              </div>
            ))}
          </div>

          {engineStatus && (
            <div className="pt-2 border-t border-white/5 text-xs mono text-slate-600">
              Active: <span className="text-brand-400">{engineStatus.pvmMode}</span>
            </div>
          )}
        </div>

        {/* Live threat feed */}
        <div className="lg:col-span-2 glass p-6 glow-border">
          <div className="flex items-center justify-between mb-4">
            <div className="font-display font-semibold text-white flex items-center gap-2">
              <Activity className="w-4 h-4 text-brand-400" />
              Live Threat Feed
            </div>
            <div className="flex items-center gap-1.5 text-xs mono text-green-400">
              <div className="w-1.5 h-1.5 bg-green-400 rounded-full animate-pulse" />
              SSE Stream
            </div>
          </div>

          <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
            {liveEvents.length === 0 ? (
              <div className="text-center py-12 text-slate-600 mono text-sm space-y-2">
                <div className="text-3xl opacity-40">📡</div>
                <div>Monitoring all transactions...</div>
                <div className="text-xs">Use TX Analyzer or Simulator to generate events</div>
              </div>
            ) : (
              liveEvents.map((event) => (
                <div key={event.id}
                  className={`p-3 rounded-lg border text-xs mono animate-fade-in
                    ${event.data?.level === "CRITICAL" || event.data?.riskLevel === "CRITICAL"
                      ? "bg-red-500/5 border-red-500/20"
                      : event.data?.level === "HIGH" || event.data?.riskLevel === "HIGH"
                      ? "bg-orange-500/5 border-orange-500/15"
                      : "bg-white/2 border-white/5"}`}>
                  <div className="flex items-center justify-between mb-1">
                    <div className="flex items-center gap-2">
                      <ThreatBadge level={event.data?.level || event.data?.riskLevel || "LOW"} />
                      <span className="text-slate-500">{event.type.replace(/_/g, " ")}</span>
                    </div>
                    <span className="text-slate-700">{new Date(event.timestamp).toLocaleTimeString()}</span>
                  </div>
                  {event.data?.wallet && (
                    <div className="flex items-center justify-between mt-1">
                      <span className="text-slate-600 truncate max-w-[160px]">
                        {event.data.wallet.slice(0, 14)}...{event.data.wallet.slice(-6)}
                      </span>
                      {event.data.score !== undefined && (
                        <span className="text-brand-400 ml-2">score: {event.data.score}</span>
                      )}
                    </div>
                  )}
                  {event.data?.pvmStage && (
                    <div className="text-brand-500 mt-1 text-xs">PVM: {event.data.pvmStage}</div>
                  )}
                  {(event.data?.defenseTriggered || event.data?.riskScore >= 85) && (
                    <div className="text-orange-400 mt-1 flex items-center gap-1">
                      <Zap className="w-3 h-3" /> Defense triggered
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

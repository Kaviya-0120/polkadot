import React from "react";

interface Props { score: number; size?: number; }

export default function RiskScoreGauge({ score, size = 120 }: Props) {
  const r = (size / 2) * 0.72;
  const circ = 2 * Math.PI * r;
  const offset = circ - (Math.min(score, 100) / 100) * circ;
  const color = score >= 85 ? "#ef4444" : score >= 60 ? "#f97316" : score >= 30 ? "#eab308" : "#10b981";

  return (
    <div className="relative flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} style={{ transform: "rotate(-90deg)" }} viewBox={`0 0 ${size} ${size}`}>
        <circle fill="none" stroke="rgba(124,58,237,0.12)" strokeWidth={size * 0.072}
          cx={size / 2} cy={size / 2} r={r} />
        <circle fill="none" stroke={color} strokeWidth={size * 0.072} strokeLinecap="round"
          cx={size / 2} cy={size / 2} r={r}
          strokeDasharray={circ} strokeDashoffset={offset}
          style={{ transition: "stroke-dashoffset 0.8s ease, stroke 0.4s" }} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <div className="font-display font-bold leading-none" style={{ fontSize: size * 0.22, color }}>{score}</div>
        <div className="mono text-slate-500" style={{ fontSize: size * 0.095 }}>/100</div>
      </div>
    </div>
  );
}

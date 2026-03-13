import React from "react";

const MAP: Record<string, string> = {
  CRITICAL: "bg-red-500/15 text-red-400 border-red-500/30",
  HIGH:     "bg-orange-500/15 text-orange-400 border-orange-500/30",
  MEDIUM:   "bg-yellow-500/15 text-yellow-400 border-yellow-500/30",
  LOW:      "bg-green-500/15 text-green-400 border-green-500/30",
  SAFE:     "bg-green-500/15 text-green-400 border-green-500/30",
};

export default function ThreatBadge({ level }: { level: string }) {
  const cls = MAP[level?.toUpperCase()] ?? MAP.LOW;
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-xs mono font-semibold ${cls}`}>
      {level?.toUpperCase() ?? "UNKNOWN"}
    </span>
  );
}

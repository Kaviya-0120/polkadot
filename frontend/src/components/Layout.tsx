import React, { useState } from "react";
import { Outlet, NavLink, useLocation } from "react-router-dom";
import { Shield, LayoutDashboard, Search, Zap, Globe, Activity, Menu, X, Wallet } from "lucide-react";
import { useWallet } from "../hooks/useWallet";

const NAV = [
  { path: "/dashboard", label: "Dashboard",      icon: LayoutDashboard },
  { path: "/analyzer",  label: "TX Analyzer",    icon: Search },
  { path: "/simulator", label: "Simulator",      icon: Zap },
  { path: "/xcm",       label: "XCM Monitor",    icon: Globe },
  { path: "/defense",   label: "Defense Events", icon: Activity },
];

export default function Layout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { account, connecting, connect, disconnect } = useWallet();
  const location = useLocation();
  const currentPage = NAV.find(n => location.pathname.startsWith(n.path))?.label ?? "Dashboard";

  return (
    <div className="min-h-screen hex-pattern flex">
      <aside className={`fixed inset-y-0 left-0 z-50 w-64 glass-strong border-r border-brand-900/60
        transform transition-transform duration-300 lg:translate-x-0
        ${mobileOpen ? "translate-x-0" : "-translate-x-full"}`}>

        <div className="p-6 border-b border-brand-900/40">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-brand-600/20 border border-brand-500/40 flex items-center justify-center animate-pulse-glow">
              <Shield className="w-5 h-5 text-brand-400" />
            </div>
            <div>
              <div className="font-display font-bold text-white text-lg leading-none">PROTEGO</div>
              <div className="text-brand-400 text-xs mono mt-0.5">PVM Security Engine</div>
            </div>
          </div>
        </div>

        <div className="mx-4 mt-4 px-3 py-2 rounded-lg bg-brand-900/30 border border-brand-800/40">
          <div className="flex items-center gap-2 text-xs mono">
            <div className="w-1.5 h-1.5 bg-brand-400 rounded-full animate-pulse" />
            <span className="text-brand-400">PolkaVM Active</span>
          </div>
          <div className="text-slate-600 text-xs mono mt-0.5 pl-3.5">Polkadot Hub EVM</div>
        </div>

        <nav className="p-4 space-y-1 mt-2">
          {NAV.map(({ path, label, icon: Icon }) => (
            <NavLink key={path} to={path}
              className={({ isActive }) =>
                `flex items-center gap-3 px-4 py-3 rounded-xl transition-all duration-200 border
                ${isActive
                  ? "bg-brand-600/20 border-brand-500/40 text-brand-300 glow-border"
                  : "text-slate-400 hover:text-slate-200 hover:bg-white/5 border-transparent"}`
              }
              onClick={() => setMobileOpen(false)}>
              <Icon className="w-4 h-4 flex-shrink-0" />
              <span className="font-display text-sm font-medium">{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="absolute bottom-0 left-0 right-0 p-4 border-t border-brand-900/40">
          {account ? (
            <div className="glass rounded-xl p-3">
              <div className="flex items-center gap-2 mb-2">
                <div className="w-2 h-2 bg-green-400 rounded-full animate-pulse" />
                <span className="text-green-400 text-xs mono">Connected</span>
              </div>
              <div className="text-slate-300 text-xs mono truncate mb-2">{account}</div>
              <button onClick={disconnect} className="w-full text-xs text-slate-500 hover:text-red-400 transition-colors">Disconnect</button>
            </div>
          ) : (
            <button onClick={connect} disabled={connecting}
              className="w-full btn-primary text-sm flex items-center justify-center gap-2">
              <Wallet className="w-4 h-4" />
              {connecting ? "Connecting..." : "Connect Wallet"}
            </button>
          )}
        </div>
      </aside>

      {mobileOpen && <div className="fixed inset-0 z-40 bg-black/60 lg:hidden" onClick={() => setMobileOpen(false)} />}

      <div className="flex-1 lg:ml-64 flex flex-col min-h-screen">
        <header className="sticky top-0 z-30 glass-strong border-b border-brand-900/40">
          <div className="flex items-center justify-between px-4 lg:px-8 h-14">
            <button onClick={() => setMobileOpen(!mobileOpen)} className="lg:hidden text-slate-400 hover:text-white">
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
            <div className="text-xs mono text-slate-500">
              <span className="hidden sm:inline text-slate-600">Polkadot Hub EVM › </span>
              <span className="text-brand-400">{currentPage}</span>
            </div>
            <div className="flex items-center gap-1.5 text-xs mono text-green-400">
              <div className="w-1.5 h-1.5 bg-green-400 rounded-full animate-pulse" />
              <span className="hidden sm:block">Protection Active</span>
            </div>
          </div>
        </header>
        <main className="flex-1 p-4 lg:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

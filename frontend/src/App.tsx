import React from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import Layout from "./components/Layout";
import DashboardPage from "./pages/DashboardPage";
import AnalyzerPage from "./pages/AnalyzerPage";
import SimulatorPage from "./pages/SimulatorPage";
import XCMMonitorPage from "./pages/XCMMonitorPage";
import DefenseEventsPage from "./pages/DefenseEventsPage";

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Layout />}>
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="dashboard" element={<DashboardPage />} />
        <Route path="analyzer" element={<AnalyzerPage />} />
        <Route path="simulator" element={<SimulatorPage />} />
        <Route path="xcm" element={<XCMMonitorPage />} />
        <Route path="defense" element={<DefenseEventsPage />} />
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Route>
    </Routes>
  );
}

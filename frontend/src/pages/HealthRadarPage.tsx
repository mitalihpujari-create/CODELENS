import React, { useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { RefreshCw, ShieldAlert } from "lucide-react";
import { api } from "../api/client";
import { EmptyState, ErrorState, LoadingState } from "../components/StatusStates";
import { useProject } from "../context/ProjectContext";
import type { HealthReport } from "../types";

export function HealthRadarPage() {
  const { currentProjectId, notify } = useProject();
  const [report, setReport] = useState<HealthReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadHealth = async (regenerate = false) => {
    if (!currentProjectId) return;
    setLoading(true);
    setError(null);
    try {
      const data = regenerate
        ? await api.generateHealthReport(currentProjectId)
        : await api.getHealthReport(currentProjectId);
      setReport(data);
      if (regenerate) notify("success", "Architecture Health Radar recalculated.");
    } catch (err: any) {
      setError(err.message || "Failed to load health report");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHealth(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentProjectId]);

  if (!currentProjectId) {
    return (
      <EmptyState
        title="No Project Selected"
        description="Select a project to inspect complexity, coupling, circular dependencies, and maintenance risks."
      />
    );
  }

  if (loading && !report) return <LoadingState label="Calculating architecture health metrics..." />;
  if (error) return <ErrorState message={error} onRetry={() => loadHealth(true)} />;
  if (!report) {
    return (
      <EmptyState
        title="No Health Report Available"
        description="Analyze your project first, then generate a deterministic Health Radar report."
        action={
          <button
            onClick={() => loadHealth(true)}
            className="px-4 py-2 rounded bg-[#8B7CFF] text-xs font-medium text-white"
          >
            Generate Health Report
          </button>
        }
      />
    );
  }

  const dims = report.dimension_scores;
  const radarData = [
    { metric: "Complexity", score: dims.complexity ?? 0 },
    { metric: "Coupling", score: dims.coupling ?? 0 },
    { metric: "Modularity", score: dims.modularity ?? 0 },
    { metric: "Maintainability", score: dims.maintainability ?? 0 },
  ];

  const fileChartData = report.file_metrics.slice(0, 8).map((fm) => ({
    name: String(fm.module).split(".").pop(),
    complexity: fm.complexity_sum,
    coupling: fm.total_coupling,
  }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[#F4F6FC]">Architecture Health Radar</h1>
          <p className="text-xs text-[#9BA9BF]">
            Deterministic structural health scores calculated directly from AST complexity, coupling, cycles, and diagnostics.
          </p>
        </div>
        <button
          onClick={() => loadHealth(true)}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#151F32] hover:bg-[#1B2940] border border-[#27354B] text-xs text-[#F4F6FC]"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          Recalculate Health
        </button>
      </div>

      {/* Top Score Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="bg-[#151F32] border border-[#8B7CFF]/40 rounded-md p-4">
          <div className="text-[11px] uppercase text-[#9BA9BF]">Overall Health</div>
          <div className="text-2xl font-mono font-bold text-[#8B7CFF] mt-1">
            {report.overall_score}
            <span className="text-xs text-[#9BA9BF]">/100</span>
          </div>
        </div>
        {radarData.map((d) => (
          <div key={d.metric} className="bg-[#151F32] border border-[#27354B] rounded-md p-4">
            <div className="text-[11px] uppercase text-[#9BA9BF]">{d.metric}</div>
            <div className="text-2xl font-mono font-semibold text-[#F4F6FC] mt-1">
              {d.score}
            </div>
          </div>
        ))}
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4">
          <div className="text-xs font-semibold text-[#F4F6FC] mb-2">Health Dimensions Radar</div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <RadarChart data={radarData}>
                <PolarGrid stroke="#27354B" />
                <PolarAngleAxis dataKey="metric" stroke="#9BA9BF" fontSize={11} />
                <PolarRadiusAxis domain={[0, 100]} stroke="#9BA9BF" fontSize={10} />
                <Radar dataKey="score" stroke="#8B7CFF" fill="#8B7CFF" fillOpacity={0.35} />
              </RadarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4">
          <div className="text-xs font-semibold text-[#F4F6FC] mb-2">
            Top Modules by Complexity & Coupling
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={fileChartData}>
                <CartesianGrid stroke="#27354B" strokeDasharray="3 3" />
                <XAxis dataKey="name" stroke="#9BA9BF" fontSize={11} />
                <YAxis stroke="#9BA9BF" fontSize={11} />
                <Tooltip
                  contentStyle={{ backgroundColor: "#101827", border: "1px solid #27354B", fontSize: 12 }}
                />
                <Bar dataKey="complexity" name="Complexity Sum" fill="#F5B94C" />
                <Bar dataKey="coupling" name="Fan-In + Fan-Out" fill="#42C6D9" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Circular Dependencies + Performance Indicator if available */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-[#9BA9BF] mb-2">
            Circular Dependency Cycles ({report.circular_dependencies.length})
          </div>
          {report.circular_dependencies.length === 0 ? (
            <p className="text-xs text-[#39C98A]">No circular module import cycles detected.</p>
          ) : (
            <div className="space-y-2">
              {report.circular_dependencies.map((c, idx) => (
                <div
                  key={idx}
                  className="p-2.5 rounded bg-[#FF647C]/10 border border-[#FF647C]/30 text-xs font-mono text-[#FF647C]"
                >
                  {c.cycle.join(" → ")}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-[#9BA9BF] mb-2">
            Test Coverage & Latest Benchmark Indicator
          </div>
          <div className="space-y-2 text-xs">
            <div className="flex justify-between p-2 rounded bg-[#101827] border border-[#27354B]">
              <span className="text-[#9BA9BF]">Detected Test Files</span>
              <span className="font-mono text-[#F4F6FC]">{dims.test_file_count ?? 0}</span>
            </div>
            <div className="flex justify-between p-2 rounded bg-[#101827] border border-[#27354B]">
              <span className="text-[#9BA9BF]">Modules Without Test Imports</span>
              <span className="font-mono text-[#F5B94C]">{dims.untested_module_count ?? 0}</span>
            </div>
            {dims.latest_benchmark ? (
              <div className="p-2 rounded bg-[#42C6D9]/10 border border-[#42C6D9]/30 font-mono text-[11px]">
                Latest Measured Benchmark ({dims.latest_benchmark.func_a}):{" "}
                {dims.latest_benchmark.median_ms} ms median ·{" "}
                {dims.latest_benchmark.peak_memory_kb} KB peak
              </div>
            ) : (
              <div className="text-[#9BA9BF] text-[11px]">
                No runtime benchmark recorded yet (timings appear only after running Performance Intelligence).
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Ranked Warnings */}
      <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4 space-y-2.5">
        <div className="text-xs font-semibold uppercase tracking-wider text-[#9BA9BF]">
          Maintenance Warnings & Explanations ({report.warnings.length})
        </div>
        {report.warnings.length === 0 ? (
          <p className="text-xs text-[#39C98A]">No architectural warnings triggered.</p>
        ) : (
          report.warnings.map((w, idx) => (
            <div
              key={idx}
              className="p-3 rounded bg-[#101827] border border-[#27354B] flex items-start gap-2.5 text-xs"
            >
              <ShieldAlert
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  w.severity === "error"
                    ? "text-[#FF647C]"
                    : w.severity === "warning"
                    ? "text-[#F5B94C]"
                    : "text-[#42C6D9]"
                }`}
              />
              <div>
                <div className="font-medium text-[#F4F6FC]">{w.title}</div>
                <div className="font-mono text-[11px] text-[#42C6D9] mt-0.5">{w.detail}</div>
                <div className="text-[#9BA9BF] mt-1">{w.explanation}</div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* File-Level Complexity & Coupling Heatmap + Tables */}
      <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4 space-y-3">
        <div className="text-xs font-semibold uppercase tracking-wider text-[#9BA9BF]">
          Module Risk Heatmap (Complexity × Coupling)
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
          {report.file_metrics.map((fm) => {
            const heat = Number(fm.complexity_sum || 0) + Number(fm.total_coupling || 0) * 2;
            const tone =
              heat >= 18
                ? "bg-[#FF647C]/20 border-[#FF647C]/50 text-[#FF647C]"
                : heat >= 10
                ? "bg-[#F5B94C]/15 border-[#F5B94C]/40 text-[#F5B94C]"
                : "bg-[#39C98A]/10 border-[#39C98A]/30 text-[#39C98A]";
            return (
              <div key={fm.file_path} className={`p-2.5 rounded border text-xs ${tone}`}>
                <div className="font-mono font-semibold truncate text-[#F4F6FC]" title={fm.file_path}>
                  {String(fm.file_path).split("/").pop()}
                </div>
                <div className="text-[10px] font-mono mt-1 opacity-90">
                  CC:{fm.complexity_sum} · Cpl:{fm.total_coupling} · {fm.line_count}L
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4 overflow-x-auto">
          <div className="text-xs font-semibold uppercase tracking-wider text-[#9BA9BF] mb-2">
            File-Level Analysis ({report.file_metrics.length})
          </div>
          <table className="w-full text-left text-xs">
            <thead className="text-[11px] text-[#9BA9BF] border-b border-[#27354B]">
              <tr>
                <th className="py-1.5 pr-2">File</th>
                <th className="py-1.5 pr-2">LOC</th>
                <th className="py-1.5 pr-2">CC</th>
                <th className="py-1.5 pr-2">Coupling</th>
                <th className="py-1.5">Tested</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#27354B]/60 font-mono text-[11px]">
              {report.file_metrics.map((fm) => (
                <tr key={fm.file_path}>
                  <td className="py-1.5 pr-2 text-[#F4F6FC] truncate max-w-[190px]" title={fm.file_path}>
                    {fm.file_path}
                  </td>
                  <td className="py-1.5 pr-2 text-[#9BA9BF]">{fm.line_count}</td>
                  <td className="py-1.5 pr-2 text-[#F5B94C]">{fm.complexity_sum}</td>
                  <td className="py-1.5 pr-2 text-[#42C6D9]">
                    {fm.fan_in}↓ / {fm.fan_out}↑
                  </td>
                  <td className="py-1.5">
                    <span className={fm.covered_by_test_import ? "text-[#39C98A]" : "text-[#9BA9BF]"}>
                      {fm.covered_by_test_import ? "yes" : "no"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4 overflow-x-auto">
          <div className="text-xs font-semibold uppercase tracking-wider text-[#9BA9BF] mb-2">
            Function-Level Complexity ({report.function_metrics.length})
          </div>
          <table className="w-full text-left text-xs">
            <thead className="text-[11px] text-[#9BA9BF] border-b border-[#27354B]">
              <tr>
                <th className="py-1.5 pr-2">Function</th>
                <th className="py-1.5 pr-2">File</th>
                <th className="py-1.5 pr-2">CC</th>
                <th className="py-1.5">Calls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#27354B]/60 font-mono text-[11px]">
              {report.function_metrics.slice(0, 12).map((fn) => (
                <tr key={fn.qualified_name}>
                  <td className="py-1.5 pr-2 text-[#F4F6FC] truncate max-w-[160px]" title={fn.qualified_name}>
                    {fn.name}()
                  </td>
                  <td className="py-1.5 pr-2 text-[#9BA9BF] truncate max-w-[150px]">
                    {fn.file_path}:{fn.line_number}
                  </td>
                  <td className="py-1.5 pr-2 text-[#F5B94C]">{fn.complexity}</td>
                  <td className="py-1.5 text-[#42C6D9]">{fn.call_count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Documented Scoring Rules */}
      <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4">
        <div className="text-xs font-semibold uppercase tracking-wider text-[#9BA9BF] mb-3">
          Documented Metrics & Scoring Rules
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
          {Object.entries(report.scoring_rules).map(([name, rule]) => (
            <div key={name} className="p-3 rounded bg-[#101827] border border-[#27354B]">
              <div className="font-mono font-semibold text-[#8B7CFF]">{name}</div>
              <div className="font-mono text-[11px] text-[#42C6D9] mt-1">{rule.formula}</div>
              <div className="text-[#9BA9BF] mt-1">{rule.description}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

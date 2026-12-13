import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Bug,
  Boxes,
  FileCode2,
  FolderPlus,
  Gauge,
  GitBranch,
  History,
  Network,
  Play,
  ShieldAlert,
  Wrench,
} from "lucide-react";
import { api } from "../api/client";
import { EmptyState, ErrorState, LoadingState } from "../components/StatusStates";
import { useProject } from "../context/ProjectContext";

const MODULE_SHORTCUTS = [
  { to: "/architecture", title: "Architecture Mapper", desc: "Interactive dependency & symbol graph", icon: Network, color: "text-[#8B7CFF]" },
  { to: "/debug", title: "Bug Journey", desc: "Isolated Python trace & error replay", icon: Bug, color: "text-[#FF647C]" },
  { to: "/fixes", title: "Smart Fixes", desc: "Reviewable syntax & quality patches", icon: Wrench, color: "text-[#39C98A]" },
  { to: "/ripple", title: "Change Ripple", desc: "Predict direct & indirect impact", icon: GitBranch, color: "text-[#42C6D9]" },
  { to: "/performance", title: "Performance", desc: "A/B runtime & memory benchmarks", icon: Gauge, color: "text-[#F5B94C]" },
  { to: "/health", title: "Health Radar", desc: "Coupling, cycles & complexity score", icon: ShieldAlert, color: "text-[#39C98A]" },
  { to: "/ai", title: "AI Code Assistant", desc: "Source-grounded repository Q&A", icon: Bot, color: "text-[#8B7CFF]" },
  { to: "/timemachine", title: "Time Machine", desc: "Compare architectural snapshots", icon: History, color: "text-[#42C6D9]" },
];

export function OverviewPage() {
  const { currentProject, currentProjectId, refreshProjects, notify } = useProject();
  const [overview, setOverview] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [loadingDemo, setLoadingDemo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  const loadOverview = async () => {
    if (!currentProjectId) {
      setOverview(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await api.getProjectOverview(currentProjectId);
      setOverview(data);
    } catch (err: any) {
      setError(err.message || "Failed to load overview");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentProjectId]);

  const handleLoadDemo = async () => {
    setLoadingDemo(true);
    try {
      const proj = await api.loadDemoProject();
      await refreshProjects(proj.id);
      notify("success", "Loaded and analyzed CODELENS Demo Repository.");
    } catch (err: any) {
      notify("error", err.message || "Failed to load demo repository");
    } finally {
      setLoadingDemo(false);
    }
  };

  if (!currentProject) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-semibold text-[#F4F6FC]">CODELENS Intelligence Overview</h1>
          <p className="text-xs text-[#9BA9BF] mt-1 font-mono">UNDERSTAND. DEBUG. OPTIMIZE. PREDICT.</p>
        </div>
        <EmptyState
          title="No Repository Loaded"
          description="Create a project and upload a Python/Java ZIP archive, or load the built-in CODELENS Demo Repository to explore all seven software intelligence modules."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                onClick={handleLoadDemo}
                disabled={loadingDemo}
                className="inline-flex items-center gap-2 px-4 py-2 rounded bg-[#8B7CFF] hover:bg-[#7a69f5] text-xs font-medium text-white disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                {loadingDemo ? "Loading Demo Repository..." : "Load CODELENS Demo Repository"}
              </button>
              <button
                onClick={() => navigate("/workspace")}
                className="inline-flex items-center gap-2 px-4 py-2 rounded bg-[#1B2940] hover:bg-[#233552] border border-[#27354B] text-xs font-medium text-[#F4F6FC]"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                Open Folder / Code Workspace
              </button>
            </div>
          }
        />
      </div>
    );
  }

  if (loading && !overview) return <LoadingState label="Loading project metrics..." />;
  if (error) return <ErrorState message={error} onRetry={loadOverview} />;

  const latest = overview?.latest_analysis;
  const sev = overview?.diagnostics_by_severity || { error: 0, warning: 0, info: 0 };

  const statCards = [
    { label: "Analyzed Files", value: latest?.analyzed_files ?? 0, sub: `${currentProject.file_count} total indexed`, icon: FileCode2, accent: "text-[#42C6D9]" },
    { label: "Functions & Classes", value: (latest?.total_functions ?? 0) + (latest?.total_classes ?? 0), sub: `${latest?.total_classes ?? 0} classes · ${latest?.total_functions ?? 0} functions`, icon: Boxes, accent: "text-[#8B7CFF]" },
    { label: "Extracted Dependencies", value: latest?.total_dependencies ?? 0, sub: `${latest?.total_modules ?? 0} modules mapped`, icon: Network, accent: "text-[#39C98A]" },
    { label: "Detected Diagnostics", value: latest?.total_diagnostics ?? 0, sub: `${sev.error} errors · ${sev.warning} warnings`, icon: AlertTriangle, accent: sev.error > 0 ? "text-[#FF647C]" : "text-[#F5B94C]" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-semibold text-[#F4F6FC]">{currentProject.name}</h1>
            <span className="px-2 py-0.5 rounded bg-[#1B2940] border border-[#27354B] text-[11px] font-mono text-[#42C6D9]">
              {currentProject.primary_language}
            </span>
          </div>
          <p className="text-xs text-[#9BA9BF] mt-1">
            {currentProject.description || "Connected repository ready for interactive analysis."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => navigate("/workspace")}
            className="px-3 py-1.5 rounded bg-[#151F32] hover:bg-[#1B2940] border border-[#27354B] text-xs font-medium text-[#42C6D9]"
          >
            Open Code Workspace
          </button>
          <button
            onClick={() => navigate("/architecture")}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#8B7CFF] hover:bg-[#7a69f5] text-xs font-medium text-white"
          >
            Open Architecture Map
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {statCards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="bg-[#151F32] border border-[#27354B] rounded-md p-4 flex items-start justify-between"
            >
              <div>
                <div className="text-xs text-[#9BA9BF]">{card.label}</div>
                <div className="text-2xl font-semibold font-mono text-[#F4F6FC] mt-1">
                  {card.value}
                </div>
                <div className="text-[11px] text-[#9BA9BF] mt-1">{card.sub}</div>
              </div>
              <div className="p-2 rounded bg-[#1B2940] border border-[#27354B]">
                <Icon className={`w-4 h-4 ${card.accent}`} />
              </div>
            </div>
          );
        })}
      </div>

      {/* Complexity Summary + Module Shortcuts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4 space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#9BA9BF]">
            Complexity & Fix Status
          </h2>
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3 rounded bg-[#101827] border border-[#27354B]">
              <div className="text-[11px] text-[#9BA9BF]">Avg Cyclomatic</div>
              <div className="text-lg font-mono font-semibold text-[#F4F6FC] mt-0.5">
                {latest?.avg_complexity ?? 0}
              </div>
            </div>
            <div className="p-3 rounded bg-[#101827] border border-[#27354B]">
              <div className="text-[11px] text-[#9BA9BF]">Max Cyclomatic</div>
              <div className="text-lg font-mono font-semibold text-[#F5B94C] mt-0.5">
                {latest?.max_complexity ?? 0}
              </div>
            </div>
          </div>
          <div className="p-3 rounded bg-[#101827] border border-[#27354B] flex items-center justify-between">
            <div>
              <div className="text-xs font-medium text-[#F4F6FC]">Pending Smart Fixes</div>
              <div className="text-[11px] text-[#9BA9BF]">Reviewable syntax & code-quality patches</div>
            </div>
            <button
              onClick={() => navigate("/fixes")}
              className="px-2.5 py-1 rounded bg-[#1B2940] hover:bg-[#233552] border border-[#27354B] text-xs font-mono text-[#39C98A]"
            >
              {overview?.pending_fixes_count ?? 0} fixes
            </button>
          </div>
        </div>

        <div className="lg:col-span-2 bg-[#151F32] border border-[#27354B] rounded-md p-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#9BA9BF] mb-3">
            Intelligence Modules
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
            {MODULE_SHORTCUTS.map((m) => {
              const Icon = m.icon;
              return (
                <button
                  key={m.to}
                  onClick={() => navigate(m.to)}
                  className="text-left p-3 rounded bg-[#101827] hover:bg-[#1B2940] border border-[#27354B] transition-colors group"
                >
                  <Icon className={`w-4 h-4 ${m.color} mb-2`} />
                  <div className="text-xs font-medium text-[#F4F6FC] group-hover:text-white">
                    {m.title}
                  </div>
                  <div className="text-[11px] text-[#9BA9BF] mt-0.5 line-clamp-2">{m.desc}</div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Recent Analyses & Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#9BA9BF] mb-3">
            Recent Analysis Runs
          </h2>
          {overview?.recent_analyses?.length ? (
            <div className="space-y-2">
              {overview.recent_analyses.map((r: any) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between px-3 py-2 rounded bg-[#101827] border border-[#27354B] text-xs"
                >
                  <div>
                    <span className="font-mono text-[#F4F6FC]">Run #{r.id}</span>
                    <span className="text-[#9BA9BF] ml-2">
                      {r.analyzed_files} files · {r.total_functions} functions · {r.total_dependencies} deps
                    </span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded font-mono text-[11px] ${
                      r.status === "completed"
                        ? "bg-[#39C98A]/15 text-[#39C98A]"
                        : "bg-[#FF647C]/15 text-[#FF647C]"
                    }`}
                  >
                    {r.status}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[#9BA9BF]">No analysis runs recorded yet.</p>
          )}
        </div>

        <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#9BA9BF] mb-3">
            Recent Project Activity
          </h2>
          {overview?.recent_activity?.length ? (
            <div className="space-y-2">
              {overview.recent_activity.map((act: any, idx: number) => (
                <div
                  key={idx}
                  className="flex items-start justify-between px-3 py-2 rounded bg-[#101827] border border-[#27354B] text-xs"
                >
                  <div>
                    <div className="font-medium text-[#F4F6FC]">{act.title}</div>
                    <div className="text-[11px] text-[#9BA9BF]">{act.detail}</div>
                  </div>
                  <span className="text-[10px] font-mono text-[#9BA9BF] shrink-0 ml-2">
                    {new Date(act.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[#9BA9BF]">No activity recorded yet.</p>
          )}
        </div>
      </div>
    </div>
  );
}

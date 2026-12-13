import React, { useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import {
  Activity,
  Bell,
  Bot,
  Bug,
  ChevronLeft,
  ChevronRight,
  Code2,
  Cpu,
  FolderKanban,
  Gauge,
  GitBranch,
  History,
  LayoutDashboard,
  Network,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  Wrench,
  X,
} from "lucide-react";
import { useProject } from "../context/ProjectContext";

const NAV_ITEMS = [
  { to: "/", label: "Overview", icon: LayoutDashboard },
  { to: "/projects", label: "Projects", icon: FolderKanban },
  { to: "/workspace", label: "Code Workspace", icon: Code2 },
  { to: "/architecture", label: "Architecture Mapper", icon: Network },
  { to: "/debug", label: "Bug Journey", icon: Bug },
  { to: "/fixes", label: "Smart Fixes", icon: Wrench },
  { to: "/ripple", label: "Change Ripple", icon: GitBranch },
  { to: "/performance", label: "Performance", icon: Gauge },
  { to: "/health", label: "Health Radar", icon: ShieldAlert },
  { to: "/ai", label: "AI Assistant", icon: Bot },
  { to: "/timemachine", label: "Time Machine", icon: History },
  { to: "/settings", label: "Settings", icon: Settings },
];

export function Layout({ children }: { children: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const {
    projects,
    currentProject,
    currentProjectId,
    setCurrentProjectId,
    triggerAnalysis,
    analyzing,
    globalSearch,
    setGlobalSearch,
    notifications,
    dismissNotification,
  } = useProject();
  const navigate = useNavigate();

  const statusColor =
    currentProject?.latest_analysis_status === "completed"
      ? "text-[#39C98A] bg-[#39C98A]/10 border-[#39C98A]/30"
      : currentProject?.latest_analysis_status === "failed"
      ? "text-[#FF647C] bg-[#FF647C]/10 border-[#FF647C]/30"
      : "text-[#F5B94C] bg-[#F5B94C]/10 border-[#F5B94C]/30";

  return (
    <div className="min-h-screen flex bg-[#0B1020] text-[#F4F6FC]">
      {/* Left Sidebar */}
      <aside
        className={`${
          collapsed ? "w-16" : "w-60"
        } bg-[#101827] border-r border-[#27354B] flex flex-col shrink-0 transition-all duration-200`}
      >
        <div className="h-14 px-3.5 flex items-center justify-between border-b border-[#27354B]">
          {!collapsed && (
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded bg-[#8B7CFF]/20 border border-[#8B7CFF]/50 flex items-center justify-center shrink-0">
                <Cpu className="w-4 h-4 text-[#8B7CFF]" />
              </div>
              <div className="truncate">
                <div className="text-sm font-bold tracking-wider text-[#F4F6FC]">CODELENS</div>
                <div className="text-[10px] font-mono text-[#42C6D9] tracking-tight">
                  UNISYS PS02
                </div>
              </div>
            </div>
          )}
          <button
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="p-1.5 rounded hover:bg-[#1B2940] text-[#9BA9BF] hover:text-[#F4F6FC]"
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 py-3 px-2 space-y-0.5 overflow-y-auto">
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === "/"}
              className={({ isActive }) =>
                `flex items-center gap-2.5 px-2.5 py-2 rounded text-xs font-medium transition-colors ${
                  isActive
                    ? "bg-[#8B7CFF]/15 text-[#F4F6FC] border border-[#8B7CFF]/40"
                    : "text-[#9BA9BF] hover:text-[#F4F6FC] hover:bg-[#151F32] border border-transparent"
                }`
              }
              title={collapsed ? label : undefined}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {!collapsed && <span className="truncate">{label}</span>}
            </NavLink>
          ))}
        </nav>

        {/* User / Team Footer */}
        <div className="p-3 border-t border-[#27354B] bg-[#101827]">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded bg-[#1B2940] border border-[#27354B] flex items-center justify-center text-xs font-semibold text-[#42C6D9] shrink-0">
              TA
            </div>
            {!collapsed && (
              <div className="min-w-0">
                <div className="text-xs font-medium text-[#F4F6FC] truncate">Team Abhyudaya</div>
                <div className="text-[10px] text-[#9BA9BF] truncate">CODERED'26 Workspace</div>
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Navbar */}
        <header className="h-14 bg-[#101827] border-b border-[#27354B] px-5 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-[11px] uppercase tracking-wider text-[#9BA9BF] hidden sm:inline">
                Project
              </span>
              <select
                value={currentProjectId ?? ""}
                onChange={(e) => setCurrentProjectId(e.target.value ? Number(e.target.value) : null)}
                className="bg-[#151F32] border border-[#27354B] rounded px-2.5 py-1.5 text-xs text-[#F4F6FC] focus:outline-none focus:border-[#8B7CFF] max-w-[230px]"
              >
                {projects.length === 0 && <option value="">No project selected</option>}
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.file_count} files)
                  </option>
                ))}
              </select>
            </div>

            {currentProject && (
              <div className="hidden md:flex items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] font-mono ${statusColor}`}
                >
                  <Activity className="w-3 h-3" />
                  {analyzing ? "analyzing..." : currentProject.latest_analysis_status}
                </span>
                <button
                  onClick={triggerAnalysis}
                  disabled={analyzing}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#151F32] hover:bg-[#1B2940] border border-[#27354B] text-xs text-[#F4F6FC] disabled:opacity-50"
                  title="Re-run static analysis on working copy"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${analyzing ? "animate-spin" : ""}`} />
                  <span className="hidden lg:inline">Re-analyze</span>
                </button>
              </div>
            )}

            {/* Global Search */}
            <div className="relative flex-1 max-w-xs ml-auto">
              <Search className="w-3.5 h-3.5 text-[#9BA9BF] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && globalSearch.trim()) {
                    navigate("/architecture");
                  }
                }}
                placeholder="Search symbol, file, or module..."
                className="w-full bg-[#151F32] border border-[#27354B] rounded pl-8 pr-3 py-1.5 text-xs text-[#F4F6FC] placeholder-[#9BA9BF]/60 focus:outline-none focus:border-[#8B7CFF]"
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => navigate("/ai")}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#8B7CFF]/15 hover:bg-[#8B7CFF]/25 border border-[#8B7CFF]/40 text-xs font-medium text-[#F4F6FC]"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#8B7CFF]" />
              Ask AI
            </button>
            <div className="relative p-1.5 rounded bg-[#151F32] border border-[#27354B] text-[#9BA9BF]">
              <Bell className="w-4 h-4" />
              {notifications.length > 0 && (
                <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-[#42C6D9]" />
              )}
            </div>
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1 p-5 overflow-y-auto">{children}</main>
      </div>

      {/* Toast Notifications */}
      {notifications.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 space-y-2 max-w-sm">
          {notifications.map((n) => (
            <div
              key={n.id}
              className={`flex items-start gap-2.5 px-3.5 py-2.5 rounded border shadow-xl text-xs bg-[#151F32] ${
                n.type === "error"
                  ? "border-[#FF647C]/50 text-[#F4F6FC]"
                  : n.type === "success"
                  ? "border-[#39C98A]/50 text-[#F4F6FC]"
                  : "border-[#42C6D9]/50 text-[#F4F6FC]"
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full mt-1 shrink-0 ${
                  n.type === "error"
                    ? "bg-[#FF647C]"
                    : n.type === "success"
                    ? "bg-[#39C98A]"
                    : "bg-[#42C6D9]"
                }`}
              />
              <span className="flex-1">{n.message}</span>
              <button
                onClick={() => dismissNotification(n.id)}
                className="text-[#9BA9BF] hover:text-[#F4F6FC]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

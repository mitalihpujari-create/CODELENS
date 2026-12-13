import React from "react";
import { Cpu, Database, Lock, ShieldCheck, Terminal } from "lucide-react";
import { LoadingState } from "../components/StatusStates";
import { useProject } from "../context/ProjectContext";
import { useTerminal } from "../context/TerminalContext";

export function SettingsPage() {
  const { systemStatus } = useProject();
  const {
    terminalEnabled,
    setTerminalEnabled,
    bridgeOnline,
    bridgeError,
    connectBridge,
    manualToken,
    setManualToken,
    shells,
  } = useTerminal();

  if (!systemStatus) return <LoadingState label="Loading backend system configuration..." />;

  return (
    <div className="space-y-5 max-w-4xl">
      <div>
        <h1 className="text-lg font-semibold text-[#F4F6FC]">Platform Settings & Security Status</h1>
        <p className="text-xs text-[#9BA9BF]">
          Live backend runtime configuration, local PTY terminal pairing, sandbox isolation status, and AI provider mode.
        </p>
      </div>

      {/* Integrated PTY Terminal Settings */}
      <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4 space-y-3 text-xs">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold text-[#F4F6FC]">
            <Terminal className="w-4 h-4 text-[#39C98A]" />
            Integrated Local PTY Terminal (node-pty Bridge)
          </div>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={terminalEnabled}
              onChange={(e) => setTerminalEnabled(e.target.checked)}
              className="accent-[#8B7CFF]"
            />
            <span className="font-mono text-[#F4F6FC]">
              {terminalEnabled ? "Enabled" : "Disabled"}
            </span>
          </label>
        </div>

        <p className="text-[11px] text-[#9BA9BF] leading-relaxed">
          When enabled, Code Workspace connects to the localhost-only Node.js PTY bridge (
          <span className="font-mono text-[#42C6D9]">127.0.0.1:8002</span>) using WebSocket + session
          token authentication. Shell commands run with your current OS user permissions and PATH;
          FastAPI never exposes shell execution routes.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <div className="p-2.5 rounded bg-[#101827] border border-[#27354B] space-y-1">
            <div className="flex justify-between">
              <span className="text-[#9BA9BF]">Bridge Status</span>
              <span className={`font-mono ${bridgeOnline ? "text-[#39C98A]" : "text-[#F5B94C]"}`}>
                {bridgeOnline ? "Connected" : "Offline"}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#9BA9BF]">Detected Shells</span>
              <span className="font-mono text-[#F4F6FC]">
                {shells.length > 0 ? shells.map((s) => s.id).join(", ") : "n/a"}
              </span>
            </div>
            {bridgeError && <div className="text-[11px] text-[#FF647C] pt-1">{bridgeError}</div>}
          </div>

          <div className="p-2.5 rounded bg-[#101827] border border-[#27354B] space-y-2">
            <label className="block text-[11px] text-[#9BA9BF]">
              Optional Manual Bridge Token (only needed outside Vite dev pairing)
            </label>
            <div className="flex gap-2">
              <input
                type="password"
                value={manualToken}
                onChange={(e) => setManualToken(e.target.value)}
                placeholder="Paste CODELENS_TERMINAL_TOKEN"
                className="flex-1 bg-[#151F32] border border-[#27354B] rounded px-2.5 py-1 text-xs font-mono text-[#F4F6FC]"
              />
              <button
                onClick={() => connectBridge()}
                className="px-3 py-1 rounded bg-[#42C6D9] text-[#0B1020] font-semibold text-xs"
              >
                Test
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4 space-y-2.5 text-xs">
          <div className="flex items-center gap-2 font-semibold text-[#F4F6FC]">
            <ShieldCheck className="w-4 h-4 text-[#42C6D9]" />
            Bug Journey & Benchmark Sandbox
          </div>
          <div className="flex justify-between py-1 border-b border-[#27354B]">
            <span className="text-[#9BA9BF]">Active Mode</span>
            <span className="font-mono text-[#42C6D9]">{systemStatus.sandbox.active_mode}</span>
          </div>
          <div className="flex justify-between py-1 border-b border-[#27354B]">
            <span className="text-[#9BA9BF]">Execution Timeout</span>
            <span className="font-mono">{systemStatus.sandbox.execution_timeout_seconds}s</span>
          </div>
          <div className="flex justify-between py-1 border-b border-[#27354B]">
            <span className="text-[#9BA9BF]">Benchmark Timeout</span>
            <span className="font-mono">{systemStatus.sandbox.benchmark_timeout_seconds}s</span>
          </div>
          <p className="text-[11px] text-[#9BA9BF] pt-1 leading-relaxed">
            {systemStatus.sandbox.note}
          </p>
        </div>

        <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4 space-y-2.5 text-xs">
          <div className="flex items-center gap-2 font-semibold text-[#F4F6FC]">
            <Cpu className="w-4 h-4 text-[#8B7CFF]" />
            AI Integration (Environment-Driven)
          </div>
          <div className="flex justify-between py-1 border-b border-[#27354B]">
            <span className="text-[#9BA9BF]">Active Provider</span>
            <span className="font-mono text-[#8B7CFF]">{systemStatus.ai.active_provider}</span>
          </div>
          <div className="flex justify-between py-1 border-b border-[#27354B]">
            <span className="text-[#9BA9BF]">Model / Engine</span>
            <span className="font-mono">{systemStatus.ai.model}</span>
          </div>
          <div className="flex justify-between py-1 border-b border-[#27354B]">
            <span className="text-[#9BA9BF]">External Key Configured</span>
            <span className="font-mono">
              {systemStatus.ai.configured ? "Yes (via env)" : "No (local fallback)"}
            </span>
          </div>
          <p className="text-[11px] text-[#9BA9BF] pt-1 leading-relaxed">
            {systemStatus.ai.message}
          </p>
        </div>

        <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4 space-y-2.5 text-xs">
          <div className="flex items-center gap-2 font-semibold text-[#F4F6FC]">
            <Database className="w-4 h-4 text-[#39C98A]" />
            Storage & Database
          </div>
          <div className="flex justify-between py-1 border-b border-[#27354B]">
            <span className="text-[#9BA9BF]">Active Dialect</span>
            <span className="font-mono text-[#39C98A]">{systemStatus.database_backend}</span>
          </div>
          <p className="text-[11px] text-[#9BA9BF] pt-1">
            SQLAlchemy ORM layer supports SQLite for local development and PostgreSQL via DATABASE_URL.
          </p>
        </div>

        <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4 space-y-2.5 text-xs">
          <div className="flex items-center gap-2 font-semibold text-[#F4F6FC]">
            <Lock className="w-4 h-4 text-[#F5B94C]" />
            Upload & Parsing Limits
          </div>
          <div className="flex justify-between py-1 border-b border-[#27354B]">
            <span className="text-[#9BA9BF]">Max ZIP Upload Size</span>
            <span className="font-mono">{systemStatus.upload_limits.max_upload_size_mb} MB</span>
          </div>
          <div className="flex justify-between py-1 border-b border-[#27354B]">
            <span className="text-[#9BA9BF]">Max Files Per Project</span>
            <span className="font-mono">{systemStatus.upload_limits.max_project_files}</span>
          </div>
          <div className="flex justify-between py-1">
            <span className="text-[#9BA9BF]">Supported Languages</span>
            <span className="font-mono">{systemStatus.upload_limits.supported_languages.join(", ")}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

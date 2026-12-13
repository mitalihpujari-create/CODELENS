import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertOctagon,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  SkipBack,
  Terminal,
  Wrench,
} from "lucide-react";
import { api } from "../api/client";
import { CodeViewer } from "../components/CodeViewer";
import { EmptyState, ErrorState, NoticeBanner } from "../components/StatusStates";
import { useProject } from "../context/ProjectContext";
import type { ExecutionRun, FunctionEntity, ProjectFile } from "../types";

export function BugJourneyPage() {
  const { currentProjectId, systemStatus, notify } = useProject();
  const navigate = useNavigate();

  const [files, setFiles] = useState<ProjectFile[]>([]);
  const [functions, setFunctions] = useState<FunctionEntity[]>([]);
  const [selectedFile, setSelectedFile] = useState("");
  const [entryFunc, setEntryFunc] = useState("");
  const [argsText, setArgsText] = useState("");
  const [stdinData, setStdinData] = useState("");

  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [runs, setRuns] = useState<ExecutionRun[]>([]);
  const [activeRun, setActiveRun] = useState<ExecutionRun | null>(null);
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [sourceCode, setSourceCode] = useState("");
  const [sourceLang, setSourceLang] = useState("python");

  useEffect(() => {
    if (!currentProjectId) return;
    Promise.all([
      api.listProjectFiles(currentProjectId),
      api.getAnalysisEntities(currentProjectId),
      api.listDebugRuns(currentProjectId),
    ])
      .then(([fRes, eRes, rRes]) => {
        const runnable = fRes.files.filter((f) => f.language === "python" || f.language === "java");
        setFiles(runnable);
        setFunctions(eRes.functions);
        setRuns(rRes);
        const preferred =
          runnable.find((f) => f.relative_path.includes("buggy_runtime")) ||
          runnable.find((f) => f.relative_path === "app.py") ||
          runnable[0];
        if (preferred) setSelectedFile(preferred.relative_path);
        if (rRes.length > 0) {
          api.getDebugRun(currentProjectId, rRes[0].id).then((full) => {
            setActiveRun(full);
            setStepIdx(Math.max(0, full.events.length - 1));
          });
        }
      })
      .catch((err: any) => setError(err.message));
  }, [currentProjectId]);

  const currentEvent = activeRun?.events[stepIdx] || null;
  const displayFilePath = currentEvent?.file_path || activeRun?.file_path || selectedFile;

  useEffect(() => {
    if (!currentProjectId || !displayFilePath) return;
    api
      .getFileContent(currentProjectId, displayFilePath)
      .then((fc) => {
        setSourceCode(fc.content);
        setSourceLang(fc.language);
      })
      .catch(() => {});
  }, [currentProjectId, displayFilePath]);

  useEffect(() => {
    if (!playing || !activeRun) return;
    if (stepIdx >= activeRun.events.length - 1) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => setStepIdx((s) => s + 1), 450);
    return () => clearTimeout(timer);
  }, [playing, stepIdx, activeRun]);

  const handleRunTrace = async () => {
    if (!currentProjectId || !selectedFile) return;
    setRunning(true);
    setError(null);
    setPlaying(false);
    try {
      const args = argsText.trim() ? argsText.split(",").map((s) => s.trim()) : [];
      const res = await api.runDebugTrace(currentProjectId, {
        file_path: selectedFile,
        entry_function: entryFunc || null,
        args,
        stdin_data: stdinData,
      });
      setActiveRun(res);
      setRuns((prev) => [res, ...prev]);
      const excIdx = res.events.findIndex((e) => e.event_type === "exception");
      setStepIdx(excIdx >= 0 ? excIdx : 0);
      notify(res.status === "error" ? "info" : "success", `Execution finished (${res.status}).`);
    } catch (err: any) {
      setError(err.message || "Execution trace failed");
    } finally {
      setRunning(false);
    }
  };

  if (!currentProjectId) {
    return (
      <EmptyState
        title="No Project Selected"
        description="Select a project to trace Python execution and inspect runtime errors."
      />
    );
  }

  const fileFunctions = functions.filter((f) => f.file_path === selectedFile && !f.is_method);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[#F4F6FC]">Bug Journey — Visual Execution Tracer</h1>
          <p className="text-xs text-[#9BA9BF]">
            Isolated Python <span className="font-mono text-[#42C6D9]">sys.settrace</span> call-flow timeline and Java compile-run verification.
          </p>
        </div>
        <button
          onClick={() => navigate("/fixes")}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#151F32] hover:bg-[#1B2940] border border-[#27354B] text-xs text-[#39C98A]"
        >
          <Wrench className="w-3.5 h-3.5" />
          Open Smart Fixes
        </button>
      </div>

      {systemStatus && (
        <NoticeBanner
          tone={systemStatus.sandbox.active_mode === "docker" ? "info" : "warning"}
          title={`Sandbox Mode: ${systemStatus.sandbox.active_mode}`}
          message={systemStatus.sandbox.note}
        />
      )}

      {/* Execution Controls */}
      <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className="md:col-span-4">
          <label className="block text-[11px] text-[#9BA9BF] mb-1">Source File</label>
          <select
            value={selectedFile}
            onChange={(e) => {
              setSelectedFile(e.target.value);
              setEntryFunc("");
            }}
            className="w-full bg-[#101827] border border-[#27354B] rounded px-2.5 py-1.5 text-xs font-mono text-[#F4F6FC]"
          >
            {files.map((f) => (
              <option key={f.relative_path} value={f.relative_path}>
                {f.relative_path} ({f.language})
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-3">
          <label className="block text-[11px] text-[#9BA9BF] mb-1">Entry Function (optional)</label>
          <select
            value={entryFunc}
            onChange={(e) => setEntryFunc(e.target.value)}
            className="w-full bg-[#101827] border border-[#27354B] rounded px-2.5 py-1.5 text-xs font-mono text-[#F4F6FC]"
          >
            <option value="">__main__ (script top-level)</option>
            {fileFunctions.map((fn) => (
              <option key={fn.qualified_name} value={fn.name}>
                {fn.name}({fn.parameters.join(", ")})
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-2">
          <label className="block text-[11px] text-[#9BA9BF] mb-1">Args (comma-separated)</label>
          <input
            type="text"
            value={argsText}
            onChange={(e) => setArgsText(e.target.value)}
            placeholder="e.g. 10, 20"
            className="w-full bg-[#101827] border border-[#27354B] rounded px-2.5 py-1.5 text-xs font-mono text-[#F4F6FC]"
          />
        </div>

        <div className="md:col-span-2">
          <label className="block text-[11px] text-[#9BA9BF] mb-1">Stdin</label>
          <input
            type="text"
            value={stdinData}
            onChange={(e) => setStdinData(e.target.value)}
            placeholder="optional stdin"
            className="w-full bg-[#101827] border border-[#27354B] rounded px-2.5 py-1.5 text-xs font-mono text-[#F4F6FC]"
          />
        </div>

        <div className="md:col-span-1">
          <button
            onClick={handleRunTrace}
            disabled={running || !selectedFile}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded bg-[#8B7CFF] hover:bg-[#7a69f5] text-xs font-medium text-white disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            {running ? "..." : "Trace"}
          </button>
        </div>
      </div>

      {error && <ErrorState message={error} />}

      {!activeRun ? (
        <EmptyState
          title="No Execution Trace Yet"
          description="Select a Python file (for example 'broken_examples/buggy_runtime.py' or 'app.py') and click Trace to record real runtime calls, returns, and exceptions."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: Timeline & Call Tree */}
          <div className="lg:col-span-5 bg-[#151F32] border border-[#27354B] rounded-md p-4 flex flex-col h-[560px]">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div>
                <div className="text-xs font-semibold text-[#F4F6FC]">
                  Execution Sequence ({activeRun.events.length} steps)
                </div>
                <div className="text-[11px] font-mono text-[#9BA9BF]">
                  mode: {activeRun.execution_mode} · {activeRun.duration_ms} ms
                </div>
              </div>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => {
                    setPlaying(false);
                    setStepIdx(0);
                  }}
                  className="p-1.5 rounded bg-[#1B2940] border border-[#27354B] text-[#F4F6FC]"
                  title="First step"
                >
                  <SkipBack className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => setStepIdx((s) => Math.max(0, s - 1))}
                  className="p-1.5 rounded bg-[#1B2940] border border-[#27354B] text-[#F4F6FC]"
                  title="Previous step"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => setPlaying((p) => !p)}
                  className="p-1.5 rounded bg-[#8B7CFF] text-white"
                  title={playing ? "Pause replay" : "Replay trace"}
                >
                  {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                </button>
                <button
                  onClick={() => setStepIdx((s) => Math.min(activeRun.events.length - 1, s + 1))}
                  className="p-1.5 rounded bg-[#1B2940] border border-[#27354B] text-[#F4F6FC]"
                  title="Next step"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Exception Alert */}
            {activeRun.exception_type && (
              <div className="mb-3 p-2.5 rounded bg-[#FF647C]/15 border border-[#FF647C]/40 flex items-start gap-2 text-xs">
                <AlertOctagon className="w-4 h-4 text-[#FF647C] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="font-mono font-semibold text-[#FF647C]">
                    {activeRun.exception_type}: {activeRun.exception_message}
                  </div>
                  <div className="text-[11px] font-mono text-[#F4F6FC]/80 mt-0.5">
                    at {activeRun.error_file}:{activeRun.error_line}
                  </div>
                </div>
              </div>
            )}

            {/* Events List (indented by depth = Call Tree + Timeline) */}
            <div className="flex-1 overflow-y-auto space-y-1 pr-1">
              {activeRun.events.map((ev, idx) => {
                const active = idx === stepIdx;
                const badgeColor =
                  ev.event_type === "exception"
                    ? "text-[#FF647C]"
                    : ev.event_type === "call"
                    ? "text-[#8B7CFF]"
                    : ev.event_type === "return"
                    ? "text-[#39C98A]"
                    : "text-[#42C6D9]";
                return (
                  <button
                    key={ev.id}
                    onClick={() => {
                      setPlaying(false);
                      setStepIdx(idx);
                    }}
                    style={{ paddingLeft: `${Math.min(ev.depth, 6) * 12 + 8}px` }}
                    className={`w-full text-left py-1.5 pr-2 rounded border text-xs transition-colors ${
                      active
                        ? "bg-[#8B7CFF]/20 border-[#8B7CFF]/50"
                        : "bg-[#101827] border-[#27354B] hover:bg-[#1B2940]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono truncate">
                        <span className={`uppercase text-[10px] mr-1.5 ${badgeColor}`}>
                          {ev.event_type}
                        </span>
                        <span className="text-[#F4F6FC]">{ev.function_name}()</span>
                      </span>
                      <span className="text-[10px] font-mono text-[#9BA9BF] shrink-0">
                        L{ev.line_number}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#9BA9BF] truncate mt-0.5">{ev.detail}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: Highlighted Source + Locals & Stdout/Stderr */}
          <div className="lg:col-span-7 space-y-3">
            <div className="bg-[#151F32] border border-[#27354B] rounded-md p-3">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-mono text-[#F4F6FC]">
                  {displayFilePath} {currentEvent ? `(Line ${currentEvent.line_number})` : ""}
                </span>
                <span className="text-[11px] font-mono text-[#42C6D9]">
                  Step {activeRun.events.length ? stepIdx + 1 : 0} / {activeRun.events.length}
                </span>
              </div>
              <CodeViewer
                code={sourceCode}
                language={sourceLang}
                highlightLine={currentEvent?.line_number ?? activeRun.error_line ?? null}
                height="340px"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="bg-[#151F32] border border-[#27354B] rounded-md p-3">
                <div className="text-[11px] uppercase tracking-wider text-[#9BA9BF] mb-2">
                  Frame Locals Snapshot
                </div>
                {currentEvent && Object.keys(currentEvent.locals_preview).length > 0 ? (
                  <div className="space-y-1 font-mono text-[11px] max-h-36 overflow-y-auto">
                    {Object.entries(currentEvent.locals_preview).map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-2 bg-[#101827] px-2 py-1 rounded border border-[#27354B]">
                        <span className="text-[#8B7CFF]">{k}</span>
                        <span className="text-[#F4F6FC] truncate">{String(v)}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-[#9BA9BF]">No local variables in current step.</p>
                )}
              </div>

              <div className="bg-[#151F32] border border-[#27354B] rounded-md p-3">
                <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-[#9BA9BF] mb-2">
                  <Terminal className="w-3.5 h-3.5" />
                  Stdout / Stderr
                </div>
                <pre className="text-[11px] font-mono bg-[#0B1020] border border-[#27354B] rounded p-2 max-h-36 overflow-y-auto whitespace-pre-wrap text-[#F4F6FC]">
                  {activeRun.stdout || activeRun.stderr || "(no output)"}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Recent Runs History */}
      {runs.length > 1 && (
        <div className="bg-[#151F32] border border-[#27354B] rounded-md p-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-[#9BA9BF] mb-2">
            Recent Trace History
          </div>
          <div className="flex flex-wrap gap-2">
            {runs.slice(0, 8).map((r) => (
              <button
                key={r.id}
                onClick={() =>
                  api.getDebugRun(currentProjectId, r.id).then((full) => {
                    setActiveRun(full);
                    setStepIdx(0);
                  })
                }
                className={`px-2.5 py-1.5 rounded border text-xs font-mono ${
                  activeRun?.id === r.id
                    ? "bg-[#8B7CFF]/20 border-[#8B7CFF]/50 text-[#F4F6FC]"
                    : "bg-[#101827] border-[#27354B] text-[#9BA9BF]"
                }`}
              >
                #{r.id} {r.file_path} ({r.status})
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

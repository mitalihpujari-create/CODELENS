import React, { useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Gauge, Play } from "lucide-react";
import { api } from "../api/client";
import { EmptyState, ErrorState, NoticeBanner } from "../components/StatusStates";
import { useProject } from "../context/ProjectContext";
import type { Benchmark, FunctionEntity } from "../types";

export function PerformancePage() {
  const { currentProjectId, notify } = useProject();
  const [functions, setFunctions] = useState<FunctionEntity[]>([]);
  const [benchmarks, setBenchmarks] = useState<Benchmark[]>([]);
  const [active, setActive] = useState<Benchmark | null>(null);

  const [label, setLabel] = useState("Pair Search O(n^2) vs O(n)");
  const [fileA, setFileA] = useState("");
  const [funcA, setFuncA] = useState("");
  const [fileB, setFileB] = useState("");
  const [funcB, setFuncB] = useState("");
  const [inputPayload, setInputPayload] = useState("400");
  const [warmupRuns, setWarmupRuns] = useState(2);
  const [repeatRuns, setRepeatRuns] = useState(10);

  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!currentProjectId) return;
    Promise.all([
      api.getAnalysisEntities(currentProjectId),
      api.listBenchmarks(currentProjectId),
    ])
      .then(([ent, bms]) => {
        const pyFuncs = ent.functions.filter((f) => f.file_path.endsWith(".py") && !f.is_method);
        setFunctions(pyFuncs);
        setBenchmarks(bms);
        if (bms.length > 0) setActive(bms[0]);

        const slow = pyFuncs.find((f) => f.name.includes("bruteforce")) || pyFuncs[0];
        const fast = pyFuncs.find((f) => f.name.includes("hashset")) || pyFuncs[1];
        if (slow) {
          setFileA(slow.file_path);
          setFuncA(slow.name);
        }
        if (fast) {
          setFileB(fast.file_path);
          setFuncB(fast.name);
        }
      })
      .catch((err: any) => setError(err.message));
  }, [currentProjectId]);

  const handleRunBenchmark = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentProjectId || !fileA || !funcA) return;
    setRunning(true);
    setError(null);
    try {
      const bm = await api.runBenchmark(currentProjectId, {
        label,
        file_a: fileA,
        func_a: funcA,
        file_b: fileB || null,
        func_b: funcB || null,
        input_payload: inputPayload,
        warmup_runs: warmupRuns,
        repeat_runs: repeatRuns,
      });
      setActive(bm);
      setBenchmarks((prev) => [bm, ...prev]);
      notify(bm.status === "completed" ? "success" : "error", `Benchmark finished (${bm.status}).`);
    } catch (err: any) {
      setError(err.message || "Benchmark execution failed");
    } finally {
      setRunning(false);
    }
  };

  if (!currentProjectId) {
    return (
      <EmptyState
        title="No Project Selected"
        description="Select a project to run isolated runtime and memory benchmarks."
      />
    );
  }

  const runSeriesData =
    active?.result_a?.ok && active.result_a.run_times_ms
      ? active.result_a.run_times_ms.map((tA, idx) => ({
          run: `#${idx + 1}`,
          [active.func_a]: tA,
          ...(active.result_b?.ok && active.result_b.run_times_ms
            ? { [active.func_b || "Impl B"]: active.result_b.run_times_ms[idx] }
            : {}),
        }))
      : [];

  const comparisonBarData =
    active?.result_a?.ok
      ? [
          {
            name: active.func_a,
            median_ms: active.result_a.median_ms,
            peak_memory_kb: active.result_a.peak_memory_kb,
          },
          ...(active.result_b?.ok
            ? [
                {
                  name: active.func_b || "Impl B",
                  median_ms: active.result_b.median_ms,
                  peak_memory_kb: active.result_b.peak_memory_kb,
                },
              ]
            : []),
        ]
      : [];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold text-[#F4F6FC]">Performance Intelligence — Runtime & Memory Analyzer</h1>
        <p className="text-xs text-[#9BA9BF]">
          Controlled A/B benchmarking with warmups, repeated iterations, median runtime (ms), and <span className="font-mono text-[#42C6D9]">tracemalloc</span> peak allocation (KB).
        </p>
      </div>

      {/* Benchmark Configuration Form */}
      <form
        onSubmit={handleRunBenchmark}
        className="bg-[#151F32] border border-[#27354B] rounded-md p-4 space-y-3"
      >
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div className="md:col-span-2">
            <label className="block text-[11px] text-[#9BA9BF] mb-1">Benchmark Label</label>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="w-full bg-[#101827] border border-[#27354B] rounded px-3 py-1.5 text-xs text-[#F4F6FC]"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#9BA9BF] mb-1">Test Input (JSON or literal)</label>
            <input
              type="text"
              value={inputPayload}
              onChange={(e) => setInputPayload(e.target.value)}
              className="w-full bg-[#101827] border border-[#27354B] rounded px-3 py-1.5 text-xs font-mono text-[#F4F6FC]"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] text-[#9BA9BF] mb-1">Warmups</label>
              <input
                type="number"
                min={0}
                max={10}
                value={warmupRuns}
                onChange={(e) => setWarmupRuns(Number(e.target.value))}
                className="w-full bg-[#101827] border border-[#27354B] rounded px-2.5 py-1.5 text-xs font-mono text-[#F4F6FC]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#9BA9BF] mb-1">Repeats</label>
              <input
                type="number"
                min={3}
                max={30}
                value={repeatRuns}
                onChange={(e) => setRepeatRuns(Number(e.target.value))}
                className="w-full bg-[#101827] border border-[#27354B] rounded px-2.5 py-1.5 text-xs font-mono text-[#F4F6FC]"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="p-3 rounded bg-[#101827] border border-[#27354B]">
            <div className="text-[11px] font-mono text-[#8B7CFF] mb-1.5">IMPLEMENTATION A</div>
            <select
              value={fileA && funcA ? `${fileA}::${funcA}` : ""}
              onChange={(e) => {
                const [f, fn] = e.target.value.split("::");
                setFileA(f || "");
                setFuncA(fn || "");
              }}
              className="w-full bg-[#151F32] border border-[#27354B] rounded px-2.5 py-1.5 text-xs font-mono text-[#F4F6FC]"
            >
              {functions.map((f) => (
                <option key={f.qualified_name} value={`${f.file_path}::${f.name}`}>
                  {f.file_path} → {f.name}({f.parameters.join(", ")})
                </option>
              ))}
            </select>
          </div>

          <div className="p-3 rounded bg-[#101827] border border-[#27354B]">
            <div className="text-[11px] font-mono text-[#42C6D9] mb-1.5">
              IMPLEMENTATION B (Optional Comparison)
            </div>
            <select
              value={fileB && funcB ? `${fileB}::${funcB}` : ""}
              onChange={(e) => {
                if (!e.target.value) {
                  setFileB("");
                  setFuncB("");
                } else {
                  const [f, fn] = e.target.value.split("::");
                  setFileB(f || "");
                  setFuncB(fn || "");
                }
              }}
              className="w-full bg-[#151F32] border border-[#27354B] rounded px-2.5 py-1.5 text-xs font-mono text-[#F4F6FC]"
            >
              <option value="">None (single implementation)</option>
              {functions.map((f) => (
                <option key={f.qualified_name} value={`${f.file_path}::${f.name}`}>
                  {f.file_path} → {f.name}({f.parameters.join(", ")})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={running || !funcA}
            className="inline-flex items-center gap-2 px-4 py-2 rounded bg-[#8B7CFF] hover:bg-[#7a69f5] text-xs font-medium text-white disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            {running ? "Executing Benchmark..." : "Run Controlled Benchmark"}
          </button>
        </div>
      </form>

      {error && <ErrorState message={error} />}

      {!active ? (
        <EmptyState
          title="No Benchmark Measured Yet"
          description="Select Implementation A and optional Implementation B above and click Run Controlled Benchmark to measure real runtime and memory."
        />
      ) : (
        <div className="space-y-4">
          {active.error_message && <ErrorState message={active.error_message} />}

          {/* Side-by-side Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[
              { title: `Implementation A: ${active.func_a}`, data: active.result_a, accent: "#8B7CFF" },
              ...(active.result_b
                ? [{ title: `Implementation B: ${active.func_b}`, data: active.result_b, accent: "#42C6D9" }]
                : []),
            ].map((card) => (
              <div
                key={card.title}
                className="bg-[#151F32] border border-[#27354B] rounded-md p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span style={{ color: card.accent }} className="text-xs font-mono font-semibold">
                    {card.title}
                  </span>
                  <span className="text-[11px] font-mono text-[#9BA9BF]">
                    {active.repeat_runs} runs ({active.warmup_runs} warmup)
                  </span>
                </div>
                {card.data.ok ? (
                  <div className="grid grid-cols-3 gap-2.5 text-xs">
                    <div className="p-2.5 rounded bg-[#101827] border border-[#27354B]">
                      <div className="text-[10px] text-[#9BA9BF]">Median Runtime</div>
                      <div className="text-base font-mono font-semibold text-[#F4F6FC]">
                        {card.data.median_ms} ms
                      </div>
                    </div>
                    <div className="p-2.5 rounded bg-[#101827] border border-[#27354B]">
                      <div className="text-[10px] text-[#9BA9BF]">Peak Memory</div>
                      <div className="text-base font-mono font-semibold text-[#39C98A]">
                        {card.data.peak_memory_kb} KB
                      </div>
                    </div>
                    <div className="p-2.5 rounded bg-[#101827] border border-[#27354B]">
                      <div className="text-[10px] text-[#9BA9BF]">Std Dev</div>
                      <div className="text-base font-mono font-semibold text-[#F5B94C]">
                        ±{card.data.stdev_ms} ms
                      </div>
                    </div>
                    <div className="col-span-3 text-[11px] font-mono text-[#9BA9BF] flex justify-between">
                      <span>Min: {card.data.min_ms} ms</span>
                      <span>Mean: {card.data.mean_ms} ms</span>
                      <span>Max: {card.data.max_ms} ms</span>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-[#FF647C]">{card.data.error}</p>
                )}
              </div>
            ))}
          </div>

          {/* Charts */}
          {runSeriesData.length > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4">
                <div className="text-xs font-semibold text-[#F4F6FC] mb-3">
                  Per-Run Execution Time (ms)
                </div>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={runSeriesData}>
                      <CartesianGrid stroke="#27354B" strokeDasharray="3 3" />
                      <XAxis dataKey="run" stroke="#9BA9BF" fontSize={11} />
                      <YAxis stroke="#9BA9BF" fontSize={11} unit=" ms" />
                      <Tooltip
                        contentStyle={{ backgroundColor: "#101827", border: "1px solid #27354B", fontSize: 12 }}
                      />
                      <Legend />
                      <Line type="monotone" dataKey={active.func_a} stroke="#8B7CFF" strokeWidth={2} />
                      {active.result_b?.ok && (
                        <Line
                          type="monotone"
                          dataKey={active.func_b || "Impl B"}
                          stroke="#42C6D9"
                          strokeWidth={2}
                        />
                      )}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4">
                <div className="text-xs font-semibold text-[#F4F6FC] mb-3">
                  Median Runtime & Memory Comparison
                </div>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={comparisonBarData}>
                      <CartesianGrid stroke="#27354B" strokeDasharray="3 3" />
                      <XAxis dataKey="name" stroke="#9BA9BF" fontSize={11} />
                      <YAxis stroke="#9BA9BF" fontSize={11} />
                      <Tooltip
                        contentStyle={{ backgroundColor: "#101827", border: "1px solid #27354B", fontSize: 12 }}
                      />
                      <Legend />
                      <Bar dataKey="median_ms" name="Median (ms)" fill="#8B7CFF" />
                      <Bar dataKey="peak_memory_kb" name="Peak Memory (KB)" fill="#39C98A" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}

          {/* Observations & Environment */}
          <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4 space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-[#9BA9BF]">
              Measured Observations & Environment
            </div>
            <ul className="space-y-1 text-xs text-[#F4F6FC]">
              {active.observations.map((obs, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <Gauge className="w-3.5 h-3.5 text-[#42C6D9] shrink-0 mt-0.5" />
                  <span>{obs}</span>
                </li>
              ))}
            </ul>
            <div className="text-[11px] font-mono text-[#9BA9BF] pt-2 border-t border-[#27354B]">
              Environment: Python {active.environment_info.python_version} · {active.environment_info.platform} · CPUs: {active.environment_info.cpu_count} · Sandbox: {active.environment_info.sandbox_mode}
            </div>
          </div>

          {benchmarks.length > 1 && (
            <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-[#9BA9BF] mb-2">
                Performance History
              </div>
              <div className="flex flex-wrap gap-2">
                {benchmarks.map((b) => (
                  <button
                    key={b.id}
                    onClick={() => setActive(b)}
                    className={`px-3 py-1.5 rounded border text-xs font-mono ${
                      active.id === b.id
                        ? "bg-[#8B7CFF]/20 border-[#8B7CFF]/50 text-[#F4F6FC]"
                        : "bg-[#101827] border-[#27354B] text-[#9BA9BF]"
                    }`}
                  >
                    #{b.id} {b.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

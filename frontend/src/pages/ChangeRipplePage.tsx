import React, { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { CheckSquare, GitBranch, Search } from "lucide-react";
import { api } from "../api/client";
import { EmptyState, ErrorState, LoadingState, NoticeBanner } from "../components/StatusStates";
import { useProject } from "../context/ProjectContext";
import type { RippleAnalysis } from "../types";

const ROLE_STYLES: Record<string, { border: string; bg: string; label: string; badge: string }> = {
  selected: { border: "#8B7CFF", bg: "#1B2940", label: "SELECTED", badge: "#8B7CFF" },
  direct: { border: "#FF647C", bg: "#151F32", label: "DIRECT", badge: "#FF647C" },
  indirect: { border: "#F5B94C", bg: "#151F32", label: "INDIRECT", badge: "#F5B94C" },
  test_recommendation: { border: "#39C98A", bg: "#101827", label: "TEST", badge: "#39C98A" },
};

function RippleNode({ data }: { data: any }) {
  const st = ROLE_STYLES[data.role] || ROLE_STYLES.indirect;
  return (
    <div
      style={{ borderColor: st.border, backgroundColor: st.bg }}
      className="px-3 py-2 rounded border shadow-md min-w-[165px] max-w-[220px]"
    >
      <Handle type="target" position={Position.Top} className="!bg-[#42C6D9] !w-2 !h-2" />
      <div style={{ color: st.badge }} className="text-[9px] font-mono font-semibold">
        {st.label}
      </div>
      <div className="text-xs font-mono text-[#F4F6FC] truncate mt-0.5">{data.label}</div>
      {data.file_path && (
        <div className="text-[10px] text-[#9BA9BF] truncate">{data.file_path}</div>
      )}
      <Handle type="source" position={Position.Bottom} className="!bg-[#8B7CFF] !w-2 !h-2" />
    </div>
  );
}

const nodeTypes = { rippleNode: RippleNode };

export function ChangeRipplePage() {
  const { currentProjectId } = useProject();
  const [searchParams] = useSearchParams();

  const [options, setOptions] = useState<Array<{ key: string; label: string; group: string }>>([]);
  const [selectedKey, setSelectedKey] = useState("");
  const [filterText, setFilterText] = useState("");
  const [maxDepth, setMaxDepth] = useState(4);
  const [result, setResult] = useState<RippleAnalysis | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!currentProjectId) return;
    api
      .getAnalysisEntities(currentProjectId)
      .then((res) => {
        const opts: Array<{ key: string; label: string; group: string }> = [
          ...res.functions.map((f) => ({
            key: `function:${f.qualified_name}`,
            label: `${f.qualified_name}() — ${f.file_path}:${f.line_number}`,
            group: "Functions",
          })),
          ...res.classes.map((c) => ({
            key: `class:${c.qualified_name}`,
            label: `class ${c.qualified_name} — ${c.file_path}`,
            group: "Classes",
          })),
          ...res.modules.map((m) => ({
            key: `module:${m.name}`,
            label: `module ${m.name} — ${m.file_path}`,
            group: "Modules",
          })),
        ];
        setOptions(opts);
        const paramKey = searchParams.get("key");
        const initial =
          (paramKey && opts.some((o) => o.key === paramKey) ? paramKey : null) ||
          opts.find((o) => o.key.includes("validate_discount"))?.key ||
          opts[0]?.key ||
          "";
        setSelectedKey(initial);
      })
      .catch((err: any) => setError(err.message));
  }, [currentProjectId, searchParams]);

  const runRipple = async (keyToRun = selectedKey) => {
    if (!currentProjectId || !keyToRun) return;
    setLoading(true);
    setError(null);
    try {
      const data = await api.analyzeRipple(currentProjectId, keyToRun, maxDepth);
      setResult(data);
    } catch (err: any) {
      setError(err.message || "Ripple analysis failed");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedKey && currentProjectId) {
      runRipple(selectedKey);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey]);

  const { flowNodes, flowEdges } = useMemo(() => {
    if (!result) return { flowNodes: [] as Node[], flowEdges: [] as Edge[] };
    const q = filterText.trim().toLowerCase();

    const buckets: Record<string, typeof result.graph_nodes> = {
      selected: [],
      direct: [],
      indirect: [],
      test_recommendation: [],
    };
    for (const n of result.graph_nodes) {
      if (q && n.type !== "selected") {
        const hay = `${n.label} ${n.data?.file_path || ""}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      (buckets[n.type] || buckets.indirect).push(n);
    }

    const visibleIds = new Set<string>();
    Object.values(buckets).forEach((arr) => arr.forEach((n) => visibleIds.add(n.id)));

    const yPos: Record<string, number> = {
      selected: 40,
      direct: 190,
      indirect: 350,
      test_recommendation: 520,
    };

    const nodes: Node[] = [];
    Object.entries(buckets).forEach(([role, list]) => {
      const cols = Math.max(3, Math.ceil(Math.sqrt(list.length)));
      list.forEach((n, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        nodes.push({
          id: n.id,
          type: "rippleNode",
          position: { x: 40 + col * 240, y: (yPos[role] || 200) + row * 105 },
          data: { ...n.data, label: n.label, role: n.type },
        });
      });
    });

    const edges: Edge[] = result.graph_edges
      .filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target))
      .map((e) => {
        const color = e.relation_type === "recommended_test" ? "#39C98A" : "#42C6D9";
        return {
          id: e.id,
          source: e.source,
          target: e.target,
          label: e.relation_type,
          animated: true,
          markerEnd: { type: MarkerType.ArrowClosed, color },
          style: { stroke: color, strokeWidth: 1.5 },
          labelStyle: { fill: "#F4F6FC", fontSize: 10 },
          labelBgStyle: { fill: "#101827" },
        };
      });

    return { flowNodes: nodes, flowEdges: edges };
  }, [result, filterText]);

  if (!currentProjectId) {
    return (
      <EmptyState
        title="No Project Selected"
        description="Select a project to analyze downstream Change Ripple impact."
      />
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-[#F4F6FC]">Change Ripple — Impact Prediction</h1>
        <p className="text-xs text-[#9BA9BF]">
          Select any function, class, or module to trace direct dependents, indirect callers, and recommended tests.
        </p>
      </div>

      <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4 flex flex-wrap items-end gap-3">
        <div className="flex-1 min-w-[260px]">
          <label className="block text-[11px] text-[#9BA9BF] mb-1">Target Component</label>
          <select
            value={selectedKey}
            onChange={(e) => setSelectedKey(e.target.value)}
            className="w-full bg-[#101827] border border-[#27354B] rounded px-3 py-1.5 text-xs font-mono text-[#F4F6FC]"
          >
            {options.map((o) => (
              <option key={o.key} value={o.key}>
                [{o.group}] {o.label}
              </option>
            ))}
          </select>
        </div>

        <div className="w-28">
          <label className="block text-[11px] text-[#9BA9BF] mb-1">Max Depth</label>
          <input
            type="number"
            min={1}
            max={8}
            value={maxDepth}
            onChange={(e) => setMaxDepth(Number(e.target.value))}
            className="w-full bg-[#101827] border border-[#27354B] rounded px-2.5 py-1.5 text-xs font-mono text-[#F4F6FC]"
          />
        </div>

        <div className="w-56 relative">
          <label className="block text-[11px] text-[#9BA9BF] mb-1">Filter Impact Graph</label>
          <Search className="w-3.5 h-3.5 text-[#9BA9BF] absolute left-2.5 bottom-2" />
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter nodes..."
            className="w-full bg-[#101827] border border-[#27354B] rounded pl-8 pr-2.5 py-1.5 text-xs text-[#F4F6FC]"
          />
        </div>

        <button
          onClick={() => runRipple(selectedKey)}
          disabled={!selectedKey || loading}
          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded bg-[#42C6D9] hover:bg-[#36b2c4] text-xs font-semibold text-[#0B1020]"
        >
          <GitBranch className="w-3.5 h-3.5" />
          Predict Ripple
        </button>
      </div>

      {result && <NoticeBanner tone="info" title="Scope Notice" message={result.disclaimer} />}
      {loading && <LoadingState label="Computing transitive dependency ripple..." />}
      {error && <ErrorState message={error} onRetry={() => runRipple(selectedKey)} />}

      {!loading && result && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-8 bg-[#101827] border border-[#27354B] rounded-md h-[540px] relative">
            <ReactFlow nodes={flowNodes} edges={flowEdges} nodeTypes={nodeTypes} fitView>
              <Background color="#1B2940" gap={20} />
              <Controls />
            </ReactFlow>
            <div className="absolute bottom-3 left-3 bg-[#151F32]/95 border border-[#27354B] rounded px-3 py-1.5 flex items-center gap-3 text-[11px] font-mono">
              <span className="text-[#8B7CFF]">● Selected</span>
              <span className="text-[#FF647C]">● Direct</span>
              <span className="text-[#F5B94C]">● Indirect</span>
              <span className="text-[#39C98A]">● Recommended Test</span>
            </div>
          </div>

          <div className="lg:col-span-4 bg-[#151F32] border border-[#27354B] rounded-md p-4 h-[540px] overflow-y-auto space-y-4 text-xs">
            <div>
              <div className="text-[11px] uppercase text-[#9BA9BF]">Selected Component</div>
              <div className="font-mono text-sm font-semibold text-[#8B7CFF] mt-0.5 break-all">
                {result.selected_component.qualified_name || result.selected_component.label}
              </div>
              <div className="font-mono text-[11px] text-[#9BA9BF]">
                {result.selected_component.file_path}:{result.selected_component.line_number}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="p-2.5 rounded bg-[#101827] border border-[#27354B]">
                <div className="text-[11px] text-[#9BA9BF]">Direct Dependents</div>
                <div className="text-lg font-mono font-semibold text-[#FF647C]">
                  {result.direct_dependents.length}
                </div>
              </div>
              <div className="p-2.5 rounded bg-[#101827] border border-[#27354B]">
                <div className="text-[11px] text-[#9BA9BF]">Indirect Dependents</div>
                <div className="text-lg font-mono font-semibold text-[#F5B94C]">
                  {result.indirect_dependents.length}
                </div>
              </div>
            </div>

            <div>
              <div className="text-[11px] uppercase text-[#9BA9BF] mb-1.5">
                Potentially Affected Files ({result.affected_files.length})
              </div>
              <div className="space-y-1">
                {result.affected_files.map((fp) => (
                  <div
                    key={fp}
                    className="font-mono text-[11px] px-2 py-1 rounded bg-[#101827] border border-[#27354B] text-[#F4F6FC]"
                  >
                    {fp}
                  </div>
                ))}
              </div>
            </div>

            <div>
              <div className="text-[11px] uppercase text-[#9BA9BF] mb-1.5">
                Affected Functions ({result.affected_functions.length})
              </div>
              <div className="space-y-1">
                {result.affected_functions.length === 0 ? (
                  <span className="text-[#9BA9BF]">None detected</span>
                ) : (
                  result.affected_functions.map((fn) => (
                    <div
                      key={fn}
                      className="font-mono text-[11px] px-2 py-1 rounded bg-[#101827] border border-[#27354B] text-[#42C6D9]"
                    >
                      {fn}()
                    </div>
                  ))
                )}
              </div>
            </div>

            <div>
              <div className="text-[11px] uppercase text-[#9BA9BF] mb-1.5">
                Recommended Validation Steps
              </div>
              {result.recommended_tests.length === 0 ? (
                <p className="text-[#9BA9BF]">
                  No matching test files imported the affected modules. Run a manual smoke test on{" "}
                  <span className="font-mono">{result.selected_component.file_path}</span>.
                </p>
              ) : (
                <div className="space-y-2">
                  {result.recommended_tests.map((rt) => (
                    <div
                      key={rt.file_path}
                      className="p-2.5 rounded bg-[#39C98A]/10 border border-[#39C98A]/30 space-y-1"
                    >
                      <div className="flex items-center gap-1.5 font-mono text-[#39C98A] font-medium">
                        <CheckSquare className="w-3.5 h-3.5" />
                        {rt.file_path}
                      </div>
                      {rt.reasons.map((r, i) => (
                        <div key={i} className="text-[11px] text-[#9BA9BF]">
                          • {r}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

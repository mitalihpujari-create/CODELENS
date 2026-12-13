import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  type Edge,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Code2, ExternalLink, GitBranch, Search } from "lucide-react";
import { api } from "../api/client";
import { EmptyState, ErrorState, LoadingState } from "../components/StatusStates";
import { useProject } from "../context/ProjectContext";
import type { ArchitectureGraph } from "../types";

const TYPE_STYLES: Record<string, { border: string; bg: string; badge: string; tag: string }> = {
  module: { border: "#8B7CFF", bg: "#151F32", badge: "#8B7CFF", tag: "MODULE" },
  class: { border: "#42C6D9", bg: "#151F32", badge: "#42C6D9", tag: "CLASS" },
  function: { border: "#39C98A", bg: "#101827", badge: "#39C98A", tag: "FN" },
  external: { border: "#9BA9BF", bg: "#101827", badge: "#9BA9BF", tag: "EXT" },
};

function ArchNode({ data }: { data: any }) {
  const style = TYPE_STYLES[data.entity_type] || TYPE_STYLES.module;
  const dimmed = data.dimmed;
  const selected = data.isSelected;
  return (
    <div
      style={{
        borderColor: selected ? "#F4F6FC" : style.border,
        backgroundColor: style.bg,
        opacity: dimmed ? 0.25 : 1,
      }}
      className="px-3 py-2 rounded border text-left shadow-md min-w-[155px] max-w-[210px] transition-opacity"
    >
      <Handle type="target" position={Position.Top} className="!bg-[#8B7CFF] !w-2 !h-2" />
      <div className="flex items-center justify-between gap-2 mb-1">
        <span
          style={{ color: style.badge }}
          className="text-[9px] font-mono font-semibold tracking-wider"
        >
          {style.tag}
        </span>
        {data.complexity !== undefined && (
          <span className="text-[9px] font-mono text-[#F5B94C]">CC:{data.complexity}</span>
        )}
      </div>
      <div className="text-xs font-mono font-medium text-[#F4F6FC] truncate">{data.label}</div>
      {data.file_path && (
        <div className="text-[10px] text-[#9BA9BF] truncate mt-0.5">{data.file_path}</div>
      )}
      <Handle type="source" position={Position.Bottom} className="!bg-[#42C6D9] !w-2 !h-2" />
    </div>
  );
}

const nodeTypes = { archNode: ArchNode };

export function ArchitectureMapperPage() {
  const { currentProjectId, globalSearch, setJumpTarget } = useProject();
  const navigate = useNavigate();

  const [graph, setGraph] = useState<ArchitectureGraph | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [includeExternal, setIncludeExternal] = useState(false);
  const [showModules, setShowModules] = useState(true);
  const [showClasses, setShowClasses] = useState(true);
  const [showFunctions, setShowFunctions] = useState(true);
  const [selectedFileFilter, setSelectedFileFilter] = useState("ALL");
  const [search, setSearch] = useState(globalSearch);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, any> | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);

  useEffect(() => {
    if (globalSearch) setSearch(globalSearch);
  }, [globalSearch]);

  const loadGraph = async () => {
    if (!currentProjectId) return;
    setLoading(true);
    setError(null);
    try {
      const activeTypes: string[] = [];
      if (showModules) activeTypes.push("module");
      if (showClasses) activeTypes.push("class");
      if (showFunctions) activeTypes.push("function");
      if (includeExternal) activeTypes.push("external");
      const data = await api.getArchitectureGraph(
        currentProjectId,
        includeExternal,
        activeTypes.join(",")
      );
      setGraph(data);
    } catch (err: any) {
      setError(err.message || "Failed to load architecture graph");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setSelectedKey(null);
    setDetails(null);
    loadGraph();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentProjectId, includeExternal, showModules, showClasses, showFunctions]);

  const handleSelectNode = async (nodeId: string) => {
    setSelectedKey(nodeId);
    if (!currentProjectId || nodeId.startsWith("external:")) {
      setDetails(null);
      return;
    }
    setDetailsLoading(true);
    try {
      const info = await api.getComponentDetails(currentProjectId, nodeId);
      setDetails(info);
    } catch {
      setDetails(null);
    } finally {
      setDetailsLoading(false);
    }
  };

  const availableFiles = useMemo(() => {
    if (!graph) return [] as string[];
    const set = new Set<string>();
    graph.nodes.forEach((n) => {
      if (n.data?.file_path) set.add(String(n.data.file_path));
    });
    return Array.from(set).sort();
  }, [graph]);

  const { flowNodes, flowEdges } = useMemo(() => {
    if (!graph) return { flowNodes: [] as Node[], flowEdges: [] as Edge[] };
    const q = search.trim().toLowerCase();

    // Group nodes by tier for clean deterministic layout
    const tiers: Record<string, typeof graph.nodes> = {
      module: [],
      class: [],
      function: [],
      external: [],
    };
    for (const n of graph.nodes) {
      if (selectedFileFilter !== "ALL" && n.data?.file_path !== selectedFileFilter) {
        continue;
      }
      if (q) {
        const hay = `${n.label} ${n.data?.file_path || ""} ${n.id}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      (tiers[n.type] || tiers.module).push(n);
    }

    const visibleIds = new Set<string>();
    Object.values(tiers).forEach((arr) => arr.forEach((n) => visibleIds.add(n.id)));

    // Compute connected neighbor set when a node is selected
    const connectedIds = new Set<string>();
    if (selectedKey) {
      connectedIds.add(selectedKey);
      for (const e of graph.edges) {
        if (e.source === selectedKey) connectedIds.add(e.target);
        if (e.target === selectedKey) connectedIds.add(e.source);
      }
    }

    const tierY: Record<string, number> = {
      module: 40,
      class: 210,
      function: 380,
      external: 560,
    };

    const nodes: Node[] = [];
    Object.entries(tiers).forEach(([tName, list]) => {
      const cols = Math.max(4, Math.ceil(Math.sqrt(list.length)));
      list.forEach((n, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        nodes.push({
          id: n.id,
          type: "archNode",
          position: { x: 40 + col * 240, y: (tierY[tName] || 40) + row * 115 },
          data: {
            ...n.data,
            label: n.label,
            entity_type: n.type,
            isSelected: n.id === selectedKey,
            dimmed: Boolean(selectedKey && !connectedIds.has(n.id)),
          },
        });
      });
    });

    const edges: Edge[] = graph.edges
      .filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target))
      .map((e) => {
        const isConnected = selectedKey ? e.source === selectedKey || e.target === selectedKey : false;
        const color =
          e.relation_type === "calls"
            ? "#39C98A"
            : e.relation_type === "imports"
            ? "#8B7CFF"
            : e.relation_type === "inherits"
            ? "#42C6D9"
            : "#27354B";
        return {
          id: e.id,
          source: e.source,
          target: e.target,
          label: isConnected ? e.relation_type : undefined,
          animated: isConnected,
          markerEnd: { type: MarkerType.ArrowClosed, color },
          style: {
            stroke: color,
            strokeWidth: isConnected ? 2.2 : 1.1,
            opacity: selectedKey ? (isConnected ? 1 : 0.12) : 0.65,
          },
          labelStyle: { fill: "#F4F6FC", fontSize: 10 },
          labelBgStyle: { fill: "#101827" },
        };
      });

    return { flowNodes: nodes, flowEdges: edges };
  }, [graph, search, selectedKey, selectedFileFilter]);

  if (!currentProjectId) {
    return (
      <EmptyState
        title="No Project Selected"
        description="Select or upload a project from Projects to map its software architecture."
        action={
          <button
            onClick={() => navigate("/projects")}
            className="px-4 py-2 rounded bg-[#8B7CFF] text-xs font-medium text-white"
          >
            Go to Projects
          </button>
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[#F4F6FC]">Architecture Mapper</h1>
          <p className="text-xs text-[#9BA9BF]">
            Interactive AST dependency graph across modules, classes, functions, and calls.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedFileFilter}
            onChange={(e) => setSelectedFileFilter(e.target.value)}
            className="bg-[#151F32] border border-[#27354B] rounded px-2.5 py-1.5 text-xs font-mono text-[#F4F6FC] max-w-[200px]"
          >
            <option value="ALL">All Files ({availableFiles.length})</option>
            {availableFiles.map((fp) => (
              <option key={fp} value={fp}>
                {fp}
              </option>
            ))}
          </select>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#9BA9BF] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter node or file..."
              className="bg-[#151F32] border border-[#27354B] rounded pl-8 pr-3 py-1.5 text-xs text-[#F4F6FC] focus:outline-none focus:border-[#8B7CFF]"
            />
          </div>
          {[
            { label: "Modules", val: showModules, set: setShowModules, color: "text-[#8B7CFF]" },
            { label: "Classes", val: showClasses, set: setShowClasses, color: "text-[#42C6D9]" },
            { label: "Functions", val: showFunctions, set: setShowFunctions, color: "text-[#39C98A]" },
            { label: "External", val: includeExternal, set: setIncludeExternal, color: "text-[#9BA9BF]" },
          ].map((f) => (
            <button
              key={f.label}
              onClick={() => f.set(!f.val)}
              className={`px-2.5 py-1.5 rounded border text-xs font-medium ${
                f.val
                  ? `bg-[#1B2940] border-[#8B7CFF]/40 ${f.color}`
                  : "bg-[#101827] border-[#27354B] text-[#9BA9BF]/60"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {loading && <LoadingState label="Building interactive architecture graph..." />}
      {error && <ErrorState message={error} onRetry={loadGraph} />}

      {!loading && !error && graph && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-8 bg-[#101827] border border-[#27354B] rounded-md h-[560px] relative overflow-hidden">
            {flowNodes.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[#9BA9BF]">
                No matching nodes for current filter.
              </div>
            ) : (
              <ReactFlow
                nodes={flowNodes}
                edges={flowEdges}
                nodeTypes={nodeTypes}
                onNodeClick={(_e, node) => handleSelectNode(node.id)}
                onPaneClick={() => {
                  setSelectedKey(null);
                  setDetails(null);
                }}
                fitView
              >
                <Background color="#1B2940" gap={20} />
                <Controls />
                <MiniMap
                  nodeColor={(n) =>
                    n.data?.entity_type === "module"
                      ? "#8B7CFF"
                      : n.data?.entity_type === "class"
                      ? "#42C6D9"
                      : "#39C98A"
                  }
                  style={{ backgroundColor: "#151F32", border: "1px solid #27354B" }}
                />
              </ReactFlow>
            )}

            {/* Legend */}
            <div className="absolute bottom-3 left-3 bg-[#151F32]/95 border border-[#27354B] rounded px-3 py-1.5 flex items-center gap-3 text-[11px] font-mono">
              <span className="flex items-center gap-1 text-[#8B7CFF]">
                <span className="w-2 h-2 rounded-full bg-[#8B7CFF]" /> Module
              </span>
              <span className="flex items-center gap-1 text-[#42C6D9]">
                <span className="w-2 h-2 rounded-full bg-[#42C6D9]" /> Class
              </span>
              <span className="flex items-center gap-1 text-[#39C98A]">
                <span className="w-2 h-2 rounded-full bg-[#39C98A]" /> Function
              </span>
              <span className="flex items-center gap-1 text-[#9BA9BF]">
                <span className="w-2 h-2 rounded-full bg-[#9BA9BF]" /> External
              </span>
            </div>
          </div>

          {/* Node Details Panel */}
          <div className="lg:col-span-4 bg-[#151F32] border border-[#27354B] rounded-md p-4 h-[560px] overflow-y-auto">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#9BA9BF] mb-3">
              Component Inspector
            </h2>

            {!selectedKey ? (
              <p className="text-xs text-[#9BA9BF] leading-relaxed">
                Click any module, class, or function node in the graph to highlight its connected
                dependencies and inspect parameters, callers, and source location.
              </p>
            ) : detailsLoading ? (
              <p className="text-xs text-[#9BA9BF]">Loading component details...</p>
            ) : details ? (
              <div className="space-y-4 text-xs">
                <div>
                  <div className="text-[11px] font-mono uppercase text-[#42C6D9]">
                    {details.entity_type}
                  </div>
                  <div className="text-sm font-mono font-semibold text-[#F4F6FC] mt-0.5 break-all">
                    {details.qualified_name || details.name}
                  </div>
                  <div className="text-[11px] font-mono text-[#9BA9BF] mt-1">
                    {details.file_path}
                    {details.line_number ? `:${details.line_number}` : ""}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  {details.file_path && (
                    <button
                      onClick={() => {
                        setJumpTarget({ filePath: details.file_path, line: details.line_number });
                        navigate("/workspace");
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#1B2940] hover:bg-[#233552] border border-[#27354B] text-xs text-[#F4F6FC]"
                    >
                      <Code2 className="w-3.5 h-3.5 text-[#8B7CFF]" />
                      View Source
                    </button>
                  )}
                  <button
                    onClick={() => navigate(`/ripple?key=${encodeURIComponent(details.key)}`)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#42C6D9]/15 hover:bg-[#42C6D9]/25 border border-[#42C6D9]/40 text-xs text-[#42C6D9]"
                  >
                    <GitBranch className="w-3.5 h-3.5" />
                    Change Ripple
                  </button>
                </div>

                {details.parameters && (
                  <div>
                    <div className="text-[11px] uppercase text-[#9BA9BF] mb-1">Parameters</div>
                    <div className="font-mono text-[11px] bg-[#101827] border border-[#27354B] rounded p-2">
                      ({details.parameters.join(", ") || "none"})
                    </div>
                  </div>
                )}

                {details.complexity !== undefined && (
                  <div className="flex items-center justify-between bg-[#101827] border border-[#27354B] rounded p-2.5">
                    <span className="text-[#9BA9BF]">Cyclomatic Complexity</span>
                    <span className="font-mono font-semibold text-[#F5B94C]">{details.complexity}</span>
                  </div>
                )}

                {details.calls && (
                  <div>
                    <div className="text-[11px] uppercase text-[#9BA9BF] mb-1">
                      Functions Called ({details.calls.length})
                    </div>
                    <div className="space-y-1">
                      {details.calls.length === 0 ? (
                        <span className="text-[#9BA9BF]">None detected</span>
                      ) : (
                        details.calls.map((c: string) => (
                          <div
                            key={c}
                            className="font-mono text-[11px] px-2 py-1 rounded bg-[#101827] border border-[#27354B] text-[#39C98A]"
                          >
                            {c}()
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {details.called_by && (
                  <div>
                    <div className="text-[11px] uppercase text-[#9BA9BF] mb-1">
                      Called By ({details.called_by.length})
                    </div>
                    <div className="space-y-1">
                      {details.called_by.length === 0 ? (
                        <span className="text-[#9BA9BF]">No internal callers detected</span>
                      ) : (
                        details.called_by.map((cb: any) => (
                          <button
                            key={cb.key}
                            onClick={() => handleSelectNode(cb.key)}
                            className="w-full text-left font-mono text-[11px] px-2 py-1 rounded bg-[#101827] hover:bg-[#1B2940] border border-[#27354B] flex items-center justify-between"
                          >
                            <span className="text-[#8B7CFF]">{cb.label}()</span>
                            <ExternalLink className="w-3 h-3 text-[#9BA9BF]" />
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {(details.module_dependencies || details.imports) && (
                  <div>
                    <div className="text-[11px] uppercase text-[#9BA9BF] mb-1">
                      Module Imports
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {(details.module_dependencies || details.imports).map((imp: string) => (
                        <span
                          key={imp}
                          className="font-mono text-[11px] px-2 py-0.5 rounded bg-[#101827] border border-[#27354B] text-[#9BA9BF]"
                        >
                          {imp}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-[#9BA9BF]">External dependency node: {selectedKey}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

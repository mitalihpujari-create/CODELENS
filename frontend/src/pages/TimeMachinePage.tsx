import React, { useEffect, useMemo, useState } from "react";
import { Background, Controls, MarkerType, ReactFlow, type Edge, type Node } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Camera, GitCompare } from "lucide-react";
import { api } from "../api/client";
import { EmptyState, ErrorState } from "../components/StatusStates";
import { useProject } from "../context/ProjectContext";
import type { ProjectSnapshot, SnapshotComparison } from "../types";

export function TimeMachinePage() {
  const { currentProjectId, notify } = useProject();
  const [snapshots, setSnapshots] = useState<ProjectSnapshot[]>([]);
  const [label, setLabel] = useState("");
  const [description, setDescription] = useState("");
  const [sourceState, setSourceState] = useState("working_copy");

  const [baseId, setBaseId] = useState<number | "">("");
  const [targetId, setTargetId] = useState<number | "">("");
  const [comparison, setComparison] = useState<SnapshotComparison | null>(null);
  const [creating, setCreating] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSnapshots = async () => {
    if (!currentProjectId) return;
    try {
      const list = await api.listSnapshots(currentProjectId);
      setSnapshots(list);
      if (list.length >= 2) {
        setBaseId(list[list.length - 1].id);
        setTargetId(list[0].id);
      } else if (list.length === 1) {
        setBaseId(list[0].id);
        setTargetId(list[0].id);
      }
    } catch (err: any) {
      setError(err.message);
    }
  };

  useEffect(() => {
    setComparison(null);
    loadSnapshots();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentProjectId]);

  const handleCreateSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentProjectId || !label.trim()) return;
    setCreating(true);
    setError(null);
    try {
      await api.createSnapshot(currentProjectId, label.trim(), description.trim(), sourceState);
      setLabel("");
      setDescription("");
      notify("success", "Architectural snapshot captured.");
      await loadSnapshots();
    } catch (err: any) {
      setError(err.message || "Failed to create snapshot");
    } finally {
      setCreating(false);
    }
  };

  const handleCompare = async () => {
    if (!currentProjectId || !baseId || !targetId) return;
    setComparing(true);
    setError(null);
    try {
      const res = await api.compareSnapshots(currentProjectId, Number(baseId), Number(targetId));
      setComparison(res);
    } catch (err: any) {
      setError(err.message || "Snapshot comparison failed");
    } finally {
      setComparing(false);
    }
  };

  const { flowNodes, flowEdges } = useMemo(() => {
    if (!comparison) return { flowNodes: [] as Node[], flowEdges: [] as Edge[] };
    const rawNodes = comparison.details.graph_nodes || [];
    const rawEdges = comparison.details.graph_edges || [];

    const nodes: Node[] = rawNodes.map((n, idx) => {
      const col = idx % 4;
      const row = Math.floor(idx / 4);
      const borderColor =
        n.type === "added" ? "#39C98A" : n.type === "removed" ? "#FF647C" : "#F5B94C";
      return {
        id: n.id,
        position: { x: 40 + col * 230, y: 40 + row * 100 },
        data: { label: `[${n.type.toUpperCase()}] ${n.label}` },
        style: {
          backgroundColor: "#151F32",
          color: "#F4F6FC",
          border: `1.5px solid ${borderColor}`,
          borderRadius: 6,
          fontSize: 11,
          fontFamily: "'JetBrains Mono', monospace",
          padding: "8px 10px",
          width: 200,
        },
      };
    });

    const edges: Edge[] = rawEdges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      label: e.relation_type,
      markerEnd: { type: MarkerType.ArrowClosed, color: "#42C6D9" },
      style: { stroke: "#42C6D9" },
      labelStyle: { fill: "#F4F6FC", fontSize: 10 },
      labelBgStyle: { fill: "#101827" },
    }));

    return { flowNodes: nodes, flowEdges: edges };
  }, [comparison]);

  if (!currentProjectId) {
    return (
      <EmptyState
        title="No Project Selected"
        description="Select a project to capture and compare architectural snapshots over time."
      />
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold text-[#F4F6FC]">Architecture Time Machine</h1>
        <p className="text-xs text-[#9BA9BF]">
          Capture snapshots of original or modified working-copy states and visualize added, removed, or changed files, symbols, and dependencies.
        </p>
      </div>

      {error && <ErrorState message={error} />}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Capture Snapshot */}
        <form
          onSubmit={handleCreateSnapshot}
          className="bg-[#151F32] border border-[#27354B] rounded-md p-4 space-y-3"
        >
          <div className="text-xs font-semibold uppercase tracking-wider text-[#9BA9BF]">
            Capture Architectural Snapshot
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-[#9BA9BF] mb-1">Snapshot Label</label>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g., v1 Baseline or v2 Post-Fix"
                className="w-full bg-[#101827] border border-[#27354B] rounded px-3 py-1.5 text-xs text-[#F4F6FC]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#9BA9BF] mb-1">Source State</label>
              <select
                value={sourceState}
                onChange={(e) => setSourceState(e.target.value)}
                className="w-full bg-[#101827] border border-[#27354B] rounded px-3 py-1.5 text-xs text-[#F4F6FC]"
              >
                <option value="working_copy">Current Working Copy</option>
                <option value="original">Original Uploaded Archive</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-[11px] text-[#9BA9BF] mb-1">Notes</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional description of changes"
              className="w-full bg-[#101827] border border-[#27354B] rounded px-3 py-1.5 text-xs text-[#F4F6FC]"
            />
          </div>
          <button
            type="submit"
            disabled={creating || !label.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#8B7CFF] hover:bg-[#7a69f5] text-xs font-medium text-white disabled:opacity-50"
          >
            <Camera className="w-3.5 h-3.5" />
            {creating ? "Capturing..." : "Create Snapshot"}
          </button>
        </form>

        {/* Compare Snapshots */}
        <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4 space-y-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-[#9BA9BF]">
            Compare Two Snapshots ({snapshots.length} saved)
          </div>
          {snapshots.length < 2 ? (
            <p className="text-xs text-[#9BA9BF]">
              Create at least two snapshots (for example: one of the Original Archive and one of the Working Copy after applying a fix or editing a file) to run a comparison.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-[#9BA9BF] mb-1">Base Snapshot</label>
                  <select
                    value={baseId}
                    onChange={(e) => setBaseId(Number(e.target.value))}
                    className="w-full bg-[#101827] border border-[#27354B] rounded px-2.5 py-1.5 text-xs text-[#F4F6FC]"
                  >
                    {snapshots.map((s) => (
                      <option key={s.id} value={s.id}>
                        #{s.id} {s.label} ({s.source_state})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#9BA9BF] mb-1">Target Snapshot</label>
                  <select
                    value={targetId}
                    onChange={(e) => setTargetId(Number(e.target.value))}
                    className="w-full bg-[#101827] border border-[#27354B] rounded px-2.5 py-1.5 text-xs text-[#F4F6FC]"
                  >
                    {snapshots.map((s) => (
                      <option key={s.id} value={s.id}>
                        #{s.id} {s.label} ({s.source_state})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <button
                onClick={handleCompare}
                disabled={comparing}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#42C6D9] hover:bg-[#36b2c4] text-xs font-semibold text-[#0B1020]"
              >
                <GitCompare className="w-3.5 h-3.5" />
                {comparing ? "Comparing..." : "Compare Architecture"}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Comparison Results */}
      {comparison && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="bg-[#151F32] border border-[#27354B] rounded-md p-3">
              <div className="text-[11px] text-[#9BA9BF]">Files Changed</div>
              <div className="text-lg font-mono font-semibold text-[#F5B94C]">
                +{comparison.summary.added_files_count} / -{comparison.summary.removed_files_count} / ~{comparison.summary.modified_files_count}
              </div>
            </div>
            <div className="bg-[#151F32] border border-[#27354B] rounded-md p-3">
              <div className="text-[11px] text-[#9BA9BF]">Classes Changed</div>
              <div className="text-lg font-mono font-semibold text-[#42C6D9]">
                +{comparison.summary.added_classes_count} / -{comparison.summary.removed_classes_count}
              </div>
            </div>
            <div className="bg-[#151F32] border border-[#27354B] rounded-md p-3">
              <div className="text-[11px] text-[#9BA9BF]">Functions Changed</div>
              <div className="text-lg font-mono font-semibold text-[#39C98A]">
                +{comparison.summary.added_functions_count} / -{comparison.summary.removed_functions_count}
              </div>
            </div>
            <div className="bg-[#151F32] border border-[#27354B] rounded-md p-3">
              <div className="text-[11px] text-[#9BA9BF]">Dependency Delta</div>
              <div className="text-lg font-mono font-semibold text-[#8B7CFF]">
                +{comparison.summary.added_dependencies_count} / -{comparison.summary.removed_dependencies_count}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 bg-[#101827] border border-[#27354B] rounded-md h-[420px]">
              {flowNodes.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-[#9BA9BF]">
                  No structural differences detected between these two snapshots.
                </div>
              ) : (
                <ReactFlow nodes={flowNodes} edges={flowEdges} fitView>
                  <Background color="#1B2940" gap={20} />
                  <Controls />
                </ReactFlow>
              )}
            </div>

            <div className="lg:col-span-5 bg-[#151F32] border border-[#27354B] rounded-md p-4 h-[420px] overflow-y-auto space-y-3 text-xs">
              <div className="font-semibold uppercase tracking-wider text-[#9BA9BF]">
                Detailed Delta ({comparison.summary.base_label} → {comparison.summary.target_label})
              </div>
              {comparison.details.added_files.map((f) => (
                <div key={`af-${f}`} className="font-mono text-[#39C98A] bg-[#101827] px-2.5 py-1 rounded border border-[#27354B]">
                  + file: {f}
                </div>
              ))}
              {comparison.details.removed_files.map((f) => (
                <div key={`rf-${f}`} className="font-mono text-[#FF647C] bg-[#101827] px-2.5 py-1 rounded border border-[#27354B]">
                  - file: {f}
                </div>
              ))}
              {comparison.details.modified_files.map((f) => (
                <div key={`mf-${f}`} className="font-mono text-[#F5B94C] bg-[#101827] px-2.5 py-1 rounded border border-[#27354B]">
                  ~ modified: {f}
                </div>
              ))}
              {comparison.details.added_functions.map((fn) => (
                <div key={`afn-${fn.qualified_name}`} className="font-mono text-[#39C98A] bg-[#101827] px-2.5 py-1 rounded border border-[#27354B]">
                  + fn: {fn.qualified_name}()
                </div>
              ))}
              {comparison.details.removed_functions.map((fn) => (
                <div key={`rfn-${fn.qualified_name}`} className="font-mono text-[#FF647C] bg-[#101827] px-2.5 py-1 rounded border border-[#27354B]">
                  - fn: {fn.qualified_name}()
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

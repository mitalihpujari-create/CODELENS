import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, CheckCircle2, Code2, ShieldCheck, Sparkles, X } from "lucide-react";
import { api } from "../api/client";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EmptyState, ErrorState, LoadingState } from "../components/StatusStates";
import { useProject } from "../context/ProjectContext";
import type { DiagnosticItem, SuggestedFix } from "../types";

export function SmartFixesPage() {
  const { currentProjectId, refreshProjects, notify, setJumpTarget } = useProject();
  const navigate = useNavigate();

  const [fixes, setFixes] = useState<SuggestedFix[]>([]);
  const [diagnostics, setDiagnostics] = useState<DiagnosticItem[]>([]);
  const [edits, setEdits] = useState<Record<number, string>>({});
  const [showDiff, setShowDiff] = useState<Record<number, boolean>>({});
  const [generatingAi, setGeneratingAi] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [applyConfirm, setApplyConfirm] = useState<SuggestedFix | null>(null);

  const loadData = async () => {
    if (!currentProjectId) return;
    setLoading(true);
    setError(null);
    try {
      const [fx, dg] = await Promise.all([
        api.listFixes(currentProjectId),
        api.getDiagnostics(currentProjectId),
      ]);
      setFixes(fx);
      setDiagnostics(dg);
      const map: Record<number, string> = {};
      fx.forEach((f) => {
        map[f.id] = f.suggested_code;
      });
      setEdits(map);
    } catch (err: any) {
      setError(err.message || "Failed to load diagnostics and fixes");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentProjectId]);

  const handleAccept = async (fix: SuggestedFix) => {
    if (!currentProjectId) return;
    try {
      await api.acceptFix(currentProjectId, fix.id, edits[fix.id]);
      notify("success", "Suggestion marked as accepted. Click Apply to update working copy.");
      loadData();
    } catch (err: any) {
      notify("error", err.message);
    }
  };

  const handleReject = async (fix: SuggestedFix) => {
    if (!currentProjectId) return;
    try {
      await api.rejectFix(currentProjectId, fix.id);
      notify("info", "Suggestion rejected.");
      loadData();
    } catch (err: any) {
      notify("error", err.message);
    }
  };

  const handleApplyConfirmed = async () => {
    if (!currentProjectId || !applyConfirm) return;
    const target = applyConfirm;
    setApplyConfirm(null);
    try {
      const updated = await api.applyFix(currentProjectId, target.id, edits[target.id]);
      await refreshProjects(currentProjectId);
      notify(
        updated.validation_status === "passed" ? "success" : "info",
        `Applied to working copy of ${target.file_path}. Validation: ${updated.validation_status}`
      );
      loadData();
    } catch (err: any) {
      notify("error", err.message || "Apply failed");
    }
  };

  const handleRevalidate = async (fix: SuggestedFix) => {
    if (!currentProjectId) return;
    try {
      const res = await api.validateFix(currentProjectId, fix.id);
      notify("info", res.validation_message || "Validation complete");
      loadData();
    } catch (err: any) {
      notify("error", err.message);
    }
  };

  const handleGenerateAiRecommendations = async () => {
    if (!currentProjectId) return;
    setGeneratingAi(true);
    try {
      const updated = await api.generateAiFixes(currentProjectId);
      setFixes(updated);
      const map: Record<number, string> = {};
      updated.forEach((f) => {
        map[f.id] = edits[f.id] ?? f.suggested_code;
      });
      setEdits(map);
      notify("info", "Generated AI-assisted fix recommendations for remaining diagnostics.");
    } catch (err: any) {
      notify("error", err.message || "Failed to generate recommendations");
    } finally {
      setGeneratingAi(false);
    }
  };

  if (!currentProjectId) {
    return (
      <EmptyState
        title="No Project Selected"
        description="Select a project to review detected diagnostics and apply safe working-copy fixes."
      />
    );
  }

  if (loading) return <LoadingState label="Loading diagnostics & fix suggestions..." />;
  if (error) return <ErrorState message={error} onRetry={loadData} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[#F4F6FC]">Smart Fix Suggestions</h1>
          <p className="text-xs text-[#9BA9BF]">
            Review side-by-side corrections and unified diffs. Approved fixes modify only the recoverable working copy and never overwrite your original uploaded archive.
          </p>
        </div>
        <button
          onClick={handleGenerateAiRecommendations}
          disabled={generatingAi}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#8B7CFF]/15 hover:bg-[#8B7CFF]/25 border border-[#8B7CFF]/40 text-xs font-medium text-[#8B7CFF] disabled:opacity-50"
        >
          <Sparkles className="w-3.5 h-3.5" />
          {generatingAi ? "Generating..." : "Generate AI Recommendations"}
        </button>
      </div>

      {fixes.length === 0 ? (
        <EmptyState
          title="No Auto-Fixable Suggestions Pending"
          description="Static analysis did not generate patchable suggestions for this project, or all issues are clean."
        />
      ) : (
        <div className="space-y-4">
          {fixes.map((fix) => (
            <div
              key={fix.id}
              className="bg-[#151F32] border border-[#27354B] rounded-md p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="px-2 py-0.5 rounded bg-[#8B7CFF]/15 border border-[#8B7CFF]/40 font-mono text-[#8B7CFF]">
                    {fix.category}
                  </span>
                  <span className="font-mono text-[#F4F6FC]">
                    {fix.file_path}:{fix.line_number}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[#101827] border border-[#27354B] text-[11px] font-mono text-[#42C6D9]">
                    confidence: {fix.confidence}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[#101827] border border-[#27354B] text-[11px] font-mono text-[#9BA9BF]">
                    source: {fix.source}
                  </span>
                </div>

                <span
                  className={`px-2 py-0.5 rounded text-[11px] font-mono ${
                    fix.status === "applied"
                      ? "bg-[#39C98A]/15 text-[#39C98A]"
                      : fix.status === "rejected"
                      ? "bg-[#FF647C]/15 text-[#FF647C]"
                      : fix.status === "accepted"
                      ? "bg-[#42C6D9]/15 text-[#42C6D9]"
                      : "bg-[#F5B94C]/15 text-[#F5B94C]"
                  }`}
                >
                  {fix.status}
                </span>
              </div>

              <p className="text-xs text-[#9BA9BF]">{fix.explanation}</p>

              {fix.source === "ai_recommendation" && (
                <div className="px-3 py-1.5 rounded bg-[#F5B94C]/10 border border-[#F5B94C]/30 text-[11px] text-[#F5B94C]">
                  Recommendation notice: This suggestion was generated as an AI/heuristic recommendation and must be reviewed and validated before applying.
                </div>
              )}

              {/* Side-by-side comparison */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-[#FF647C] mb-1">
                    Original Line
                  </div>
                  <pre className="p-2.5 rounded bg-[#0B1020] border border-[#FF647C]/30 text-xs font-mono text-[#F4F6FC] overflow-x-auto">
                    {fix.original_code}
                  </pre>
                </div>
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-[#39C98A] mb-1">
                    Suggested Correction (Editable)
                  </div>
                  <input
                    type="text"
                    value={edits[fix.id] ?? fix.suggested_code}
                    onChange={(e) => setEdits({ ...edits, [fix.id]: e.target.value })}
                    disabled={fix.status === "applied"}
                    className="w-full p-2.5 rounded bg-[#0B1020] border border-[#39C98A]/40 text-xs font-mono text-[#F4F6FC] focus:outline-none focus:border-[#39C98A] disabled:opacity-60"
                  />
                </div>
              </div>

              {showDiff[fix.id] && (
                <div className="rounded bg-[#0B1020] border border-[#27354B] p-2.5 font-mono text-xs space-y-0.5 overflow-x-auto">
                  <div className="text-[10px] uppercase text-[#9BA9BF] mb-1">
                    Unified Line Diff ({fix.file_path}:{fix.line_number})
                  </div>
                  <div className="text-[#FF647C] bg-[#FF647C]/10 px-2 py-0.5 rounded">
                    - {fix.original_code}
                  </div>
                  <div className="text-[#39C98A] bg-[#39C98A]/10 px-2 py-0.5 rounded">
                    + {edits[fix.id] ?? fix.suggested_code}
                  </div>
                </div>
              )}

              {fix.validation_message && (
                <div className="flex items-center gap-2 text-xs font-mono px-3 py-1.5 rounded bg-[#101827] border border-[#27354B]">
                  <ShieldCheck
                    className={`w-4 h-4 ${
                      fix.validation_status === "passed" ? "text-[#39C98A]" : "text-[#F5B94C]"
                    }`}
                  />
                  <span className="text-[#F4F6FC]">{fix.validation_message}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {fix.status !== "applied" && (
                  <>
                    <button
                      onClick={() => handleAccept(fix)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#1B2940] hover:bg-[#233552] border border-[#27354B] text-xs text-[#42C6D9]"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Accept
                    </button>
                    <button
                      onClick={() => handleReject(fix)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#1B2940] hover:bg-[#FF647C]/20 border border-[#27354B] text-xs text-[#FF647C]"
                    >
                      <X className="w-3.5 h-3.5" />
                      Reject
                    </button>
                    <button
                      onClick={() => setApplyConfirm(fix)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#39C98A] hover:bg-[#2fb379] text-xs font-medium text-[#0B1020]"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Apply to Working Copy & Validate
                    </button>
                  </>
                )}
                {fix.status === "applied" && (
                  <button
                    onClick={() => handleRevalidate(fix)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#1B2940] hover:bg-[#233552] border border-[#27354B] text-xs text-[#39C98A]"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Re-run Validation
                  </button>
                )}
                <button
                  onClick={() => setShowDiff((d) => ({ ...d, [fix.id]: !d[fix.id] }))}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#101827] hover:bg-[#1B2940] border border-[#27354B] text-xs text-[#42C6D9]"
                >
                  {showDiff[fix.id] ? "Hide Diff" : "View Difference"}
                </button>
                <button
                  onClick={() => {
                    setJumpTarget({ filePath: fix.file_path, line: fix.line_number });
                    navigate("/workspace");
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#101827] hover:bg-[#1B2940] border border-[#27354B] text-xs text-[#9BA9BF]"
                >
                  <Code2 className="w-3.5 h-3.5" />
                  Open File
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Full Static Diagnostics Table */}
      <div className="bg-[#151F32] border border-[#27354B] rounded-md p-4">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-[#9BA9BF] mb-3">
          All Static Diagnostics ({diagnostics.length})
        </h2>
        {diagnostics.length === 0 ? (
          <p className="text-xs text-[#9BA9BF]">No static diagnostics reported.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] uppercase text-[#9BA9BF] border-b border-[#27354B]">
                <tr>
                  <th className="py-2 pr-3">Severity</th>
                  <th className="py-2 pr-3">Category</th>
                  <th className="py-2 pr-3">Location</th>
                  <th className="py-2 pr-3">Message</th>
                  <th className="py-2">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#27354B]/60">
                {diagnostics.map((d) => (
                  <tr key={d.id} className="hover:bg-[#1B2940]/40">
                    <td className="py-2 pr-3 font-mono">
                      <span
                        className={
                          d.severity === "error"
                            ? "text-[#FF647C]"
                            : d.severity === "warning"
                            ? "text-[#F5B94C]"
                            : "text-[#42C6D9]"
                        }
                      >
                        {d.severity}
                      </span>
                    </td>
                    <td className="py-2 pr-3 font-mono text-[#9BA9BF]">{d.category}</td>
                    <td className="py-2 pr-3 font-mono text-[#F4F6FC]">
                      {d.file_path}:{d.line_number}
                    </td>
                    <td className="py-2 pr-3 text-[#F4F6FC]">{d.message}</td>
                    <td className="py-2 font-mono text-[#9BA9BF]">{d.source}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(applyConfirm)}
        title="Apply Fix to Working Copy"
        message={`This will patch line ${applyConfirm?.line_number} of '${applyConfirm?.file_path}' in the project's working copy and run syntax validation. Your original uploaded source remains preserved and recoverable.`}
        confirmLabel="Apply & Validate"
        onConfirm={handleApplyConfirmed}
        onCancel={() => setApplyConfirm(null)}
      />
    </div>
  );
}

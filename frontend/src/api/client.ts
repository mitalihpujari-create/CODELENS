import type {
  AnalysisRun,
  ArchitectureGraph,
  Benchmark,
  ChatMessage,
  ChatSession,
  ClassEntity,
  DependencyEntity,
  DiagnosticItem,
  ExecutionRun,
  FileContent,
  FileTreeNode,
  FunctionEntity,
  HealthReport,
  ModuleEntity,
  Project,
  ProjectFile,
  ProjectSnapshot,
  RippleAnalysis,
  SnapshotComparison,
  SuggestedFix,
  SystemStatus,
} from "../types";

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    ...options,
    headers: {
      ...(options?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(options?.headers || {}),
    },
  });

  if (!resp.ok) {
    let msg = `Request failed (${resp.status})`;
    try {
      const data = await resp.json();
      if (data?.detail) {
        msg = typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail);
      }
    } catch {
      // ignore non-JSON body
    }
    throw new Error(msg);
  }

  if (resp.status === 204) {
    return undefined as T;
  }
  return resp.json();
}

export const api = {
  // System & Settings
  getSystemStatus: () => request<SystemStatus>("/api/settings/status"),

  // Projects
  listProjects: () => request<Project[]>("/api/projects"),
  createProject: (name: string, description: string) =>
    request<Project>("/api/projects", {
      method: "POST",
      body: JSON.stringify({ name, description }),
    }),
  loadDemoProject: () => request<Project>("/api/projects/demo", { method: "POST" }),
  deleteProject: (projectId: number) =>
    request<void>(`/api/projects/${projectId}`, { method: "DELETE" }),
  uploadProjectZip: (projectId: number, file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return request<Project>(`/api/projects/${projectId}/upload?auto_analyze=true`, {
      method: "POST",
      body: fd,
    });
  },
  uploadProjectFolder: (projectId: number, fileList: FileList | File[]) => {
    const fd = new FormData();
    const files = Array.from(fileList);
    for (const file of files) {
      const relPath = (file as any).webkitRelativePath || file.name;
      fd.append("files", file);
      fd.append("relative_paths", relPath);
    }
    return request<Project>(`/api/projects/${projectId}/upload-folder?auto_analyze=true`, {
      method: "POST",
      body: fd,
    });
  },
  getProjectOverview: (projectId: number) => request<any>(`/api/projects/${projectId}/overview`),
  listProjectFiles: (projectId: number) =>
    request<{ files: ProjectFile[]; tree: FileTreeNode[] }>(`/api/projects/${projectId}/files`),
  searchProjectFiles: (projectId: number, q: string, includeContent = true) =>
    request<{ results: import("../types").FileSearchMatch[] }>(
      `/api/projects/${projectId}/files/search?q=${encodeURIComponent(q)}&include_content=${includeContent}`
    ),
  createFile: (projectId: number, path: string, content = "") =>
    request<FileContent>(`/api/projects/${projectId}/files`, {
      method: "POST",
      body: JSON.stringify({ path, content }),
    }),
  createFolder: (projectId: number, path: string) =>
    request<{ path: string; status: string }>(`/api/projects/${projectId}/folders`, {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  duplicateFile: (projectId: number, path: string, newPath?: string) =>
    request<FileContent>(`/api/projects/${projectId}/files/duplicate`, {
      method: "POST",
      body: JSON.stringify({ path, new_path: newPath ?? null }),
    }),
  renameEntry: (projectId: number, oldPath: string, newPath: string) =>
    request<{ old_path: string; new_path: string; updated_files: number }>(
      `/api/projects/${projectId}/entries/rename`,
      {
        method: "POST",
        body: JSON.stringify({ old_path: oldPath, new_path: newPath }),
      }
    ),
  deleteEntry: (projectId: number, path: string) =>
    request<{ deleted_path: string; removed_files: number }>(
      `/api/projects/${projectId}/entries?path=${encodeURIComponent(path)}`,
      { method: "DELETE" }
    ),
  syncProjectFiles: (projectId: number) =>
    request<{
      project: Project;
      files: ProjectFile[];
      tree: FileTreeNode[];
      warnings: string[];
    }>(`/api/projects/${projectId}/files/sync`, { method: "POST" }),
  getFileContent: (projectId: number, path: string) =>
    request<FileContent>(`/api/projects/${projectId}/files/content?path=${encodeURIComponent(path)}`),
  updateFileContent: (projectId: number, path: string, content: string) =>
    request<FileContent>(`/api/projects/${projectId}/files/content?path=${encodeURIComponent(path)}`, {
      method: "PUT",
      body: JSON.stringify({ content }),
    }),
  restoreFileContent: (projectId: number, path: string) =>
    request<FileContent>(`/api/projects/${projectId}/files/restore?path=${encodeURIComponent(path)}`, {
      method: "POST",
    }),

  // Analysis & Architecture
  runAnalysis: (projectId: number) =>
    request<AnalysisRun>(`/api/projects/${projectId}/analyze`, { method: "POST" }),
  getAnalysisEntities: (projectId: number) =>
    request<{
      analysis_run_id?: number;
      modules: ModuleEntity[];
      classes: ClassEntity[];
      functions: FunctionEntity[];
      dependencies: DependencyEntity[];
    }>(`/api/projects/${projectId}/analysis/entities`),
  getDiagnostics: (projectId: number) =>
    request<DiagnosticItem[]>(`/api/projects/${projectId}/diagnostics`),
  getArchitectureGraph: (projectId: number, includeExternal = false, types?: string) => {
    const params = new URLSearchParams({ include_external: String(includeExternal) });
    if (types) params.set("types", types);
    return request<ArchitectureGraph>(`/api/projects/${projectId}/architecture/graph?${params}`);
  },
  getComponentDetails: (projectId: number, key: string) =>
    request<Record<string, any>>(
      `/api/projects/${projectId}/architecture/component?key=${encodeURIComponent(key)}`
    ),

  // Bug Journey
  runDebugTrace: (
    projectId: number,
    payload: { file_path: string; entry_function?: string | null; args: string[]; stdin_data: string }
  ) =>
    request<ExecutionRun>(`/api/projects/${projectId}/debug/run`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  listDebugRuns: (projectId: number) => request<ExecutionRun[]>(`/api/projects/${projectId}/debug/runs`),
  getDebugRun: (projectId: number, runId: number) =>
    request<ExecutionRun>(`/api/projects/${projectId}/debug/runs/${runId}`),

  // Smart Fixes
  listFixes: (projectId: number) => request<SuggestedFix[]>(`/api/projects/${projectId}/fixes`),
  generateAiFixes: (projectId: number) =>
    request<SuggestedFix[]>(`/api/projects/${projectId}/fixes/generate-ai`, { method: "POST" }),
  acceptFix: (projectId: number, fixId: number, editedCode?: string) =>
    request<SuggestedFix>(`/api/projects/${projectId}/fixes/${fixId}/accept`, {
      method: "POST",
      body: JSON.stringify({ edited_code: editedCode ?? null }),
    }),
  rejectFix: (projectId: number, fixId: number) =>
    request<SuggestedFix>(`/api/projects/${projectId}/fixes/${fixId}/reject`, { method: "POST" }),
  applyFix: (projectId: number, fixId: number, editedCode?: string) =>
    request<SuggestedFix>(`/api/projects/${projectId}/fixes/${fixId}/apply`, {
      method: "POST",
      body: JSON.stringify({ edited_code: editedCode ?? null }),
    }),
  validateFix: (projectId: number, fixId: number) =>
    request<SuggestedFix>(`/api/projects/${projectId}/fixes/${fixId}/validate`, { method: "POST" }),

  // Change Ripple
  analyzeRipple: (projectId: number, componentKey: string, maxDepth = 4) =>
    request<RippleAnalysis>(`/api/projects/${projectId}/ripple`, {
      method: "POST",
      body: JSON.stringify({ component_key: componentKey, max_depth: maxDepth }),
    }),

  // Performance Intelligence
  runBenchmark: (
    projectId: number,
    payload: {
      label: string;
      file_a: string;
      func_a: string;
      file_b?: string | null;
      func_b?: string | null;
      input_payload: string;
      warmup_runs: number;
      repeat_runs: number;
    }
  ) =>
    request<Benchmark>(`/api/projects/${projectId}/benchmarks`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  listBenchmarks: (projectId: number) => request<Benchmark[]>(`/api/projects/${projectId}/benchmarks`),

  // Health Radar
  getHealthReport: (projectId: number) => request<HealthReport | null>(`/api/projects/${projectId}/health`),
  generateHealthReport: (projectId: number) =>
    request<HealthReport>(`/api/projects/${projectId}/health/generate`, { method: "POST" }),

  // AI Assistant
  askQuestion: (projectId: number, question: string, sessionId?: number | null) =>
    request<{ session_id: number; message: ChatMessage }>(`/api/projects/${projectId}/ai/ask`, {
      method: "POST",
      body: JSON.stringify({ question, session_id: sessionId ?? null }),
    }),
  listChatSessions: (projectId: number) =>
    request<ChatSession[]>(`/api/projects/${projectId}/ai/sessions`),

  // Architecture Time Machine
  createSnapshot: (projectId: number, label: string, description: string, sourceState: string) =>
    request<ProjectSnapshot>(`/api/projects/${projectId}/snapshots`, {
      method: "POST",
      body: JSON.stringify({ label, description, source_state: sourceState }),
    }),
  listSnapshots: (projectId: number) => request<ProjectSnapshot[]>(`/api/projects/${projectId}/snapshots`),
  compareSnapshots: (projectId: number, baseId: number, targetId: number) =>
    request<SnapshotComparison>(`/api/projects/${projectId}/snapshots/compare`, {
      method: "POST",
      body: JSON.stringify({ base_snapshot_id: baseId, target_snapshot_id: targetId }),
    }),
};

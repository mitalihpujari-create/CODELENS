export interface Project {
  id: number;
  name: string;
  description: string;
  working_copy_path: string;
  primary_language: string;
  file_count: number;
  total_bytes: number;
  latest_analysis_status: string;
  created_at: string;
  updated_at: string;
}

export interface ProjectFile {
  id: number;
  relative_path: string;
  filename: string;
  extension: string;
  language: string;
  size_bytes: number;
  line_count: number;
  is_test: boolean;
}

export interface FileTreeNode {
  name: string;
  path: string;
  type: "dir" | "file";
  language?: string;
  line_count?: number;
  size_bytes?: number;
  is_test?: boolean;
  children?: FileTreeNode[];
}

export interface FileContent {
  relative_path: string;
  language: string;
  content: string;
  working_copy_modified: boolean;
}

export interface AnalysisRun {
  id: number;
  project_id: number;
  status: string;
  analyzed_files: number;
  total_modules: number;
  total_classes: number;
  total_functions: number;
  total_dependencies: number;
  total_diagnostics: number;
  avg_complexity: number;
  max_complexity: number;
  error_message?: string | null;
  started_at: string;
  completed_at?: string | null;
}

export interface ModuleEntity {
  id: number;
  name: string;
  file_path: string;
  language: string;
  line_count: number;
  imports: string[];
  complexity_sum: number;
}

export interface ClassEntity {
  id: number;
  name: string;
  qualified_name: string;
  file_path: string;
  line_number: number;
  end_line: number;
  bases: string[];
  docstring?: string | null;
}

export interface FunctionEntity {
  id: number;
  name: string;
  qualified_name: string;
  file_path: string;
  line_number: number;
  end_line: number;
  parameters: string[];
  calls: string[];
  complexity: number;
  loc: number;
  is_method: boolean;
  docstring?: string | null;
}

export interface DependencyEntity {
  id: number;
  source_type: string;
  source_key: string;
  source_label: string;
  target_type: string;
  target_key: string;
  target_label: string;
  relation_type: string;
  file_path: string;
  line_number?: number | null;
  is_external: boolean;
}

export interface DiagnosticItem {
  id: number;
  file_path: string;
  line_number: number;
  column_number?: number | null;
  severity: "error" | "warning" | "info";
  category: string;
  message: string;
  original_code: string;
  source: string;
}

export interface GraphNodePayload {
  id: string;
  type: string;
  label: string;
  data: Record<string, any>;
}

export interface GraphEdgePayload {
  id: string;
  source: string;
  target: string;
  relation_type: string;
  is_external?: boolean;
}

export interface ArchitectureGraph {
  analysis_run_id: number;
  nodes: GraphNodePayload[];
  edges: GraphEdgePayload[];
}

export interface ExecutionEvent {
  id: number;
  step_index: number;
  event_type: "call" | "line" | "return" | "exception";
  file_path: string;
  function_name: string;
  line_number: number;
  depth: number;
  locals_preview: Record<string, string>;
  detail: string;
}

export interface ExecutionRun {
  id: number;
  project_id: number;
  file_path: string;
  entry_function?: string | null;
  language: string;
  execution_mode: string;
  args: string[];
  stdin_data: string;
  status: string;
  stdout: string;
  stderr: string;
  exception_type?: string | null;
  exception_message?: string | null;
  error_file?: string | null;
  error_line?: number | null;
  duration_ms: number;
  created_at: string;
  events: ExecutionEvent[];
}

export interface SuggestedFix {
  id: number;
  project_id: number;
  diagnostic_id?: number | null;
  file_path: string;
  line_number: number;
  category: string;
  original_code: string;
  suggested_code: string;
  explanation: string;
  confidence: string;
  source: string;
  status: "pending" | "accepted" | "rejected" | "applied";
  validation_status?: string | null;
  validation_message?: string | null;
  created_at: string;
  updated_at: string;
}

export interface RippleAnalysis {
  selected_component: Record<string, any>;
  direct_dependents: Array<Record<string, any>>;
  indirect_dependents: Array<Record<string, any>>;
  affected_files: string[];
  affected_functions: string[];
  recommended_tests: Array<{ file_path: string; reasons: string[] }>;
  graph_nodes: GraphNodePayload[];
  graph_edges: GraphEdgePayload[];
  disclaimer: string;
}

export interface BenchmarkSingleResult {
  ok: boolean;
  error?: string;
  run_times_ms?: number[];
  median_ms?: number;
  mean_ms?: number;
  min_ms?: number;
  max_ms?: number;
  stdev_ms?: number;
  peak_memory_kb?: number;
  result_preview?: string;
  execution_mode?: string;
  complexity_observation?: string;
}

export interface Benchmark {
  id: number;
  project_id: number;
  label: string;
  file_a: string;
  func_a: string;
  file_b?: string | null;
  func_b?: string | null;
  input_payload: string;
  warmup_runs: number;
  repeat_runs: number;
  environment_info: Record<string, any>;
  result_a: BenchmarkSingleResult;
  result_b?: BenchmarkSingleResult | null;
  observations: string[];
  status: string;
  error_message?: string | null;
  created_at: string;
}

export interface HealthReport {
  id: number;
  project_id: number;
  analysis_run_id: number;
  overall_score: number;
  dimension_scores: Record<string, any>;
  circular_dependencies: Array<{ cycle: string[]; length: number }>;
  warnings: Array<{ severity: string; category: string; title: string; detail: string; explanation: string }>;
  file_metrics: Array<Record<string, any>>;
  function_metrics: Array<Record<string, any>>;
  scoring_rules: Record<string, { formula: string; description: string }>;
  created_at: string;
}

export interface ChatMessage {
  id: number;
  session_id: number;
  role: "user" | "assistant";
  content: string;
  citations: Array<{ file_path: string; line_number: number; label: string; snippet?: string }>;
  provider: string;
  limited_context: boolean;
  created_at: string;
}

export interface ChatSession {
  id: number;
  project_id: number;
  title: string;
  created_at: string;
  messages: ChatMessage[];
}

export interface ProjectSnapshot {
  id: number;
  project_id: number;
  label: string;
  description: string;
  source_state: string;
  manifest: Record<string, any>;
  created_at: string;
}

export interface SnapshotComparison {
  id: number;
  project_id: number;
  base_snapshot_id: number;
  target_snapshot_id: number;
  summary: Record<string, any>;
  details: {
    added_files: string[];
    removed_files: string[];
    modified_files: string[];
    added_classes: Array<Record<string, any>>;
    removed_classes: Array<Record<string, any>>;
    added_functions: Array<Record<string, any>>;
    removed_functions: Array<Record<string, any>>;
    added_dependencies: Array<{ source: string; target: string; relation: string }>;
    removed_dependencies: Array<{ source: string; target: string; relation: string }>;
    graph_nodes: GraphNodePayload[];
    graph_edges: GraphEdgePayload[];
  };
  created_at: string;
}

export interface FileSearchMatch {
  relative_path: string;
  filename: string;
  language: string;
  name_match: boolean;
  matches: Array<{ line_number: number; preview: string }>;
}

export interface ShellProfile {
  id: string;
  name: string;
  path?: string;
  default: boolean;
}

export interface PtySessionInfo {
  id: string;
  title: string;
  shellId: string;
  shellName: string;
  cwd: string;
  projectId: number | null;
  pid: number;
  status: "running" | "exited";
  exitCode: number | null;
  cols: number;
  rows: number;
  createdAt: string;
  clientCount: number;
}

export interface SystemStatus {
  app_name: string;
  version: string;
  database_backend: string;
  sandbox: {
    active_mode: string;
    configured_mode: string;
    note: string;
    execution_timeout_seconds: number;
    benchmark_timeout_seconds: number;
    memory_limit_mb: number;
  };
  ai: {
    configured: boolean;
    active_provider: string;
    model: string;
    message: string;
  };
  upload_limits: {
    max_upload_size_mb: number;
    max_project_files: number;
    supported_languages: string[];
  };
}

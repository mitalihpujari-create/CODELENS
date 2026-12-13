from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class ORMBase(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# --- Projects ---
class ProjectCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)


class ProjectOut(ORMBase):
    id: int
    name: str
    description: str
    working_copy_path: str
    primary_language: str
    file_count: int
    total_bytes: int
    latest_analysis_status: str
    created_at: datetime
    updated_at: datetime


class ProjectFileOut(ORMBase):
    id: int
    relative_path: str
    filename: str
    extension: str
    language: str
    size_bytes: int
    line_count: int
    is_test: bool


class FileContentOut(BaseModel):
    relative_path: str
    language: str
    content: str
    working_copy_modified: bool = False


class FileUpdateRequest(BaseModel):
    content: str


class FileCreateRequest(BaseModel):
    path: str = Field(..., min_length=1, max_length=512)
    content: str = ""


class FolderCreateRequest(BaseModel):
    path: str = Field(..., min_length=1, max_length=512)


class RenameEntryRequest(BaseModel):
    old_path: str = Field(..., min_length=1, max_length=512)
    new_path: str = Field(..., min_length=1, max_length=512)


class DuplicateFileRequest(BaseModel):
    path: str = Field(..., min_length=1, max_length=512)
    new_path: str | None = Field(default=None, max_length=512)


# --- Analysis ---
class AnalysisRunOut(ORMBase):
    id: int
    project_id: int
    status: str
    analyzed_files: int
    total_modules: int
    total_classes: int
    total_functions: int
    total_dependencies: int
    total_diagnostics: int
    avg_complexity: float
    max_complexity: int
    error_message: str | None = None
    started_at: datetime
    completed_at: datetime | None = None


class ModuleOut(ORMBase):
    id: int
    name: str
    file_path: str
    language: str
    line_count: int
    imports: list[str]
    complexity_sum: int


class CodeClassOut(ORMBase):
    id: int
    name: str
    qualified_name: str
    file_path: str
    line_number: int
    end_line: int
    bases: list[str]
    docstring: str | None = None


class CodeFunctionOut(ORMBase):
    id: int
    name: str
    qualified_name: str
    file_path: str
    line_number: int
    end_line: int
    parameters: list[str]
    calls: list[str]
    complexity: int
    loc: int
    is_method: bool
    docstring: str | None = None


class DependencyOut(ORMBase):
    id: int
    source_type: str
    source_key: str
    source_label: str
    target_type: str
    target_key: str
    target_label: str
    relation_type: str
    file_path: str
    line_number: int | None = None
    is_external: bool


class DiagnosticOut(ORMBase):
    id: int
    file_path: str
    line_number: int
    column_number: int | None = None
    severity: str
    category: str
    message: str
    original_code: str
    source: str


# --- Architecture Graph ---
class GraphNode(BaseModel):
    id: str
    type: str  # module|class|function|external
    label: str
    data: dict[str, Any]


class GraphEdge(BaseModel):
    id: str
    source: str
    target: str
    relation_type: str
    is_external: bool = False


class ArchitectureGraphOut(BaseModel):
    analysis_run_id: int
    nodes: list[GraphNode]
    edges: list[GraphEdge]


# --- Bug Journey ---
class ExecutionRunRequest(BaseModel):
    file_path: str
    entry_function: str | None = None
    args: list[str] = Field(default_factory=list)
    stdin_data: str = ""


class ExecutionEventOut(ORMBase):
    id: int
    step_index: int
    event_type: str
    file_path: str
    function_name: str
    line_number: int
    depth: int
    locals_preview: dict[str, Any]
    detail: str


class ExecutionRunOut(ORMBase):
    id: int
    project_id: int
    file_path: str
    entry_function: str | None = None
    language: str
    execution_mode: str
    args: list[str]
    stdin_data: str
    status: str
    stdout: str
    stderr: str
    exception_type: str | None = None
    exception_message: str | None = None
    error_file: str | None = None
    error_line: int | None = None
    duration_ms: float
    created_at: datetime
    events: list[ExecutionEventOut] = Field(default_factory=list)


# --- Smart Fixes ---
class SuggestedFixOut(ORMBase):
    id: int
    project_id: int
    diagnostic_id: int | None = None
    file_path: str
    line_number: int
    category: str
    original_code: str
    suggested_code: str
    explanation: str
    confidence: str
    source: str
    status: str
    validation_status: str | None = None
    validation_message: str | None = None
    created_at: datetime
    updated_at: datetime


class FixReviewRequest(BaseModel):
    edited_code: str | None = None


# --- Change Ripple ---
class RippleAnalyzeRequest(BaseModel):
    component_key: str
    max_depth: int = Field(default=4, ge=1, le=10)


class RippleAnalysisOut(BaseModel):
    selected_component: dict[str, Any]
    direct_dependents: list[dict[str, Any]]
    indirect_dependents: list[dict[str, Any]]
    affected_files: list[str]
    affected_functions: list[str]
    recommended_tests: list[dict[str, Any]]
    graph_nodes: list[GraphNode]
    graph_edges: list[GraphEdge]
    disclaimer: str


# --- Performance Intelligence ---
class BenchmarkRequest(BaseModel):
    label: str = Field(default="Implementation Benchmark", max_length=200)
    file_a: str
    func_a: str
    file_b: str | None = None
    func_b: str | None = None
    input_payload: str = "1000"
    warmup_runs: int = Field(default=2, ge=0, le=10)
    repeat_runs: int = Field(default=10, ge=3, le=50)


class BenchmarkOut(ORMBase):
    id: int
    project_id: int
    label: str
    file_a: str
    func_a: str
    file_b: str | None = None
    func_b: str | None = None
    input_payload: str
    warmup_runs: int
    repeat_runs: int
    environment_info: dict[str, Any]
    result_a: dict[str, Any]
    result_b: dict[str, Any] | None = None
    observations: list[str]
    status: str
    error_message: str | None = None
    created_at: datetime


# --- Health Radar ---
class HealthReportOut(ORMBase):
    id: int
    project_id: int
    analysis_run_id: int
    overall_score: float
    dimension_scores: dict[str, Any]
    circular_dependencies: list[Any]
    warnings: list[Any]
    file_metrics: list[Any]
    function_metrics: list[Any]
    scoring_rules: dict[str, Any]
    created_at: datetime


# --- AI Code Assistant ---
class AskQuestionRequest(BaseModel):
    question: str = Field(..., min_length=1, max_length=4000)
    session_id: int | None = None


class ChatMessageOut(ORMBase):
    id: int
    session_id: int
    role: str
    content: str
    citations: list[dict[str, Any]]
    provider: str
    limited_context: bool
    created_at: datetime


class ChatSessionOut(ORMBase):
    id: int
    project_id: int
    title: str
    created_at: datetime
    messages: list[ChatMessageOut] = Field(default_factory=list)


# --- Architecture Time Machine ---
class SnapshotCreateRequest(BaseModel):
    label: str = Field(..., min_length=1, max_length=200)
    description: str = Field(default="", max_length=1000)
    source_state: str = Field(default="working_copy")  # working_copy|original


class SnapshotOut(ORMBase):
    id: int
    project_id: int
    label: str
    description: str
    source_state: str
    manifest: dict[str, Any]
    created_at: datetime


class SnapshotCompareRequest(BaseModel):
    base_snapshot_id: int
    target_snapshot_id: int


class SnapshotComparisonOut(ORMBase):
    id: int
    project_id: int
    base_snapshot_id: int
    target_snapshot_id: int
    summary: dict[str, Any]
    details: dict[str, Any]
    created_at: datetime

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.schemas import (
    AskQuestionRequest,
    BenchmarkOut,
    BenchmarkRequest,
    ChatSessionOut,
    HealthReportOut,
    RippleAnalysisOut,
    RippleAnalyzeRequest,
    SnapshotCompareRequest,
    SnapshotComparisonOut,
    SnapshotCreateRequest,
    SnapshotOut,
)
from app.services import (
    ai_service,
    benchmark_service,
    health_service,
    ripple_service,
    timemachine_service,
)

router = APIRouter(tags=["Intelligence Modules"])


@router.post("/api/projects/{project_id}/ripple", response_model=RippleAnalysisOut)
def analyze_ripple(project_id: int, payload: RippleAnalyzeRequest, db: Session = Depends(get_db)):
    return ripple_service.analyze_change_ripple(db, project_id, payload.component_key, payload.max_depth)


@router.post("/api/projects/{project_id}/benchmarks", response_model=BenchmarkOut)
def run_benchmark(project_id: int, payload: BenchmarkRequest, db: Session = Depends(get_db)):
    return benchmark_service.run_benchmark(
        db,
        project_id=project_id,
        label=payload.label,
        file_a=payload.file_a,
        func_a=payload.func_a,
        file_b=payload.file_b,
        func_b=payload.func_b,
        input_payload=payload.input_payload,
        warmup_runs=payload.warmup_runs,
        repeat_runs=payload.repeat_runs,
    )


@router.get("/api/projects/{project_id}/benchmarks", response_model=list[BenchmarkOut])
def list_benchmarks(project_id: int, db: Session = Depends(get_db)):
    return benchmark_service.list_benchmarks(db, project_id)


@router.post("/api/projects/{project_id}/health/generate", response_model=HealthReportOut)
def generate_health(project_id: int, db: Session = Depends(get_db)):
    return health_service.generate_health_report(db, project_id)


@router.get("/api/projects/{project_id}/health", response_model=HealthReportOut | None)
def get_health(project_id: int, db: Session = Depends(get_db)):
    report = health_service.get_latest_health_report(db, project_id)
    if not report:
        # Auto-generate on first visit if an analysis run exists
        try:
            return health_service.generate_health_report(db, project_id)
        except Exception:
            return None
    return report


@router.post("/api/projects/{project_id}/ai/ask")
def ask_ai(project_id: int, payload: AskQuestionRequest, db: Session = Depends(get_db)):
    session, message = ai_service.ask_project_question(
        db, project_id=project_id, question=payload.question, session_id=payload.session_id
    )
    return {
        "session_id": session.id,
        "message": message,
    }


@router.get("/api/projects/{project_id}/ai/sessions", response_model=list[ChatSessionOut])
def list_ai_sessions(project_id: int, db: Session = Depends(get_db)):
    return ai_service.list_chat_sessions(db, project_id)


@router.post("/api/projects/{project_id}/snapshots", response_model=SnapshotOut)
def create_snapshot(project_id: int, payload: SnapshotCreateRequest, db: Session = Depends(get_db)):
    return timemachine_service.create_snapshot(
        db,
        project_id=project_id,
        label=payload.label,
        description=payload.description,
        source_state=payload.source_state,
    )


@router.get("/api/projects/{project_id}/snapshots", response_model=list[SnapshotOut])
def list_snapshots(project_id: int, db: Session = Depends(get_db)):
    return timemachine_service.list_snapshots(db, project_id)


@router.post("/api/projects/{project_id}/snapshots/compare", response_model=SnapshotComparisonOut)
def compare_snapshots(project_id: int, payload: SnapshotCompareRequest, db: Session = Depends(get_db)):
    return timemachine_service.compare_snapshots(
        db, project_id, payload.base_snapshot_id, payload.target_snapshot_id
    )


@router.get("/api/settings/status")
def get_system_status():
    settings = get_settings()
    sandbox_mode, sandbox_note = settings.resolve_sandbox_mode()
    ai_status = settings.resolve_ai_status()
    db_backend = "sqlite" if settings.database_url.startswith("sqlite") else "postgresql"
    return {
        "app_name": settings.app_name,
        "version": settings.app_version,
        "database_backend": db_backend,
        "sandbox": {
            "active_mode": sandbox_mode,
            "configured_mode": settings.sandbox_mode,
            "note": sandbox_note,
            "execution_timeout_seconds": settings.execution_timeout_seconds,
            "benchmark_timeout_seconds": settings.benchmark_timeout_seconds,
            "memory_limit_mb": settings.execution_memory_limit_mb,
        },
        "ai": ai_status,
        "upload_limits": {
            "max_upload_size_mb": settings.max_upload_size_mb,
            "max_project_files": settings.max_project_files,
            "supported_languages": ["python", "java"],
        },
    }

from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.models import (
    AnalysisRun,
    Benchmark,
    Diagnostic,
    ExecutionRun,
    ProjectSnapshot,
    SuggestedFix,
)
from app.schemas import (
    DuplicateFileRequest,
    FileContentOut,
    FileCreateRequest,
    FileUpdateRequest,
    FolderCreateRequest,
    ProjectCreate,
    ProjectFileOut,
    ProjectOut,
    RenameEntryRequest,
)
from app.services import analysis_service, project_service

router = APIRouter(prefix="/api/projects", tags=["Projects"])


@router.post("", response_model=ProjectOut, status_code=status.HTTP_201_CREATED)
def create_project(payload: ProjectCreate, db: Session = Depends(get_db)):
    return project_service.create_project(db, payload.name, payload.description)


@router.post("/demo", response_model=ProjectOut, status_code=status.HTTP_201_CREATED)
def load_demo_project(db: Session = Depends(get_db)):
    settings = get_settings()
    project = project_service.create_project(
        db,
        name="CODELENS Demo Repository",
        description="Official interconnected Python & Java sample repository for Architecture Mapper, Bug Journey, Smart Fixes, Change Ripple, Performance, Health Radar, AI Assistant, and Time Machine.",
    )
    project = project_service.ingest_directory(db, project.id, settings.demo_repo_dir)
    analysis_service.run_project_analysis(db, project.id)
    db.refresh(project)
    return project


@router.get("", response_model=list[ProjectOut])
def list_projects(db: Session = Depends(get_db)):
    return project_service.list_projects(db)


@router.get("/{project_id}", response_model=ProjectOut)
def get_project(project_id: int, db: Session = Depends(get_db)):
    return project_service.get_project_or_404(db, project_id)


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(project_id: int, db: Session = Depends(get_db)):
    project_service.delete_project(db, project_id)


@router.post("/{project_id}/upload", response_model=ProjectOut)
async def upload_zip(
    project_id: int,
    file: UploadFile = File(...),
    auto_analyze: bool = Query(default=True),
    db: Session = Depends(get_db),
):
    data = await file.read()
    project = project_service.ingest_zip_bytes(db, project_id, data)
    if auto_analyze:
        analysis_service.run_project_analysis(db, project.id)
        db.refresh(project)
    return project


@router.post("/{project_id}/upload-folder", response_model=ProjectOut)
async def upload_folder(
    project_id: int,
    files: list[UploadFile] = File(...),
    relative_paths: list[str] = Form(...),
    auto_analyze: bool = Query(default=True),
    db: Session = Depends(get_db),
):
    entries: list[tuple[str, bytes]] = []
    for idx, uf in enumerate(files):
        rel = relative_paths[idx] if idx < len(relative_paths) else (uf.filename or f"file_{idx}")
        data = await uf.read()
        entries.append((rel, data))
    project = project_service.ingest_folder_uploads(db, project_id, entries)
    if auto_analyze:
        analysis_service.run_project_analysis(db, project.id)
        db.refresh(project)
    return project


@router.get("/{project_id}/files")
def list_files(project_id: int, db: Session = Depends(get_db)):
    project = project_service.get_project_or_404(db, project_id)
    files = project_service.list_project_files(db, project_id)
    return {
        "files": [ProjectFileOut.model_validate(f) for f in files],
        "tree": project_service.build_file_tree(files, Path(project.working_copy_path)),
    }


@router.get("/{project_id}/files/search")
def search_files(
    project_id: int,
    q: str = Query(..., min_length=1),
    include_content: bool = Query(default=True),
    db: Session = Depends(get_db),
):
    return {"results": project_service.search_working_files(db, project_id, q, include_content=include_content)}


@router.post("/{project_id}/files", response_model=FileContentOut, status_code=status.HTTP_201_CREATED)
def create_file(
    project_id: int,
    payload: FileCreateRequest,
    db: Session = Depends(get_db),
):
    return project_service.create_working_file(db, project_id, payload.path, payload.content)


@router.post("/{project_id}/folders", status_code=status.HTTP_201_CREATED)
def create_folder(
    project_id: int,
    payload: FolderCreateRequest,
    db: Session = Depends(get_db),
):
    return project_service.create_working_folder(db, project_id, payload.path)


@router.post("/{project_id}/files/duplicate", response_model=FileContentOut, status_code=status.HTTP_201_CREATED)
def duplicate_file(
    project_id: int,
    payload: DuplicateFileRequest,
    db: Session = Depends(get_db),
):
    return project_service.duplicate_working_file(db, project_id, payload.path, payload.new_path)


@router.post("/{project_id}/entries/rename")
def rename_entry(
    project_id: int,
    payload: RenameEntryRequest,
    db: Session = Depends(get_db),
):
    return project_service.rename_working_entry(db, project_id, payload.old_path, payload.new_path)


@router.delete("/{project_id}/entries")
def delete_entry(
    project_id: int,
    path: str = Query(..., min_length=1),
    db: Session = Depends(get_db),
):
    return project_service.delete_working_entry(db, project_id, path)


@router.post("/{project_id}/files/sync")
def sync_files(project_id: int, db: Session = Depends(get_db)):
    res = project_service.sync_working_copy_index(db, project_id)
    return {
        "project": ProjectOut.model_validate(res["project"]),
        "files": [ProjectFileOut.model_validate(f) for f in res["files"]],
        "tree": res["tree"],
        "warnings": res["warnings"],
    }


@router.get("/{project_id}/files/content", response_model=FileContentOut)
def get_file_content(
    project_id: int,
    path: str = Query(..., min_length=1),
    db: Session = Depends(get_db),
):
    return project_service.read_project_file(db, project_id, path)


@router.put("/{project_id}/files/content", response_model=FileContentOut)
def update_file_content(
    project_id: int,
    payload: FileUpdateRequest,
    path: str = Query(..., min_length=1),
    db: Session = Depends(get_db),
):
    return project_service.update_working_file(db, project_id, path, payload.content)


@router.post("/{project_id}/files/restore", response_model=FileContentOut)
def restore_file_content(
    project_id: int,
    path: str = Query(..., min_length=1),
    db: Session = Depends(get_db),
):
    return project_service.restore_working_file(db, project_id, path)


@router.get("/{project_id}/overview")
def get_project_overview(project_id: int, db: Session = Depends(get_db)):
    project = project_service.get_project_or_404(db, project_id)
    latest_run = analysis_service.get_latest_analysis(db, project_id)
    recent_runs = list(
        db.scalars(
            select(AnalysisRun)
            .where(AnalysisRun.project_id == project_id)
            .order_by(AnalysisRun.id.desc())
            .limit(5)
        ).all()
    )
    recent_execs = list(
        db.scalars(
            select(ExecutionRun)
            .where(ExecutionRun.project_id == project_id)
            .order_by(ExecutionRun.id.desc())
            .limit(5)
        ).all()
    )
    recent_bms = list(
        db.scalars(
            select(Benchmark)
            .where(Benchmark.project_id == project_id)
            .order_by(Benchmark.id.desc())
            .limit(5)
        ).all()
    )
    recent_snaps = list(
        db.scalars(
            select(ProjectSnapshot)
            .where(ProjectSnapshot.project_id == project_id)
            .order_by(ProjectSnapshot.id.desc())
            .limit(5)
        ).all()
    )
    pending_fixes = db.query(SuggestedFix).filter(
        SuggestedFix.project_id == project_id, SuggestedFix.status == "pending"
    ).count()
    diags = (
        list(db.scalars(select(Diagnostic).where(Diagnostic.analysis_run_id == latest_run.id)).all())
        if latest_run
        else []
    )

    activities: list[dict] = []
    for r in recent_runs:
        activities.append(
            {
                "type": "analysis",
                "title": f"Static Analysis #{r.id} ({r.status})",
                "detail": f"{r.analyzed_files} files, {r.total_functions} functions, {r.total_diagnostics} diagnostics",
                "timestamp": r.started_at,
            }
        )
    for ex in recent_execs:
        activities.append(
            {
                "type": "debug",
                "title": f"Bug Journey: {ex.file_path}",
                "detail": f"{ex.status} ({ex.execution_mode}, {ex.duration_ms} ms)",
                "timestamp": ex.created_at,
            }
        )
    for bm in recent_bms:
        activities.append(
            {
                "type": "benchmark",
                "title": f"Benchmark: {bm.label}",
                "detail": f"{bm.func_a}" + (f" vs {bm.func_b}" if bm.func_b else ""),
                "timestamp": bm.created_at,
            }
        )
    for sn in recent_snaps:
        activities.append(
            {
                "type": "snapshot",
                "title": f"Snapshot: {sn.label}",
                "detail": f"Source: {sn.source_state}",
                "timestamp": sn.created_at,
            }
        )
    activities.sort(key=lambda x: x["timestamp"], reverse=True)

    return {
        "project": ProjectOut.model_validate(project),
        "latest_analysis": latest_run,
        "pending_fixes_count": pending_fixes,
        "diagnostics_by_severity": {
            "error": sum(1 for d in diags if d.severity == "error"),
            "warning": sum(1 for d in diags if d.severity == "warning"),
            "info": sum(1 for d in diags if d.severity == "info"),
        },
        "recent_analyses": recent_runs,
        "recent_activity": activities[:10],
    }

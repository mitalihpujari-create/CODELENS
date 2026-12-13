from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import AnalysisRun, CodeClass, CodeFunction, Dependency, Diagnostic, Module
from app.schemas import (
    AnalysisRunOut,
    ArchitectureGraphOut,
    CodeClassOut,
    CodeFunctionOut,
    DependencyOut,
    DiagnosticOut,
    ModuleOut,
)
from app.services import analysis_service, architecture_service, project_service

router = APIRouter(prefix="/api/projects/{project_id}", tags=["Analysis & Architecture"])


@router.post("/analyze", response_model=AnalysisRunOut)
def start_analysis(project_id: int, db: Session = Depends(get_db)):
    return analysis_service.run_project_analysis(db, project_id)


@router.get("/analysis/status", response_model=AnalysisRunOut)
def get_analysis_status(project_id: int, db: Session = Depends(get_db)):
    project_service.get_project_or_404(db, project_id)
    run = analysis_service.get_latest_analysis(db, project_id)
    if not run:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No analysis run found")
    return run


@router.get("/analysis/summary")
def get_analysis_summary(project_id: int, db: Session = Depends(get_db)):
    project_service.get_project_or_404(db, project_id)
    runs = list(
        db.scalars(
            select(AnalysisRun)
            .where(AnalysisRun.project_id == project_id)
            .order_by(AnalysisRun.id.desc())
            .limit(10)
        ).all()
    )
    if not runs:
        return {"latest": None, "history": []}
    return {"latest": AnalysisRunOut.model_validate(runs[0]), "history": [AnalysisRunOut.model_validate(r) for r in runs]}


@router.get("/analysis/entities")
def get_analysis_entities(project_id: int, db: Session = Depends(get_db)):
    project_service.get_project_or_404(db, project_id)
    run = analysis_service.get_latest_analysis(db, project_id)
    if not run:
        return {"modules": [], "classes": [], "functions": [], "dependencies": []}

    modules = list(db.scalars(select(Module).where(Module.analysis_run_id == run.id)).all())
    classes = list(db.scalars(select(CodeClass).where(CodeClass.analysis_run_id == run.id)).all())
    functions = list(db.scalars(select(CodeFunction).where(CodeFunction.analysis_run_id == run.id)).all())
    deps = list(db.scalars(select(Dependency).where(Dependency.analysis_run_id == run.id)).all())
    return {
        "analysis_run_id": run.id,
        "modules": [ModuleOut.model_validate(m) for m in modules],
        "classes": [CodeClassOut.model_validate(c) for c in classes],
        "functions": [CodeFunctionOut.model_validate(f) for f in functions],
        "dependencies": [DependencyOut.model_validate(d) for d in deps],
    }


@router.get("/diagnostics", response_model=list[DiagnosticOut])
def get_diagnostics(project_id: int, db: Session = Depends(get_db)):
    project_service.get_project_or_404(db, project_id)
    run = analysis_service.get_latest_analysis(db, project_id)
    if not run:
        return []
    return list(
        db.scalars(
            select(Diagnostic)
            .where(Diagnostic.analysis_run_id == run.id)
            .order_by(Diagnostic.file_path.asc(), Diagnostic.line_number.asc())
        ).all()
    )


@router.get("/architecture/graph", response_model=ArchitectureGraphOut)
def get_architecture_graph(
    project_id: int,
    include_external: bool = Query(default=False),
    types: str | None = Query(default=None, description="Comma-separated: module,class,function,external"),
    db: Session = Depends(get_db),
):
    type_set = {t.strip() for t in types.split(",") if t.strip()} if types else None
    return architecture_service.get_architecture_graph(
        db, project_id, include_external=include_external, node_types=type_set
    )


@router.get("/architecture/component")
def get_component_details(
    project_id: int,
    key: str = Query(..., min_length=1),
    db: Session = Depends(get_db),
):
    return architecture_service.get_component_details(db, project_id, key)

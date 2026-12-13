from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas import ExecutionRunOut, ExecutionRunRequest
from app.services import debugger_service

router = APIRouter(prefix="/api/projects/{project_id}/debug", tags=["Bug Journey"])


@router.post("/run", response_model=ExecutionRunOut)
def run_debug_trace(project_id: int, payload: ExecutionRunRequest, db: Session = Depends(get_db)):
    run = debugger_service.execute_bug_journey(
        db,
        project_id=project_id,
        file_path=payload.file_path,
        entry_function=payload.entry_function,
        args=payload.args,
        stdin_data=payload.stdin_data,
    )
    return debugger_service.get_execution_run(db, project_id, run.id)


@router.get("/runs", response_model=list[ExecutionRunOut])
def list_debug_runs(project_id: int, db: Session = Depends(get_db)):
    return debugger_service.list_execution_runs(db, project_id)


@router.get("/runs/{run_id}", response_model=ExecutionRunOut)
def get_debug_run(project_id: int, run_id: int, db: Session = Depends(get_db)):
    return debugger_service.get_execution_run(db, project_id, run_id)

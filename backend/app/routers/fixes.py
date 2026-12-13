from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas import FixReviewRequest, SuggestedFixOut
from app.services import fix_service

router = APIRouter(prefix="/api/projects/{project_id}/fixes", tags=["Smart Fix Suggestions"])


@router.get("", response_model=list[SuggestedFixOut])
def list_fixes(project_id: int, db: Session = Depends(get_db)):
    return fix_service.list_suggested_fixes(db, project_id)


@router.post("/generate-ai", response_model=list[SuggestedFixOut])
def generate_ai_fixes(project_id: int, db: Session = Depends(get_db)):
    return fix_service.generate_ai_recommendations(db, project_id)


@router.post("/{fix_id}/accept", response_model=SuggestedFixOut)
def accept_fix(
    project_id: int,
    fix_id: int,
    payload: FixReviewRequest | None = None,
    db: Session = Depends(get_db),
):
    return fix_service.accept_fix(db, project_id, fix_id, payload.edited_code if payload else None)


@router.post("/{fix_id}/reject", response_model=SuggestedFixOut)
def reject_fix(project_id: int, fix_id: int, db: Session = Depends(get_db)):
    return fix_service.reject_fix(db, project_id, fix_id)


@router.post("/{fix_id}/apply", response_model=SuggestedFixOut)
def apply_fix(
    project_id: int,
    fix_id: int,
    payload: FixReviewRequest | None = None,
    db: Session = Depends(get_db),
):
    return fix_service.apply_fix(db, project_id, fix_id, payload.edited_code if payload else None)


@router.post("/{fix_id}/validate", response_model=SuggestedFixOut)
def validate_fix(project_id: int, fix_id: int, db: Session = Depends(get_db)):
    return fix_service.revalidate_fix(db, project_id, fix_id)

from __future__ import annotations

import ast
import hashlib
import shutil
import subprocess
from pathlib import Path

import javalang
from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Diagnostic, ProjectFile, SuggestedFix
from app.services.analysis_service import get_latest_analysis, run_project_analysis
from app.services.project_service import get_project_or_404


def list_suggested_fixes(db: Session, project_id: int) -> list[SuggestedFix]:
    get_project_or_404(db, project_id)
    return list(
        db.scalars(
            select(SuggestedFix)
            .where(SuggestedFix.project_id == project_id)
            .order_by(SuggestedFix.id.asc())
        ).all()
    )


def _get_fix_or_404(db: Session, project_id: int, fix_id: int) -> SuggestedFix:
    fix = db.get(SuggestedFix, fix_id)
    if not fix or fix.project_id != project_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Suggested fix not found")
    return fix


def accept_fix(db: Session, project_id: int, fix_id: int, edited_code: str | None = None) -> SuggestedFix:
    fix = _get_fix_or_404(db, project_id, fix_id)
    if edited_code is not None:
        fix.suggested_code = edited_code
    fix.status = "accepted"
    db.commit()
    db.refresh(fix)
    return fix


def reject_fix(db: Session, project_id: int, fix_id: int) -> SuggestedFix:
    fix = _get_fix_or_404(db, project_id, fix_id)
    fix.status = "rejected"
    db.commit()
    db.refresh(fix)
    return fix


def validate_working_file(work_file: Path) -> tuple[str, str]:
    """Validate syntax of a Python or Java file in the working copy."""
    source = work_file.read_text(encoding="utf-8", errors="replace")
    ext = work_file.suffix.lower()

    if ext in (".py", ".pyw"):
        try:
            ast.parse(source, filename=work_file.name)
            return "passed", "Python syntax validation passed (ast.parse)."
        except SyntaxError as err:
            return "failed", f"Python SyntaxError at line {err.lineno}: {err.msg}"

    if ext == ".java":
        try:
            javalang.parse.parse(source)
        except (javalang.parser.JavaSyntaxError, javalang.tokenizer.LexerError) as err:
            return "failed", f"Java syntax validation failed: {getattr(err, 'description', str(err))}"

        javac_bin = shutil.which("javac")
        if javac_bin:
            proc = subprocess.run(
                [javac_bin, "-Xlint:none", str(work_file)],
                cwd=str(work_file.parent),
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )
            # Clean any generated .class files inside working dir
            for cls_file in work_file.parent.glob("*.class"):
                cls_file.unlink(missing_ok=True)
            if proc.returncode != 0:
                return "failed", f"javac reported: {proc.stderr.strip()}"
            return "passed", "Java syntax & javac compilation check passed."
        return "passed", "Java syntax check passed (javalang)."

    return "skipped", f"No validator available for '{ext}'."


def apply_fix(db: Session, project_id: int, fix_id: int, edited_code: str | None = None) -> SuggestedFix:
    """Apply fix ONLY to the project's recoverable working_copy_path, never to original."""
    project = get_project_or_404(db, project_id)
    fix = _get_fix_or_404(db, project_id, fix_id)
    if edited_code is not None:
        fix.suggested_code = edited_code

    work_root = Path(project.working_copy_path).resolve()
    work_file = (work_root / fix.file_path).resolve()
    if not work_file.exists() or work_root not in work_file.parents:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target file not found in working copy")

    content = work_file.read_text(encoding="utf-8", errors="replace")
    lines = content.splitlines(keepends=True)
    idx = fix.line_number - 1

    if idx < 0 or idx >= len(lines):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Line {fix.line_number} is out of bounds for {fix.file_path}.",
        )

    line_ending = "\r\n" if lines[idx].endswith("\r\n") else ("\n" if lines[idx].endswith("\n") else "")
    replacement = fix.suggested_code.rstrip("\r\n") + line_ending
    lines[idx] = replacement
    new_content = "".join(lines)
    new_bytes = new_content.encode("utf-8")
    work_file.write_bytes(new_bytes)

    pf = db.scalar(
        select(ProjectFile).where(
            ProjectFile.project_id == project.id,
            ProjectFile.relative_path == fix.file_path,
        )
    )
    if pf:
        pf.size_bytes = len(new_bytes)
        pf.line_count = len(new_content.splitlines())
        pf.sha256 = hashlib.sha256(new_bytes).hexdigest()

    v_status, v_msg = validate_working_file(work_file)
    fix.status = "applied"
    fix.validation_status = v_status
    fix.validation_message = v_msg
    db.commit()
    db.refresh(fix)

    # Re-run static analysis on working copy so diagnostics stay in sync
    run_project_analysis(db, project.id)
    db.refresh(fix)
    return fix


def revalidate_fix(db: Session, project_id: int, fix_id: int) -> SuggestedFix:
    project = get_project_or_404(db, project_id)
    fix = _get_fix_or_404(db, project_id, fix_id)
    work_file = (Path(project.working_copy_path).resolve() / fix.file_path).resolve()
    if not work_file.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Working file not found")
    v_status, v_msg = validate_working_file(work_file)
    fix.validation_status = v_status
    fix.validation_message = v_msg
    db.commit()
    db.refresh(fix)
    return fix


def generate_ai_recommendations(db: Session, project_id: int) -> list[SuggestedFix]:
    """Generate recommendation fixes for diagnostics that lack a rule-engine patch."""
    project = get_project_or_404(db, project_id)
    run = get_latest_analysis(db, project_id)
    if not run:
        return list_suggested_fixes(db, project_id)

    existing_diag_ids = {
        f.diagnostic_id
        for f in db.scalars(select(SuggestedFix).where(SuggestedFix.project_id == project.id)).all()
        if f.diagnostic_id is not None
    }
    diags = list(
        db.scalars(
            select(Diagnostic).where(
                Diagnostic.analysis_run_id == run.id,
            )
        ).all()
    )

    for d in diags:
        if d.id in existing_diag_ids:
            continue
        orig = d.original_code or ""
        indent = orig[: len(orig) - len(orig.lstrip())]
        suggested: str | None = None
        explanation = ""

        if d.category == "runtime_risk" and "/" in orig:
            suggested = f"{indent}# AI Recommendation (validate before applying): guard denominator != 0\n{orig}"
            explanation = "AI-recommended recommendation (requires validation): add an explicit zero-denominator guard before dividing."
        elif d.category == "common_mistake" and "==" in orig and d.file_path.endswith(".java"):
            suggested = f"{orig} // AI Recommendation: prefer .equals() for String comparison"
            explanation = "AI-recommended recommendation (requires validation): replace reference '==' with .equals() for Java String comparisons."
        elif d.category == "undefined_name":
            suggested = f"{indent}# AI Recommendation: define or import missing symbol before line {d.line_number}"
            explanation = f"AI-recommended recommendation (requires validation): {d.message}"

        if suggested is not None:
            db.add(
                SuggestedFix(
                    project_id=project.id,
                    diagnostic_id=d.id,
                    file_path=d.file_path,
                    line_number=d.line_number,
                    category=d.category,
                    original_code=orig,
                    suggested_code=suggested,
                    explanation=explanation,
                    confidence="low",
                    source="ai_recommendation",
                    status="pending",
                )
            )

    db.commit()
    return list_suggested_fixes(db, project_id)

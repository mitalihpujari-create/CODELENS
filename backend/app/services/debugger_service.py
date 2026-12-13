from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import ExecutionEvent, ExecutionRun
from app.services.project_service import get_project_or_404
from app.services.sandbox_runner import _clean_env, run_python_driver_isolated

PYTHON_TRACE_DRIVER = r'''
import json
import os
import runpy
import sys
import time
import traceback

TARGET_FILE = {target_file!r}
WORKSPACE_ROOT = os.path.abspath({workspace_root!r})
ENTRY_FUNC = {entry_func!r}
ARGS = {args!r}
MAX_EVENTS = 500
RESULT_MARKER = "__CODELENS_TRACE_RESULT__"

events = []
depth = 0
start_ts = time.perf_counter()
exc_info_payload = None

def _safe_locals(frame):
    out = {{}}
    for k, v in list(frame.f_locals.items())[:8]:
        if str(k).startswith("__"):
            continue
        try:
            r = repr(v)
        except Exception:
            r = "<unreprable>"
        if len(r) > 80:
            r = r[:77] + "..."
        out[str(k)] = r
    return out

def _rel_path(filename):
    if not filename:
        return ""
    abs_f = os.path.abspath(filename)
    if abs_f.startswith(WORKSPACE_ROOT):
        return os.path.relpath(abs_f, WORKSPACE_ROOT).replace("\\", "/")
    return ""

def tracer(frame, event, arg):
    global depth
    filename = frame.f_code.co_filename
    if os.path.basename(filename).startswith("__codelens_"):
        return None
    rel = _rel_path(filename)
    if not rel:
        return None
    if len(events) >= MAX_EVENTS:
        return None

    func_name = frame.f_code.co_name
    lineno = frame.f_lineno

    if event == "call":
        events.append({{
            "step_index": len(events),
            "event_type": "call",
            "file_path": rel,
            "function_name": func_name,
            "line_number": lineno,
            "depth": depth,
            "locals_preview": _safe_locals(frame),
            "detail": f"Entered {{func_name}}()"
        }})
        depth += 1
        return tracer
    elif event == "line":
        events.append({{
            "step_index": len(events),
            "event_type": "line",
            "file_path": rel,
            "function_name": func_name,
            "line_number": lineno,
            "depth": max(0, depth - 1),
            "locals_preview": _safe_locals(frame),
            "detail": f"Executed line {{lineno}} in {{func_name}}"
        }})
    elif event == "return":
        depth = max(0, depth - 1)
        try:
            ret_repr = repr(arg)
        except Exception:
            ret_repr = "<unreprable>"
        if len(ret_repr) > 80:
            ret_repr = ret_repr[:77] + "..."
        events.append({{
            "step_index": len(events),
            "event_type": "return",
            "file_path": rel,
            "function_name": func_name,
            "line_number": lineno,
            "depth": depth,
            "locals_preview": _safe_locals(frame),
            "detail": f"Returned {{ret_repr}} from {{func_name}}()"
        }})
    elif event == "exception":
        exc_type, exc_val, _ = arg
        events.append({{
            "step_index": len(events),
            "event_type": "exception",
            "file_path": rel,
            "function_name": func_name,
            "line_number": lineno,
            "depth": max(0, depth - 1),
            "locals_preview": _safe_locals(frame),
            "detail": f"{{exc_type.__name__}}: {{exc_val}}"
        }})
    return tracer

sys.path.insert(0, WORKSPACE_ROOT)
target_abs = os.path.join(WORKSPACE_ROOT, TARGET_FILE)
target_dir = os.path.dirname(target_abs)
if target_dir and target_dir not in sys.path:
    sys.path.insert(0, target_dir)

sys.argv = [target_abs] + [str(a) for a in ARGS]

try:
    sys.settrace(tracer)
    if ENTRY_FUNC:
        ns = runpy.run_path(target_abs, run_name="codelens_target")
        fn = ns.get(ENTRY_FUNC)
        if fn is None or not callable(fn):
            raise NameError(f"Entry function '{{ENTRY_FUNC}}' not found or not callable in {{TARGET_FILE}}")
        parsed_args = []
        for a in ARGS:
            try:
                parsed_args.append(json.loads(a))
            except Exception:
                parsed_args.append(a)
        fn(*parsed_args)
    else:
        runpy.run_path(target_abs, run_name="__main__")
except BaseException as exc:
    tb = traceback.extract_tb(exc.__traceback__)
    err_file = TARGET_FILE
    err_line = 1
    for frame_summary in reversed(tb):
        rel = _rel_path(frame_summary.filename)
        if rel:
            err_file = rel
            err_line = frame_summary.lineno
            break
    exc_info_payload = {{
        "type": type(exc).__name__,
        "message": str(exc),
        "file": err_file,
        "line": err_line,
    }}
finally:
    sys.settrace(None)

duration_ms = round((time.perf_counter() - start_ts) * 1000.0, 3)
print("\n" + RESULT_MARKER + json.dumps({{
    "events": events,
    "exception": exc_info_payload,
    "duration_ms": duration_ms,
}}))
'''


def _run_java_debug(work_dir: Path, file_path: str, args: list[str], stdin_data: str) -> dict[str, Any]:
    settings = get_settings()
    mode, mode_note = settings.resolve_sandbox_mode()
    javac_bin = shutil.which("javac")
    java_bin = shutil.which("java")
    if not javac_bin or not java_bin or mode == "disabled":
        return {
            "execution_mode": "static_only",
            "status": "completed",
            "stdout": "",
            "stderr": "Java runtime execution unavailable in this environment; displaying static analysis only.",
            "events": [],
            "exception": None,
            "duration_ms": 0.0,
        }

    with tempfile.TemporaryDirectory(prefix="codelens_java_") as tmp_str:
        tmp_dir = Path(tmp_str)
        sandbox_proj = tmp_dir / "workspace"
        shutil.copytree(work_dir, sandbox_proj)
        target = sandbox_proj / file_path
        if not target.exists():
            raise HTTPException(status_code=404, detail="Java file not found")

        start = time.perf_counter()
        compile_proc = subprocess.run(
            [javac_bin, "-d", str(sandbox_proj), str(target)],
            cwd=str(sandbox_proj),
            capture_output=True,
            text=True,
            timeout=settings.execution_timeout_seconds,
            env=_clean_env(),
            check=False,
        )
        if compile_proc.returncode != 0:
            duration_ms = round((time.perf_counter() - start) * 1000.0, 3)
            return {
                "execution_mode": "java_compile_check",
                "status": "error",
                "stdout": compile_proc.stdout,
                "stderr": compile_proc.stderr,
                "events": [
                    {
                        "step_index": 0,
                        "event_type": "exception",
                        "file_path": file_path,
                        "function_name": "javac",
                        "line_number": 1,
                        "depth": 0,
                        "locals_preview": {},
                        "detail": compile_proc.stderr.strip() or "Java compilation failed",
                    }
                ],
                "exception": {
                    "type": "CompileError",
                    "message": compile_proc.stderr.strip(),
                    "file": file_path,
                    "line": 1,
                },
                "duration_ms": duration_ms,
            }

        # Determine fully qualified class name (including package if declared)
        import re

        src_text = target.read_text(encoding="utf-8", errors="replace")
        pkg_match = re.search(r"^\s*package\s+([A-Za-z0-9_.]+)\s*;", src_text, re.MULTILINE)
        class_name = target.stem
        fq_class_name = f"{pkg_match.group(1)}.{class_name}" if pkg_match else class_name
        try:
            run_proc = subprocess.run(
                [java_bin, "-cp", str(sandbox_proj), fq_class_name, *args],
                cwd=str(sandbox_proj),
                input=stdin_data,
                capture_output=True,
                text=True,
                timeout=settings.execution_timeout_seconds,
                env=_clean_env(),
                check=False,
            )
            duration_ms = round((time.perf_counter() - start) * 1000.0, 3)
            events = [
                {
                    "step_index": 0,
                    "event_type": "call",
                    "file_path": file_path,
                    "function_name": f"{class_name}.main",
                    "line_number": 1,
                    "depth": 0,
                    "locals_preview": {},
                    "detail": f"Compiled and invoked {class_name}.main() (JVM stdout/stderr captured; line-by-line sys.settrace applies to Python only).",
                }
            ]
            exc_payload = None
            status_str = "completed"
            if run_proc.returncode != 0:
                status_str = "error"
                exc_payload = {
                    "type": "JavaRuntimeException",
                    "message": run_proc.stderr.strip() or f"Exited with code {run_proc.returncode}",
                    "file": file_path,
                    "line": 1,
                }
                events.append(
                    {
                        "step_index": 1,
                        "event_type": "exception",
                        "file_path": file_path,
                        "function_name": f"{class_name}.main",
                        "line_number": 1,
                        "depth": 0,
                        "locals_preview": {},
                        "detail": exc_payload["message"],
                    }
                )
            else:
                events.append(
                    {
                        "step_index": 1,
                        "event_type": "return",
                        "file_path": file_path,
                        "function_name": f"{class_name}.main",
                        "line_number": 1,
                        "depth": 0,
                        "locals_preview": {},
                        "detail": f"{class_name}.main() exited with status 0",
                    }
                )
            return {
                "execution_mode": "java_compile_and_run",
                "status": status_str,
                "stdout": run_proc.stdout,
                "stderr": run_proc.stderr,
                "events": events,
                "exception": exc_payload,
                "duration_ms": duration_ms,
            }
        except subprocess.TimeoutExpired:
            return {
                "execution_mode": "java_compile_and_run",
                "status": "timeout",
                "stdout": "",
                "stderr": f"Java execution exceeded {settings.execution_timeout_seconds}s timeout.",
                "events": [],
                "exception": {"type": "TimeoutError", "message": "Java execution timed out", "file": file_path, "line": 1},
                "duration_ms": settings.execution_timeout_seconds * 1000.0,
            }


def execute_bug_journey(
    db: Session,
    project_id: int,
    file_path: str,
    entry_function: str | None = None,
    args: list[str] | None = None,
    stdin_data: str = "",
) -> ExecutionRun:
    project = get_project_or_404(db, project_id)
    work_dir = Path(project.working_copy_path)
    target = (work_dir / file_path).resolve()
    if not target.exists() or work_dir.resolve() not in target.parents:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target source file not found")

    args = args or []
    ext = target.suffix.lower()

    if ext == ".java":
        java_res = _run_java_debug(work_dir, file_path, args, stdin_data)
        exc = java_res.get("exception") or {}
        run = ExecutionRun(
            project_id=project.id,
            file_path=file_path,
            entry_function=entry_function or "main",
            language="java",
            execution_mode=java_res["execution_mode"],
            args=args,
            stdin_data=stdin_data,
            status=java_res["status"],
            stdout=java_res["stdout"],
            stderr=java_res["stderr"],
            exception_type=exc.get("type"),
            exception_message=exc.get("message"),
            error_file=exc.get("file"),
            error_line=exc.get("line"),
            duration_ms=java_res["duration_ms"],
        )
        db.add(run)
        db.flush()
        for ev in java_res["events"]:
            db.add(ExecutionEvent(execution_run_id=run.id, **ev))
        db.commit()
        db.refresh(run)
        return run

    if ext not in (".py", ".pyw"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Bug Journey execution tracing only supports Python (.py) and Java (.java), not '{ext}'.",
        )

    driver_code = PYTHON_TRACE_DRIVER.format(
        target_file=file_path,
        workspace_root=".",
        entry_func=entry_function or "",
        args=args,
    )
    raw = run_python_driver_isolated(
        working_copy_dir=work_dir,
        driver_filename="__codelens_trace_driver__.py",
        driver_code=driver_code,
        stdin_data=stdin_data,
        check_rel_path=file_path,
    )

    stdout = raw["stdout"]
    stderr = raw["stderr"]
    events: list[dict[str, Any]] = []
    exc_payload: dict[str, Any] | None = None
    duration_ms = 0.0

    marker = "__CODELENS_TRACE_RESULT__"
    if marker in stdout:
        before, after = stdout.rsplit(marker, 1)
        stdout = before.rstrip("\r\n")
        try:
            parsed = json.loads(after.strip())
            events = parsed.get("events", [])
            exc_payload = parsed.get("exception")
            duration_ms = float(parsed.get("duration_ms", 0.0))
        except json.JSONDecodeError:
            pass

    final_status = raw["status"]
    if exc_payload:
        final_status = "error"

    run = ExecutionRun(
        project_id=project.id,
        file_path=file_path,
        entry_function=entry_function,
        language="python",
        execution_mode=raw["execution_mode"],
        args=args,
        stdin_data=stdin_data,
        status=final_status,
        stdout=stdout,
        stderr=stderr,
        exception_type=exc_payload.get("type") if exc_payload else None,
        exception_message=exc_payload.get("message") if exc_payload else None,
        error_file=exc_payload.get("file") if exc_payload else None,
        error_line=exc_payload.get("line") if exc_payload else None,
        duration_ms=duration_ms,
    )
    db.add(run)
    db.flush()

    for ev in events:
        db.add(
            ExecutionEvent(
                execution_run_id=run.id,
                step_index=ev["step_index"],
                event_type=ev["event_type"],
                file_path=ev["file_path"],
                function_name=ev["function_name"],
                line_number=ev["line_number"],
                depth=ev["depth"],
                locals_preview=ev.get("locals_preview", {}),
                detail=ev.get("detail", ""),
            )
        )

    db.commit()
    db.refresh(run)
    return run


def list_execution_runs(db: Session, project_id: int) -> list[ExecutionRun]:
    get_project_or_404(db, project_id)
    return list(
        db.scalars(
            select(ExecutionRun)
            .where(ExecutionRun.project_id == project_id)
            .order_by(ExecutionRun.id.desc())
            .limit(25)
        ).all()
    )


def get_execution_run(db: Session, project_id: int, run_id: int) -> ExecutionRun:
    run = db.get(ExecutionRun, run_id)
    if not run or run.project_id != project_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Execution run not found")
    # Ensure events are ordered
    run.events = list(
        db.scalars(
            select(ExecutionEvent)
            .where(ExecutionEvent.execution_run_id == run.id)
            .order_by(ExecutionEvent.step_index.asc())
        ).all()
    )
    return run

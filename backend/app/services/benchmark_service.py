from __future__ import annotations

import ast
import json
import os
import platform
import statistics
import sys
from pathlib import Path
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import Benchmark
from app.services.project_service import get_project_or_404
from app.services.sandbox_runner import run_python_driver_isolated

BENCHMARK_DRIVER = r'''
import json
import os
import runpy
import statistics
import sys
import time
import tracemalloc

WORKSPACE_ROOT = os.path.abspath(".")
TARGET_FILE = {target_file!r}
FUNC_NAME = {func_name!r}
INPUT_PAYLOAD = {input_payload!r}
WARMUP = {warmup!r}
REPEATS = {repeats!r}
MARKER = "__CODELENS_BENCH_RESULT__"

sys.path.insert(0, WORKSPACE_ROOT)
target_abs = os.path.join(WORKSPACE_ROOT, TARGET_FILE)
target_dir = os.path.dirname(target_abs)
if target_dir and target_dir not in sys.path:
    sys.path.insert(0, target_dir)

def _parse_input(raw):
    text = raw.strip()
    if not text:
        return ()
    try:
        val = json.loads(text)
        if isinstance(val, dict) and "__args__" in val and isinstance(val["__args__"], list):
            return tuple(val["__args__"])
        return (val,)
    except Exception:
        return (text,)

try:
    ns = runpy.run_path(target_abs, run_name="codelens_bench")
    fn = ns.get(FUNC_NAME)
    if fn is None or not callable(fn):
        raise NameError(f"Callable '{{FUNC_NAME}}' not found in {{TARGET_FILE}}")

    args = _parse_input(INPUT_PAYLOAD)

    for _ in range(WARMUP):
        fn(*args)

    times_ms = []
    peak_mem_bytes = 0
    last_result_preview = ""

    for i in range(REPEATS):
        tracemalloc.start()
        t0 = time.perf_counter()
        res = fn(*args)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        _, peak = tracemalloc.get_traced_memory()
        tracemalloc.stop()
        times_ms.append(round(elapsed_ms, 4))
        if peak > peak_mem_bytes:
            peak_mem_bytes = peak
        if i == 0:
            try:
                last_result_preview = repr(res)[:120]
            except Exception:
                last_result_preview = "<unreprable>"

    payload = {{
        "ok": True,
        "run_times_ms": times_ms,
        "median_ms": round(statistics.median(times_ms), 4),
        "mean_ms": round(statistics.mean(times_ms), 4),
        "min_ms": round(min(times_ms), 4),
        "max_ms": round(max(times_ms), 4),
        "stdev_ms": round(statistics.stdev(times_ms), 4) if len(times_ms) > 1 else 0.0,
        "peak_memory_kb": round(peak_mem_bytes / 1024.0, 3),
        "result_preview": last_result_preview,
    }}
except Exception as exc:
    payload = {{"ok": False, "error": f"{{type(exc).__name__}}: {{exc}}"}}

print("\n" + MARKER + json.dumps(payload))
'''


def _infer_loop_complexity(work_dir: Path, rel_path: str, func_name: str) -> str:
    target = work_dir / rel_path
    if not target.exists() or target.suffix.lower() != ".py":
        return "Static complexity observation unavailable for non-Python files."
    try:
        tree = ast.parse(target.read_text(encoding="utf-8", errors="replace"))
    except SyntaxError:
        return "Could not parse AST to infer loop depth."

    target_fn = None
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == func_name:
            target_fn = node
            break
    if not target_fn:
        return f"Function '{func_name}' AST node not found at module level."

    def _max_loop_depth(node: ast.AST, depth: int = 0) -> int:
        best = depth
        for child in ast.iter_child_nodes(node):
            next_depth = depth + 1 if isinstance(child, (ast.For, ast.AsyncFor, ast.While)) else depth
            best = max(best, _max_loop_depth(child, next_depth))
        return best

    loop_depth = _max_loop_depth(target_fn)
    is_recursive = any(
        isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == func_name
        for n in ast.walk(target_fn)
    )

    if is_recursive and loop_depth == 0:
        return f"'{func_name}' calls itself recursively (growth depends on branching factor and recursion depth)."
    if loop_depth == 0:
        return f"'{func_name}' has no loops detected in AST (constant-step structure barring called helpers)."
    if loop_depth == 1:
        return f"'{func_name}' has loop nesting depth 1 (suggestive of linear O(n) scaling wrt input loop bound)."
    if loop_depth == 2:
        return f"'{func_name}' has loop nesting depth 2 (suggestive of quadratic O(n^2) scaling on nested bounds)."
    return f"'{func_name}' has loop nesting depth {loop_depth} (suggestive of O(n^{loop_depth}) scaling)."


def _execute_single_benchmark(
    work_dir: Path,
    file_path: str,
    func_name: str,
    input_payload: str,
    warmup: int,
    repeats: int,
) -> dict[str, Any]:
    settings = get_settings()
    target = (work_dir / file_path).resolve()
    if not target.exists() or work_dir.resolve() not in target.parents:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"File not found: {file_path}")
    if target.suffix.lower() not in (".py", ".pyw"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Performance benchmarking currently supports Python functions (.py), not '{target.suffix}'.",
        )

    driver = BENCHMARK_DRIVER.format(
        target_file=file_path,
        func_name=func_name,
        input_payload=input_payload,
        warmup=warmup,
        repeats=repeats,
    )
    raw = run_python_driver_isolated(
        working_copy_dir=work_dir,
        driver_filename="__codelens_bench_driver__.py",
        driver_code=driver,
        timeout_seconds=settings.benchmark_timeout_seconds,
        check_rel_path=file_path,
    )

    if raw["status"] in ("blocked", "timeout"):
        return {
            "ok": False,
            "error": raw["stderr"] or f"Benchmark {raw['status']}",
            "execution_mode": raw["execution_mode"],
        }

    marker = "__CODELENS_BENCH_RESULT__"
    if marker not in raw["stdout"]:
        return {
            "ok": False,
            "error": raw["stderr"] or "Benchmark driver produced no measurement payload.",
            "execution_mode": raw["execution_mode"],
        }

    _, after = raw["stdout"].rsplit(marker, 1)
    parsed = json.loads(after.strip())
    parsed["execution_mode"] = raw["execution_mode"]
    parsed["complexity_observation"] = _infer_loop_complexity(work_dir, file_path, func_name)
    return parsed


def run_benchmark(
    db: Session,
    project_id: int,
    label: str,
    file_a: str,
    func_a: str,
    file_b: str | None = None,
    func_b: str | None = None,
    input_payload: str = "1000",
    warmup_runs: int = 2,
    repeat_runs: int = 10,
) -> Benchmark:
    project = get_project_or_404(db, project_id)
    work_dir = Path(project.working_copy_path)
    settings = get_settings()
    mode, mode_note = settings.resolve_sandbox_mode()

    env_info = {
        "python_version": platform.python_version(),
        "platform": platform.platform(),
        "processor": platform.processor() or platform.machine(),
        "cpu_count": os.cpu_count(),
        "sandbox_mode": mode,
        "sandbox_note": mode_note,
    }

    res_a = _execute_single_benchmark(work_dir, file_a, func_a, input_payload, warmup_runs, repeat_runs)
    res_b = None
    if file_b and func_b:
        res_b = _execute_single_benchmark(work_dir, file_b, func_b, input_payload, warmup_runs, repeat_runs)

    observations: list[str] = []
    if res_a.get("complexity_observation"):
        observations.append(f"Implementation A ({func_a}): {res_a['complexity_observation']}")
    if res_b and res_b.get("complexity_observation"):
        observations.append(f"Implementation B ({func_b}): {res_b['complexity_observation']}")

    status_str = "completed"
    err_msg = None
    if not res_a.get("ok"):
        status_str = "error"
        err_msg = res_a.get("error")
    elif res_b and not res_b.get("ok"):
        status_str = "error"
        err_msg = res_b.get("error")
    elif res_a.get("ok") and res_b and res_b.get("ok"):
        med_a = res_a["median_ms"]
        med_b = res_b["median_ms"]
        if med_a > 0 and med_b > 0:
            if med_b < med_a:
                observations.append(
                    f"Under identical input ({input_payload!r}), {func_b} achieved {round(med_a / med_b, 2)}x faster median runtime than {func_a} ({med_b} ms vs {med_a} ms)."
                )
            elif med_a < med_b:
                observations.append(
                    f"Under identical input ({input_payload!r}), {func_a} achieved {round(med_b / med_a, 2)}x faster median runtime than {func_b} ({med_a} ms vs {med_b} ms)."
                )
        mem_a = res_a["peak_memory_kb"]
        mem_b = res_b["peak_memory_kb"]
        observations.append(
            f"Peak traced Python allocation: {func_a} = {mem_a} KB vs {func_b} = {mem_b} KB."
        )

    observations.append(
        "Measurement caveat: timing and memory depend on hardware, CPU load, input size, and Python runtime environment."
    )

    bm = Benchmark(
        project_id=project.id,
        label=label,
        file_a=file_a,
        func_a=func_a,
        file_b=file_b,
        func_b=func_b,
        input_payload=input_payload,
        warmup_runs=warmup_runs,
        repeat_runs=repeat_runs,
        environment_info=env_info,
        result_a=res_a,
        result_b=res_b,
        observations=observations,
        status=status_str,
        error_message=err_msg,
    )
    db.add(bm)
    db.commit()
    db.refresh(bm)
    return bm


def list_benchmarks(db: Session, project_id: int) -> list[Benchmark]:
    get_project_or_404(db, project_id)
    return list(
        db.scalars(
            select(Benchmark)
            .where(Benchmark.project_id == project_id)
            .order_by(Benchmark.id.desc())
            .limit(30)
        ).all()
    )

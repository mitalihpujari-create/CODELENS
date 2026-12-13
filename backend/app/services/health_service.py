from __future__ import annotations

from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    Benchmark,
    CodeFunction,
    Dependency,
    Diagnostic,
    HealthReport,
    Module,
    ProjectFile,
)
from app.services.analysis_service import get_latest_analysis
from app.services.project_service import get_project_or_404

SCORING_RULES = {
    "complexity_health": {
        "formula": "max(0, 100 - max(0, avg_complexity - 3) * 10 - high_complexity_fn_count * 5)",
        "description": "Penalizes average cyclomatic complexity above 3 and functions with complexity >= 10.",
    },
    "coupling_health": {
        "formula": "max(0, 100 - circular_dependency_cycles * 15 - high_coupling_modules * 8)",
        "description": "Penalizes circular module import cycles and modules with total fan-in + fan-out >= 6.",
    },
    "modularity_health": {
        "formula": "max(0, 100 - oversized_files_gt_250_loc * 10 - max(0, avg_file_loc - 120) * 0.25)",
        "description": "Penalizes source files exceeding 250 lines and high average module size.",
    },
    "maintainability_health": {
        "formula": "max(0, 100 - error_diagnostics * 10 - warning_diagnostics * 3 - (10 if no_tests_detected else 0))",
        "description": "Penalizes static errors, code-quality warnings, and absence of detected test files.",
    },
    "overall_score": {
        "formula": "0.30 * complexity + 0.25 * coupling + 0.20 * modularity + 0.25 * maintainability",
        "description": "Weighted average across all four deterministic architectural dimensions.",
    },
}


def _find_cycles(nodes: list[str], adj: dict[str, list[str]]) -> list[list[str]]:
    visited: set[str] = set()
    in_stack: set[str] = set()
    stack: list[str] = []
    cycles: list[list[str]] = []
    seen_canonical: set[tuple[str, ...]] = set()

    def dfs(u: str) -> None:
        visited.add(u)
        in_stack.add(u)
        stack.append(u)
        for v in adj.get(u, []):
            if v not in visited:
                dfs(v)
            elif v in in_stack:
                idx = stack.index(v)
                cyc = stack[idx:] + [v]
                canon = tuple(sorted(cyc[:-1]))
                if canon not in seen_canonical:
                    seen_canonical.add(canon)
                    cycles.append(cyc)
        stack.pop()
        in_stack.remove(u)

    for n in nodes:
        if n not in visited:
            dfs(n)
    return cycles


def generate_health_report(db: Session, project_id: int) -> HealthReport:
    get_project_or_404(db, project_id)
    run = get_latest_analysis(db, project_id)
    if not run:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No analysis run found. Analyze the project before generating a Health Report.",
        )

    modules = list(db.scalars(select(Module).where(Module.analysis_run_id == run.id)).all())
    functions = list(db.scalars(select(CodeFunction).where(CodeFunction.analysis_run_id == run.id)).all())
    deps = list(db.scalars(select(Dependency).where(Dependency.analysis_run_id == run.id)).all())
    diags = list(db.scalars(select(Diagnostic).where(Diagnostic.analysis_run_id == run.id)).all())
    files = list(db.scalars(select(ProjectFile).where(ProjectFile.project_id == project_id)).all())

    # Module adjacency for coupling & circular deps
    mod_keys = [f"module:{m.name}" for m in modules]
    mod_adj: dict[str, list[str]] = {k: [] for k in mod_keys}
    fan_in: dict[str, int] = {k: 0 for k in mod_keys}
    fan_out: dict[str, int] = {k: 0 for k in mod_keys}

    for d in deps:
        if not d.is_external and d.relation_type == "imports" and d.source_key in mod_adj and d.target_key in mod_adj:
            mod_adj[d.source_key].append(d.target_key)
            fan_out[d.source_key] = fan_out.get(d.source_key, 0) + 1
            fan_in[d.target_key] = fan_in.get(d.target_key, 0) + 1

    raw_cycles = _find_cycles(mod_keys, mod_adj)
    circular_dependencies = [
        {"cycle": [c.replace("module:", "") for c in cyc], "length": len(cyc) - 1}
        for cyc in raw_cycles
    ]

    # Untested modules detection via test file imports
    test_files = [f for f in files if f.is_test]
    test_mod_imports: set[str] = set()
    test_file_paths = {tf.relative_path for tf in test_files}
    for m in modules:
        if m.file_path in test_file_paths:
            for imp in m.imports:
                test_mod_imports.add(imp)

    file_metrics: list[dict[str, Any]] = []
    oversized_count = 0
    high_coupling_count = 0
    untested_modules: list[str] = []

    for m in modules:
        mk = f"module:{m.name}"
        fi = fan_in.get(mk, 0)
        fo = fan_out.get(mk, 0)
        coupling = fi + fo
        if coupling >= 6:
            high_coupling_count += 1
        if m.line_count > 250:
            oversized_count += 1
        is_tested = (
            m.file_path in test_file_paths
            or any(m.name == imp or m.name.endswith(f".{imp}") or imp in m.name for imp in test_mod_imports)
        )
        if not is_tested and m.file_path not in test_file_paths:
            untested_modules.append(m.file_path)

        file_metrics.append(
            {
                "module": m.name,
                "file_path": m.file_path,
                "language": m.language,
                "line_count": m.line_count,
                "complexity_sum": m.complexity_sum,
                "fan_in": fi,
                "fan_out": fo,
                "total_coupling": coupling,
                "covered_by_test_import": is_tested,
            }
        )

    file_metrics.sort(key=lambda x: (x["complexity_sum"], x["total_coupling"], x["line_count"]), reverse=True)

    function_metrics = sorted(
        [
            {
                "name": fn.name,
                "qualified_name": fn.qualified_name,
                "file_path": fn.file_path,
                "line_number": fn.line_number,
                "complexity": fn.complexity,
                "loc": fn.loc,
                "call_count": len(fn.calls),
            }
            for fn in functions
        ],
        key=lambda x: (x["complexity"], x["loc"]),
        reverse=True,
    )

    high_complexity_fns = [f for f in function_metrics if f["complexity"] >= 10]
    avg_complexity = run.avg_complexity
    avg_loc = sum(m.line_count for m in modules) / len(modules) if modules else 0.0
    error_count = sum(1 for d in diags if d.severity == "error")
    warning_count = sum(1 for d in diags if d.severity == "warning")

    complexity_score = round(max(0.0, min(100.0, 100.0 - max(0.0, avg_complexity - 3.0) * 10.0 - len(high_complexity_fns) * 5.0)), 1)
    coupling_score = round(max(0.0, min(100.0, 100.0 - len(circular_dependencies) * 15.0 - high_coupling_count * 8.0)), 1)
    modularity_score = round(max(0.0, min(100.0, 100.0 - oversized_count * 10.0 - max(0.0, avg_loc - 120.0) * 0.25)), 1)
    maintainability_score = round(
        max(0.0, min(100.0, 100.0 - error_count * 10.0 - warning_count * 3.0 - (10.0 if not test_files else 0.0))),
        1,
    )
    overall_score = round(
        0.30 * complexity_score + 0.25 * coupling_score + 0.20 * modularity_score + 0.25 * maintainability_score,
        1,
    )

    warnings: list[dict[str, Any]] = []
    for cyc in circular_dependencies:
        warnings.append(
            {
                "severity": "error",
                "category": "circular_dependency",
                "title": f"Circular dependency cycle ({cyc['length']} modules)",
                "detail": " -> ".join(cyc["cycle"]),
                "explanation": "Cyclic imports increase tight coupling, complicate testing, and can trigger partial initialization errors.",
            }
        )
    for fn in high_complexity_fns[:10]:
        warnings.append(
            {
                "severity": "warning",
                "category": "high_complexity",
                "title": f"High complexity in {fn['qualified_name']} (CC={fn['complexity']})",
                "detail": f"{fn['file_path']}:{fn['line_number']}",
                "explanation": "Functions with cyclomatic complexity >= 10 have many branch paths and are harder to test thoroughly.",
            }
        )
    for fm in file_metrics:
        if fm["total_coupling"] >= 6:
            warnings.append(
                {
                    "severity": "warning",
                    "category": "high_coupling",
                    "title": f"Highly coupled module {fm['module']} (fan-in {fm['fan_in']}, fan-out {fm['fan_out']})",
                    "detail": fm["file_path"],
                    "explanation": "High coupling means changes here or in its dependencies ripple widely across the repository.",
                }
            )
        if fm["line_count"] > 250:
            warnings.append(
                {
                    "severity": "info",
                    "category": "large_file",
                    "title": f"Large source file {fm['file_path']} ({fm['line_count']} lines)",
                    "detail": fm["file_path"],
                    "explanation": "Files above 250 lines often combine multiple responsibilities and benefit from modular splitting.",
                }
            )
    if not test_files:
        warnings.append(
            {
                "severity": "warning",
                "category": "test_coverage",
                "title": "No test files detected in repository",
                "detail": "No files matching test_*.py, *_test.py, or *Test.java were found.",
                "explanation": "Automated tests help verify Change Ripple impacts and Smart Fix applications.",
            }
        )
    elif untested_modules:
        warnings.append(
            {
                "severity": "info",
                "category": "test_coverage",
                "title": f"{len(untested_modules)} module(s) have no detected test import references",
                "detail": ", ".join(untested_modules[:6]),
                "explanation": "Based on static import inspection of test files, these modules are not directly imported by tests.",
            }
        )

    # Include real benchmark data ONLY if actual benchmarks exist for this project
    latest_bm = db.scalar(
        select(Benchmark)
        .where(Benchmark.project_id == project_id, Benchmark.status == "completed")
        .order_by(Benchmark.id.desc())
    )
    perf_indicator = None
    if latest_bm and latest_bm.result_a.get("ok"):
        perf_indicator = {
            "benchmark_label": latest_bm.label,
            "func_a": latest_bm.func_a,
            "median_ms": latest_bm.result_a.get("median_ms"),
            "peak_memory_kb": latest_bm.result_a.get("peak_memory_kb"),
        }

    dimension_scores = {
        "complexity": complexity_score,
        "coupling": coupling_score,
        "modularity": modularity_score,
        "maintainability": maintainability_score,
        "test_file_count": len(test_files),
        "untested_module_count": len(untested_modules),
        "latest_benchmark": perf_indicator,
    }

    report = HealthReport(
        project_id=project_id,
        analysis_run_id=run.id,
        overall_score=overall_score,
        dimension_scores=dimension_scores,
        circular_dependencies=circular_dependencies,
        warnings=warnings,
        file_metrics=file_metrics,
        function_metrics=function_metrics[:50],
        scoring_rules=SCORING_RULES,
    )
    db.add(report)
    db.commit()
    db.refresh(report)
    return report


def get_latest_health_report(db: Session, project_id: int) -> HealthReport | None:
    get_project_or_404(db, project_id)
    return db.scalar(
        select(HealthReport)
        .where(HealthReport.project_id == project_id)
        .order_by(HealthReport.id.desc())
    )

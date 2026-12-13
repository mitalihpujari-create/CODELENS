from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    AnalysisRun,
    CodeClass,
    CodeFunction,
    Dependency,
    Diagnostic,
    Module,
    ProjectFile,
    SuggestedFix,
)
from app.services.analyzer_java import analyze_java_file
from app.services.analyzer_python import ParsedDiagnostic, analyze_python_file
from app.services.project_service import get_project_or_404


def _path_to_module_name(rel_path: str, language: str) -> str:
    p = PurePosixPath(rel_path)
    if language == "python":
        parts = list(p.with_suffix("").parts)
        if parts and parts[-1] == "__init__":
            parts = parts[:-1]
        return ".".join(parts) if parts else p.stem
    if language == "java":
        return ".".join(p.with_suffix("").parts)
    return p.with_suffix("").as_posix()


def get_latest_analysis(db: Session, project_id: int) -> AnalysisRun | None:
    return db.scalar(
        select(AnalysisRun)
        .where(AnalysisRun.project_id == project_id)
        .order_by(AnalysisRun.id.desc())
    )


def run_project_analysis(db: Session, project_id: int) -> AnalysisRun:
    project = get_project_or_404(db, project_id)
    work_root = Path(project.working_copy_path)

    run = AnalysisRun(
        project_id=project.id,
        status="running",
        started_at=datetime.now(timezone.utc),
    )
    db.add(run)
    project.latest_analysis_status = "running"
    db.commit()
    db.refresh(run)

    try:
        files = list(
            db.scalars(
                select(ProjectFile)
                .where(ProjectFile.project_id == project.id)
                .order_by(ProjectFile.relative_path.asc())
            ).all()
        )

        # Clear pending auto-generated fixes so re-analysis refreshes them without erasing applied/rejected history
        db.query(SuggestedFix).filter(
            SuggestedFix.project_id == project.id,
            SuggestedFix.status == "pending",
        ).delete()
        db.flush()

        module_by_name: dict[str, Module] = {}
        module_by_suffix: dict[str, list[Module]] = {}
        func_by_qname: dict[str, CodeFunction] = {}
        funcs_by_short_name: dict[str, list[CodeFunction]] = {}
        classes_by_name: dict[str, CodeClass] = {}

        parsed_functions_meta: list[tuple[CodeFunction, Module, list[str]]] = []
        parsed_classes_meta: list[tuple[CodeClass, Module, list[str]]] = []
        all_diagnostics: list[ParsedDiagnostic] = []

        analyzed_count = 0
        total_classes = 0
        total_functions = 0
        complexity_values: list[int] = []

        for pf in files:
            if pf.language not in ("python", "java"):
                continue
            full_path = work_root / pf.relative_path
            if not full_path.exists():
                continue
            source = full_path.read_text(encoding="utf-8", errors="replace")
            mod_name = _path_to_module_name(pf.relative_path, pf.language)

            if pf.language == "python":
                res = analyze_python_file(pf.relative_path, mod_name, source)
            else:
                res = analyze_java_file(pf.relative_path, mod_name, source)
                if res.package_name and res.classes:
                    mod_name = f"{res.package_name}.{res.classes[0].name}"

            analyzed_count += 1
            mod = Module(
                project_id=project.id,
                analysis_run_id=run.id,
                name=mod_name,
                file_path=pf.relative_path,
                language=pf.language,
                line_count=res.line_count,
                imports=res.imports,
                complexity_sum=res.complexity_sum,
            )
            db.add(mod)
            db.flush()

            module_by_name[mod_name] = mod
            short_mod = mod_name.split(".")[-1]
            module_by_suffix.setdefault(short_mod, []).append(mod)

            local_class_map: dict[str, CodeClass] = {}
            for cls in res.classes:
                db_cls = CodeClass(
                    project_id=project.id,
                    analysis_run_id=run.id,
                    module_id=mod.id,
                    name=cls.name,
                    qualified_name=cls.qualified_name,
                    file_path=pf.relative_path,
                    line_number=cls.line_number,
                    end_line=cls.end_line,
                    bases=cls.bases,
                    docstring=cls.docstring,
                )
                db.add(db_cls)
                db.flush()
                local_class_map[cls.qualified_name] = db_cls
                classes_by_name[cls.name] = db_cls
                classes_by_name[cls.qualified_name] = db_cls
                parsed_classes_meta.append((db_cls, mod, cls.bases))
                total_classes += 1

            for fn in res.functions:
                cls_obj = local_class_map.get(fn.class_qualified_name) if fn.class_qualified_name else None
                db_fn = CodeFunction(
                    project_id=project.id,
                    analysis_run_id=run.id,
                    module_id=mod.id,
                    class_id=cls_obj.id if cls_obj else None,
                    name=fn.name,
                    qualified_name=fn.qualified_name,
                    file_path=pf.relative_path,
                    line_number=fn.line_number,
                    end_line=fn.end_line,
                    parameters=fn.parameters,
                    calls=fn.calls,
                    complexity=fn.complexity,
                    loc=fn.loc,
                    is_method=fn.is_method,
                    docstring=fn.docstring,
                )
                db.add(db_fn)
                db.flush()
                func_by_qname[fn.qualified_name] = db_fn
                funcs_by_short_name.setdefault(fn.name, []).append(db_fn)
                parsed_functions_meta.append((db_fn, mod, fn.calls))
                complexity_values.append(fn.complexity)
                total_functions += 1

            all_diagnostics.extend(res.diagnostics)

        # Persist diagnostics and suggested fixes
        for d in all_diagnostics:
            diag = Diagnostic(
                project_id=project.id,
                analysis_run_id=run.id,
                file_path=d.file_path,
                line_number=d.line_number,
                column_number=d.column_number,
                severity=d.severity,
                category=d.category,
                message=d.message,
                original_code=d.original_code,
                source=d.source,
            )
            db.add(diag)
            db.flush()

            if d.suggested_code is not None:
                db.add(
                    SuggestedFix(
                        project_id=project.id,
                        diagnostic_id=diag.id,
                        file_path=d.file_path,
                        line_number=d.line_number,
                        category=d.category,
                        original_code=d.original_code,
                        suggested_code=d.suggested_code,
                        explanation=d.explanation or d.message,
                        confidence=d.confidence,
                        source="rule_engine",
                        status="pending",
                    )
                )

        # Build dependency edges
        seen_edges: set[tuple[str, str, str]] = set()
        total_deps = 0

        def _add_dep(
            src_type: str,
            src_key: str,
            src_label: str,
            tgt_type: str,
            tgt_key: str,
            tgt_label: str,
            rel_type: str,
            file_path: str,
            line_number: int | None = None,
            is_external: bool = False,
        ) -> None:
            nonlocal total_deps
            sig = (src_key, tgt_key, rel_type)
            if sig in seen_edges or src_key == tgt_key:
                return
            seen_edges.add(sig)
            db.add(
                Dependency(
                    project_id=project.id,
                    analysis_run_id=run.id,
                    source_type=src_type,
                    source_key=src_key,
                    source_label=src_label,
                    target_type=tgt_type,
                    target_key=tgt_key,
                    target_label=tgt_label,
                    relation_type=rel_type,
                    file_path=file_path,
                    line_number=line_number,
                    is_external=is_external,
                )
            )
            total_deps += 1

        # 1. Module import dependencies
        for mod in module_by_name.values():
            for imp in mod.imports:
                clean_imp = imp.lstrip(".")
                target_mod = module_by_name.get(clean_imp)
                if not target_mod:
                    # Match package prefix or suffix (e.g., services.order_service or utils)
                    for cand_name, cand_mod in module_by_name.items():
                        if cand_name.endswith(f".{clean_imp}") or clean_imp.startswith(f"{cand_name}."):
                            target_mod = cand_mod
                            break
                if target_mod:
                    _add_dep(
                        "module",
                        f"module:{mod.name}",
                        mod.name,
                        "module",
                        f"module:{target_mod.name}",
                        target_mod.name,
                        "imports",
                        mod.file_path,
                        is_external=False,
                    )
                else:
                    _add_dep(
                        "module",
                        f"module:{mod.name}",
                        mod.name,
                        "external",
                        f"external:{clean_imp or imp}",
                        clean_imp or imp,
                        "imports",
                        mod.file_path,
                        is_external=True,
                    )

        # 2. Class inheritance + containment
        for db_cls, mod, bases in parsed_classes_meta:
            _add_dep(
                "module",
                f"module:{mod.name}",
                mod.name,
                "class",
                f"class:{db_cls.qualified_name}",
                db_cls.name,
                "contains",
                db_cls.file_path,
                db_cls.line_number,
            )
            for base in bases:
                target_cls = classes_by_name.get(base)
                if target_cls:
                    _add_dep(
                        "class",
                        f"class:{db_cls.qualified_name}",
                        db_cls.name,
                        "class",
                        f"class:{target_cls.qualified_name}",
                        target_cls.name,
                        "inherits",
                        db_cls.file_path,
                        db_cls.line_number,
                    )

        # 3. Function containment & call graph resolution
        for db_fn, mod, calls in parsed_functions_meta:
            if db_fn.class_id:
                parent_qname = db_fn.qualified_name.rsplit(".", 1)[0]
                _add_dep(
                    "class",
                    f"class:{parent_qname}",
                    parent_qname.split(".")[-1],
                    "function",
                    f"function:{db_fn.qualified_name}",
                    db_fn.name,
                    "contains",
                    db_fn.file_path,
                    db_fn.line_number,
                )
            else:
                _add_dep(
                    "module",
                    f"module:{mod.name}",
                    mod.name,
                    "function",
                    f"function:{db_fn.qualified_name}",
                    db_fn.name,
                    "contains",
                    db_fn.file_path,
                    db_fn.line_number,
                )

            for call_expr in calls:
                short_call = call_expr.split(".")[-1]
                target_fn: CodeFunction | None = None

                # Exact qualified match inside same module
                same_mod_qname = f"{mod.name}.{short_call}"
                if same_mod_qname in func_by_qname:
                    target_fn = func_by_qname[same_mod_qname]
                elif call_expr in func_by_qname:
                    target_fn = func_by_qname[call_expr]
                else:
                    # Try matching against imported modules or unique project function name
                    candidates = funcs_by_short_name.get(short_call, [])
                    if len(candidates) == 1:
                        target_fn = candidates[0]
                    elif len(candidates) > 1:
                        for cand in candidates:
                            cand_mod = cand.qualified_name.split(".")[0]
                            if any(cand_mod in imp or imp.endswith(cand_mod) for imp in mod.imports):
                                target_fn = cand
                                break
                            if cand.file_path == db_fn.file_path:
                                target_fn = cand
                                break

                if target_fn:
                    _add_dep(
                        "function",
                        f"function:{db_fn.qualified_name}",
                        db_fn.name,
                        "function",
                        f"function:{target_fn.qualified_name}",
                        target_fn.name,
                        "calls",
                        db_fn.file_path,
                        db_fn.line_number,
                        is_external=False,
                    )

        run.analyzed_files = analyzed_count
        run.total_modules = len(module_by_name)
        run.total_classes = total_classes
        run.total_functions = total_functions
        run.total_dependencies = total_deps
        run.total_diagnostics = len(all_diagnostics)
        run.avg_complexity = round(sum(complexity_values) / len(complexity_values), 2) if complexity_values else 0.0
        run.max_complexity = max(complexity_values) if complexity_values else 0
        run.status = "completed"
        run.completed_at = datetime.now(timezone.utc)
        project.latest_analysis_status = "completed"
        db.commit()
        db.refresh(run)
        return run
    except Exception as exc:
        run.status = "failed"
        run.error_message = str(exc)
        run.completed_at = datetime.now(timezone.utc)
        project.latest_analysis_status = "failed"
        db.commit()
        db.refresh(run)
        raise

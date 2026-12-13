from __future__ import annotations

from collections import deque
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import CodeClass, CodeFunction, Dependency, Module, ProjectFile
from app.services.analysis_service import get_latest_analysis
from app.services.project_service import get_project_or_404


def analyze_change_ripple(
    db: Session,
    project_id: int,
    component_key: str,
    max_depth: int = 4,
) -> dict[str, Any]:
    get_project_or_404(db, project_id)
    run = get_latest_analysis(db, project_id)
    if not run:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No analysis run found. Run codebase analysis first.",
        )

    modules = list(db.scalars(select(Module).where(Module.analysis_run_id == run.id)).all())
    classes = list(db.scalars(select(CodeClass).where(CodeClass.analysis_run_id == run.id)).all())
    functions = list(db.scalars(select(CodeFunction).where(CodeFunction.analysis_run_id == run.id)).all())
    deps = list(db.scalars(select(Dependency).where(Dependency.analysis_run_id == run.id)).all())
    files = list(db.scalars(select(ProjectFile).where(ProjectFile.project_id == project_id)).all())

    meta_by_key: dict[str, dict[str, Any]] = {}
    for m in modules:
        k = f"module:{m.name}"
        meta_by_key[k] = {
            "key": k,
            "type": "module",
            "label": m.name,
            "file_path": m.file_path,
            "line_number": 1,
        }
    for c in classes:
        k = f"class:{c.qualified_name}"
        meta_by_key[k] = {
            "key": k,
            "type": "class",
            "label": c.name,
            "qualified_name": c.qualified_name,
            "file_path": c.file_path,
            "line_number": c.line_number,
        }
    for f in functions:
        k = f"function:{f.qualified_name}"
        meta_by_key[k] = {
            "key": k,
            "type": "function",
            "label": f.name,
            "qualified_name": f.qualified_name,
            "file_path": f.file_path,
            "line_number": f.line_number,
        }

    if component_key not in meta_by_key:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Component '{component_key}' not found in latest analysis.",
        )

    # Reverse adjacency: target_key -> list of (source_key, relation_type)
    # Note: 'contains' goes container -> child; for ripple, if a child changes, its parent module/class may also be impacted,
    # while callers/importers/subclasses depend on the target.
    dependents_adj: dict[str, list[tuple[str, str]]] = {}
    for d in deps:
        if d.is_external:
            continue
        if d.relation_type in ("calls", "imports", "inherits"):
            dependents_adj.setdefault(d.target_key, []).append((d.source_key, d.relation_type))

    # Also bridge function -> enclosing module/class so module imports of that module propagate ripple
    selected_meta = meta_by_key[component_key]
    seed_keys = [component_key]
    if selected_meta["type"] == "function":
        for m in modules:
            if m.file_path == selected_meta["file_path"]:
                mod_key = f"module:{m.name}"
                dependents_adj.setdefault(component_key, []).append((mod_key, "belongs_to_module"))
                break

    visited: dict[str, int] = {component_key: 0}
    queue: deque[tuple[str, int]] = deque([(k, 0) for k in seed_keys])
    ripple_edges: list[dict[str, Any]] = []
    seen_edge_ids: set[tuple[str, str, str]] = set()

    while queue:
        curr, depth = queue.popleft()
        if depth >= max_depth:
            continue
        for src_key, rel in dependents_adj.get(curr, []):
            sig = (curr, src_key, rel)
            if sig not in seen_edge_ids:
                seen_edge_ids.add(sig)
                ripple_edges.append(
                    {
                        "id": f"ripple:{curr}->{src_key}:{rel}",
                        "source": curr,
                        "target": src_key,
                        "relation_type": rel,
                        "is_external": False,
                    }
                )
            if src_key not in visited:
                visited[src_key] = depth + 1
                queue.append((src_key, depth + 1))

    direct_dependents: list[dict[str, Any]] = []
    indirect_dependents: list[dict[str, Any]] = []
    affected_files_set: set[str] = {selected_meta["file_path"]}
    affected_functions_set: set[str] = set()

    for key, depth in visited.items():
        if depth == 0:
            continue
        info = dict(meta_by_key.get(key, {"key": key, "type": "unknown", "label": key, "file_path": ""}))
        info["depth"] = depth
        if info.get("file_path"):
            affected_files_set.add(info["file_path"])
        if info.get("type") == "function":
            affected_functions_set.add(info.get("qualified_name") or info["label"])
        if depth == 1:
            direct_dependents.append(info)
        else:
            indirect_dependents.append(info)

    # Recommend relevant tests from test files importing or naming affected modules/functions
    test_files = [f for f in files if f.is_test]
    recommended_tests: list[dict[str, Any]] = []
    mod_by_file = {m.file_path: m for m in modules}
    affected_module_names = {
        mod_by_file[fp].name for fp in affected_files_set if fp in mod_by_file
    }
    short_names = {n.split(".")[-1].lower() for n in affected_module_names}
    short_names.add(selected_meta["label"].lower())

    for tf in test_files:
        t_mod = mod_by_file.get(tf.relative_path)
        reasons: list[str] = []
        if t_mod:
            for imp in t_mod.imports:
                if any(am == imp or am.endswith(f".{imp}") or imp.endswith(f".{am}") or imp in am for am in affected_module_names):
                    reasons.append(f"Imports affected module '{imp}'")
            # Check direct function calls from test module
            t_funcs = [fn for fn in functions if fn.file_path == tf.relative_path]
            for fn in t_funcs:
                for call in fn.calls:
                    if call.split(".")[-1].lower() in short_names:
                        reasons.append(f"Test '{fn.name}' calls '{call}'")
                        break
        if any(sn in tf.filename.lower() for sn in short_names if len(sn) > 2):
            reasons.append("Test filename matches affected component")

        if reasons:
            recommended_tests.append(
                {
                    "file_path": tf.relative_path,
                    "reasons": list(dict.fromkeys(reasons)),
                }
            )

    # Build graph nodes
    graph_nodes: list[dict[str, Any]] = []
    for key, depth in visited.items():
        info = meta_by_key.get(key, {"key": key, "type": "unknown", "label": key, "file_path": ""})
        role = "selected" if depth == 0 else ("direct" if depth == 1 else "indirect")
        graph_nodes.append(
            {
                "id": key,
                "type": role,
                "label": info["label"],
                "data": {**info, "role": role, "depth": depth},
            }
        )

    for idx, rt in enumerate(recommended_tests):
        tid = f"test:{rt['file_path']}"
        graph_nodes.append(
            {
                "id": tid,
                "type": "test_recommendation",
                "label": rt["file_path"],
                "data": {"key": tid, "role": "test_recommendation", "reasons": rt["reasons"], "file_path": rt["file_path"]},
            }
        )
        ripple_edges.append(
            {
                "id": f"ripple_test:{idx}",
                "source": component_key,
                "target": tid,
                "relation_type": "recommended_test",
                "is_external": False,
            }
        )

    return {
        "selected_component": selected_meta,
        "direct_dependents": direct_dependents,
        "indirect_dependents": indirect_dependents,
        "affected_files": sorted(affected_files_set),
        "affected_functions": sorted(affected_functions_set),
        "recommended_tests": recommended_tests,
        "graph_nodes": graph_nodes,
        "graph_edges": ripple_edges,
        "disclaimer": "Impact predictions represent potential effects derived from statically extracted calls, imports, and inheritance edges. They do not guarantee runtime breakage.",
    }

from __future__ import annotations

import hashlib
import os
from pathlib import Path, PurePosixPath
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import ProjectSnapshot, SnapshotChange
from app.services.analysis_service import _path_to_module_name
from app.services.analyzer_java import analyze_java_file
from app.services.analyzer_python import analyze_python_file
from app.services.project_service import _should_ignore_parts, detect_language, get_project_or_404


def _build_snapshot_manifest(root_dir: Path) -> dict[str, Any]:
    settings = get_settings()
    files_map: dict[str, dict[str, Any]] = {}
    classes_map: dict[str, dict[str, Any]] = {}
    functions_map: dict[str, dict[str, Any]] = {}
    dependencies_list: list[dict[str, str]] = []
    seen_deps: set[tuple[str, str, str]] = set()
    modules_by_name: dict[str, str] = {}
    module_imports: dict[str, list[str]] = {}

    for root, dirs, files in os.walk(root_dir):
        dirs[:] = [d for d in dirs if d not in settings.ignored_dirs and not d.startswith(".")]
        for fname in sorted(files):
            full = Path(root) / fname
            rel = full.relative_to(root_dir).as_posix()
            if _should_ignore_parts(tuple(PurePosixPath(rel).parts)):
                continue
            data = full.read_bytes()
            text = data.decode("utf-8", errors="replace")
            lang = detect_language(full)
            sha = hashlib.sha256(data).hexdigest()
            files_map[rel] = {
                "sha256": sha,
                "line_count": len(text.splitlines()),
                "size_bytes": len(data),
                "language": lang,
            }

            if lang not in ("python", "java"):
                continue

            mod_name = _path_to_module_name(rel, lang)
            res = analyze_python_file(rel, mod_name, text) if lang == "python" else analyze_java_file(rel, mod_name, text)
            modules_by_name[mod_name] = rel
            module_imports[mod_name] = res.imports

            for cls in res.classes:
                classes_map[cls.qualified_name] = {
                    "name": cls.name,
                    "qualified_name": cls.qualified_name,
                    "file_path": rel,
                    "line_number": cls.line_number,
                }

            for fn in res.functions:
                functions_map[fn.qualified_name] = {
                    "name": fn.name,
                    "qualified_name": fn.qualified_name,
                    "file_path": rel,
                    "line_number": fn.line_number,
                    "complexity": fn.complexity,
                }
                for call in fn.calls:
                    sig = (fn.qualified_name, call, "calls")
                    if sig not in seen_deps:
                        seen_deps.add(sig)
                        dependencies_list.append({"source": fn.qualified_name, "target": call, "relation": "calls"})

    for mod_name, imps in module_imports.items():
        for imp in imps:
            sig = (mod_name, imp, "imports")
            if sig not in seen_deps:
                seen_deps.add(sig)
                dependencies_list.append({"source": mod_name, "target": imp, "relation": "imports"})

    return {
        "files": files_map,
        "classes": classes_map,
        "functions": functions_map,
        "dependencies": dependencies_list,
    }


def create_snapshot(
    db: Session,
    project_id: int,
    label: str,
    description: str = "",
    source_state: str = "working_copy",
) -> ProjectSnapshot:
    project = get_project_or_404(db, project_id)
    target_dir = Path(project.root_path if source_state == "original" else project.working_copy_path)
    if not target_dir.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project directory not found")

    manifest = _build_snapshot_manifest(target_dir)
    snap = ProjectSnapshot(
        project_id=project.id,
        label=label.strip(),
        description=description.strip(),
        source_state=source_state,
        manifest=manifest,
    )
    db.add(snap)
    db.commit()
    db.refresh(snap)
    return snap


def list_snapshots(db: Session, project_id: int) -> list[ProjectSnapshot]:
    get_project_or_404(db, project_id)
    return list(
        db.scalars(
            select(ProjectSnapshot)
            .where(ProjectSnapshot.project_id == project_id)
            .order_by(ProjectSnapshot.id.desc())
        ).all()
    )


def compare_snapshots(
    db: Session,
    project_id: int,
    base_snapshot_id: int,
    target_snapshot_id: int,
) -> SnapshotChange:
    get_project_or_404(db, project_id)
    base = db.get(ProjectSnapshot, base_snapshot_id)
    target = db.get(ProjectSnapshot, target_snapshot_id)
    if not base or base.project_id != project_id or not target or target.project_id != project_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="One or both snapshots not found")

    bm = base.manifest
    tm = target.manifest

    b_files = bm.get("files", {})
    t_files = tm.get("files", {})
    added_files = sorted(set(t_files) - set(b_files))
    removed_files = sorted(set(b_files) - set(t_files))
    modified_files = sorted(
        f for f in (set(b_files) & set(t_files)) if b_files[f].get("sha256") != t_files[f].get("sha256")
    )

    b_classes = bm.get("classes", {})
    t_classes = tm.get("classes", {})
    added_classes = [t_classes[k] for k in sorted(set(t_classes) - set(b_classes))]
    removed_classes = [b_classes[k] for k in sorted(set(b_classes) - set(t_classes))]

    b_funcs = bm.get("functions", {})
    t_funcs = tm.get("functions", {})
    added_functions = [t_funcs[k] for k in sorted(set(t_funcs) - set(b_funcs))]
    removed_functions = [b_funcs[k] for k in sorted(set(b_funcs) - set(t_funcs))]

    b_deps = {(d["source"], d["target"], d["relation"]) for d in bm.get("dependencies", [])}
    t_deps = {(d["source"], d["target"], d["relation"]) for d in tm.get("dependencies", [])}
    added_deps = [{"source": s, "target": t, "relation": r} for (s, t, r) in sorted(t_deps - b_deps)]
    removed_deps = [{"source": s, "target": t, "relation": r} for (s, t, r) in sorted(b_deps - t_deps)]

    # Build a visual architectural diff graph (nodes & edges annotated with change_status)
    diff_nodes: list[dict[str, Any]] = []
    diff_edges: list[dict[str, Any]] = []
    seen_nodes: set[str] = set()

    def _add_node(nid: str, change_status: str, label: str, ntype: str) -> None:
        if nid not in seen_nodes:
            seen_nodes.add(nid)
            diff_nodes.append({"id": nid, "type": change_status, "label": label, "data": {"entity_type": ntype, "status": change_status}})

    for f in added_files:
        _add_node(f"file:{f}", "added", f, "file")
    for f in removed_files:
        _add_node(f"file:{f}", "removed", f, "file")
    for f in modified_files:
        _add_node(f"file:{f}", "modified", f, "file")

    for fn in added_functions:
        _add_node(f"fn:{fn['qualified_name']}", "added", fn["name"], "function")
        if f"file:{fn['file_path']}" in seen_nodes:
            diff_edges.append({"id": f"e_add_{fn['qualified_name']}", "source": f"file:{fn['file_path']}", "target": f"fn:{fn['qualified_name']}", "relation_type": "added_symbol"})
    for fn in removed_functions:
        _add_node(f"fn:{fn['qualified_name']}", "removed", fn["name"], "function")
        if f"file:{fn['file_path']}" in seen_nodes:
            diff_edges.append({"id": f"e_rem_{fn['qualified_name']}", "source": f"file:{fn['file_path']}", "target": f"fn:{fn['qualified_name']}", "relation_type": "removed_symbol"})

    for idx, d in enumerate(added_deps[:20]):
        _add_node(f"dep:{d['source']}", "modified", d["source"].split(".")[-1], "symbol")
        _add_node(f"dep:{d['target']}", "added", d["target"].split(".")[-1], "symbol")
        diff_edges.append({"id": f"dep_add_{idx}", "source": f"dep:{d['source']}", "target": f"dep:{d['target']}", "relation_type": f"+{d['relation']}"})

    for idx, d in enumerate(removed_deps[:20]):
        _add_node(f"dep:{d['source']}", "modified", d["source"].split(".")[-1], "symbol")
        _add_node(f"dep:{d['target']}", "removed", d["target"].split(".")[-1], "symbol")
        diff_edges.append({"id": f"dep_rem_{idx}", "source": f"dep:{d['source']}", "target": f"dep:{d['target']}", "relation_type": f"-{d['relation']}"})

    summary = {
        "base_label": base.label,
        "target_label": target.label,
        "added_files_count": len(added_files),
        "removed_files_count": len(removed_files),
        "modified_files_count": len(modified_files),
        "added_classes_count": len(added_classes),
        "removed_classes_count": len(removed_classes),
        "added_functions_count": len(added_functions),
        "removed_functions_count": len(removed_functions),
        "added_dependencies_count": len(added_deps),
        "removed_dependencies_count": len(removed_deps),
    }

    details = {
        "added_files": added_files,
        "removed_files": removed_files,
        "modified_files": modified_files,
        "added_classes": added_classes,
        "removed_classes": removed_classes,
        "added_functions": added_functions,
        "removed_functions": removed_functions,
        "added_dependencies": added_deps,
        "removed_dependencies": removed_deps,
        "graph_nodes": diff_nodes,
        "graph_edges": diff_edges,
    }

    comp = SnapshotChange(
        project_id=project_id,
        base_snapshot_id=base_snapshot_id,
        target_snapshot_id=target_snapshot_id,
        summary=summary,
        details=details,
    )
    db.add(comp)
    db.commit()
    db.refresh(comp)
    return comp

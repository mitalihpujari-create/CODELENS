from __future__ import annotations

from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import CodeClass, CodeFunction, Dependency, Module
from app.services.analysis_service import get_latest_analysis
from app.services.project_service import get_project_or_404


def get_architecture_graph(
    db: Session,
    project_id: int,
    include_external: bool = False,
    node_types: set[str] | None = None,
) -> dict[str, Any]:
    get_project_or_404(db, project_id)
    run = get_latest_analysis(db, project_id)
    if not run:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No analysis run found for this project. Trigger analysis first.",
        )

    modules = list(db.scalars(select(Module).where(Module.analysis_run_id == run.id)).all())
    classes = list(db.scalars(select(CodeClass).where(CodeClass.analysis_run_id == run.id)).all())
    functions = list(db.scalars(select(CodeFunction).where(CodeFunction.analysis_run_id == run.id)).all())
    deps = list(db.scalars(select(Dependency).where(Dependency.analysis_run_id == run.id)).all())

    nodes: list[dict[str, Any]] = []
    node_ids: set[str] = set()

    if not node_types or "module" in node_types:
        for m in modules:
            nid = f"module:{m.name}"
            node_ids.add(nid)
            nodes.append(
                {
                    "id": nid,
                    "type": "module",
                    "label": m.name,
                    "data": {
                        "key": nid,
                        "entity_type": "module",
                        "name": m.name,
                        "file_path": m.file_path,
                        "language": m.language,
                        "line_count": m.line_count,
                        "imports": m.imports,
                        "complexity_sum": m.complexity_sum,
                    },
                }
            )

    if not node_types or "class" in node_types:
        for c in classes:
            nid = f"class:{c.qualified_name}"
            node_ids.add(nid)
            nodes.append(
                {
                    "id": nid,
                    "type": "class",
                    "label": c.name,
                    "data": {
                        "key": nid,
                        "entity_type": "class",
                        "name": c.name,
                        "qualified_name": c.qualified_name,
                        "file_path": c.file_path,
                        "line_number": c.line_number,
                        "bases": c.bases,
                        "docstring": c.docstring,
                    },
                }
            )

    if not node_types or "function" in node_types:
        for f in functions:
            nid = f"function:{f.qualified_name}"
            node_ids.add(nid)
            nodes.append(
                {
                    "id": nid,
                    "type": "function",
                    "label": f.name,
                    "data": {
                        "key": nid,
                        "entity_type": "function",
                        "name": f.name,
                        "qualified_name": f.qualified_name,
                        "file_path": f.file_path,
                        "line_number": f.line_number,
                        "end_line": f.end_line,
                        "parameters": f.parameters,
                        "calls": f.calls,
                        "complexity": f.complexity,
                        "is_method": f.is_method,
                    },
                }
            )

    edges: list[dict[str, Any]] = []
    for d in deps:
        if d.is_external and not include_external:
            continue
        if d.is_external and d.target_key not in node_ids and (not node_types or "external" in node_types):
            node_ids.add(d.target_key)
            nodes.append(
                {
                    "id": d.target_key,
                    "type": "external",
                    "label": d.target_label,
                    "data": {
                        "key": d.target_key,
                        "entity_type": "external",
                        "name": d.target_label,
                    },
                }
            )
        if d.source_key in node_ids and d.target_key in node_ids:
            edges.append(
                {
                    "id": f"edge:{d.id}",
                    "source": d.source_key,
                    "target": d.target_key,
                    "relation_type": d.relation_type,
                    "is_external": d.is_external,
                }
            )

    return {
        "analysis_run_id": run.id,
        "nodes": nodes,
        "edges": edges,
    }


def get_component_details(db: Session, project_id: int, component_key: str) -> dict[str, Any]:
    run = get_latest_analysis(db, project_id)
    if not run:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No analysis found")

    deps = list(db.scalars(select(Dependency).where(Dependency.analysis_run_id == run.id)).all())
    outgoing = [d for d in deps if d.source_key == component_key]
    incoming = [d for d in deps if d.target_key == component_key]

    if component_key.startswith("function:"):
        qname = component_key[len("function:") :]
        fn = db.scalar(
            select(CodeFunction).where(
                CodeFunction.analysis_run_id == run.id,
                CodeFunction.qualified_name == qname,
            )
        )
        if not fn:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Function not found")
        mod = db.get(Module, fn.module_id) if fn.module_id else None
        return {
            "key": component_key,
            "entity_type": "function",
            "name": fn.name,
            "qualified_name": fn.qualified_name,
            "file_path": fn.file_path,
            "line_number": fn.line_number,
            "end_line": fn.end_line,
            "parameters": fn.parameters,
            "complexity": fn.complexity,
            "docstring": fn.docstring,
            "calls": [d.target_label for d in outgoing if d.relation_type == "calls"] or fn.calls,
            "module_dependencies": mod.imports if mod else [],
            "called_by": [
                {"key": d.source_key, "label": d.source_label, "file_path": d.file_path, "line_number": d.line_number}
                for d in incoming
                if d.relation_type == "calls"
            ],
        }

    if component_key.startswith("class:"):
        qname = component_key[len("class:") :]
        cls = db.scalar(
            select(CodeClass).where(
                CodeClass.analysis_run_id == run.id,
                CodeClass.qualified_name == qname,
            )
        )
        if not cls:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Class not found")
        methods = list(
            db.scalars(
                select(CodeFunction).where(
                    CodeFunction.analysis_run_id == run.id,
                    CodeFunction.class_id == cls.id,
                )
            ).all()
        )
        return {
            "key": component_key,
            "entity_type": "class",
            "name": cls.name,
            "qualified_name": cls.qualified_name,
            "file_path": cls.file_path,
            "line_number": cls.line_number,
            "bases": cls.bases,
            "docstring": cls.docstring,
            "methods": [m.name for m in methods],
            "dependents": [{"key": d.source_key, "label": d.source_label, "relation": d.relation_type} for d in incoming],
        }

    if component_key.startswith("module:"):
        mname = component_key[len("module:") :]
        mod = db.scalar(
            select(Module).where(
                Module.analysis_run_id == run.id,
                Module.name == mname,
            )
        )
        if not mod:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Module not found")
        return {
            "key": component_key,
            "entity_type": "module",
            "name": mod.name,
            "file_path": mod.file_path,
            "language": mod.language,
            "line_count": mod.line_count,
            "imports": mod.imports,
            "complexity_sum": mod.complexity_sum,
            "dependents": [{"key": d.source_key, "label": d.source_label, "relation": d.relation_type} for d in incoming],
        }

    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Unknown component key")

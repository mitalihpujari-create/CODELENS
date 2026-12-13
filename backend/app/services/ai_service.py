from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import httpx
from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import (
    ChatMessage,
    ChatSession,
    CodeClass,
    CodeFunction,
    Dependency,
    Diagnostic,
    ExecutionRun,
    Module,
    ProjectFile,
)
from app.services.analysis_service import get_latest_analysis
from app.services.project_service import get_project_or_404


def _tokenize_query(question: str) -> list[str]:
    tokens = re.findall(r"[A-Za-z_][A-Za-z0-9_]{1,}", question.lower())
    stop = {
        "the", "is", "are", "was", "what", "where", "which", "how", "does", "do",
        "this", "that", "with", "from", "about", "explain", "show", "find", "in",
        "on", "to", "for", "of", "and", "or", "can", "may", "be", "affected", "by",
        "change", "file", "files", "function", "class", "code", "application",
    }
    return [t for t in tokens if t not in stop]


def _retrieve_project_context(db: Session, project_id: int, question: str) -> dict[str, Any]:
    project = get_project_or_404(db, project_id)
    work_dir = Path(project.working_copy_path)
    run = get_latest_analysis(db, project_id)
    files = list(db.scalars(select(ProjectFile).where(ProjectFile.project_id == project_id)).all())

    keywords = _tokenize_query(question)
    q_lower = question.lower()

    modules = list(db.scalars(select(Module).where(Module.analysis_run_id == run.id)).all()) if run else []
    classes = list(db.scalars(select(CodeClass).where(CodeClass.analysis_run_id == run.id)).all()) if run else []
    functions = list(db.scalars(select(CodeFunction).where(CodeFunction.analysis_run_id == run.id)).all()) if run else []
    deps = list(db.scalars(select(Dependency).where(Dependency.analysis_run_id == run.id)).all()) if run else []
    diags = list(db.scalars(select(Diagnostic).where(Diagnostic.analysis_run_id == run.id)).all()) if run else []
    last_exec = db.scalar(
        select(ExecutionRun).where(ExecutionRun.project_id == project_id).order_by(ExecutionRun.id.desc())
    )

    # Score files by relevance to question
    scored_files: list[tuple[int, ProjectFile, str, list[tuple[int, str]]]] = []
    for pf in files:
        if pf.language not in ("python", "java", "markdown", "json", "text"):
            continue
        fp = work_dir / pf.relative_path
        if not fp.exists():
            continue
        text = fp.read_text(encoding="utf-8", errors="replace")
        lines = text.splitlines()
        score = 0
        matched_lines: list[tuple[int, str]] = []

        if pf.relative_path.lower() in q_lower or pf.filename.lower() in q_lower:
            score += 20
        if ("start" in q_lower or "entry" in q_lower or "main" in q_lower) and (
            '__name__ == "__main__"' in text or "__name__ == '__main__'" in text or "public static void main" in text
        ):
            score += 15

        for kw in keywords:
            if kw in pf.relative_path.lower():
                score += 6
            for idx, line in enumerate(lines, start=1):
                if kw in line.lower():
                    score += 2
                    if len(matched_lines) < 5:
                        matched_lines.append((idx, line.strip()))

        if score > 0:
            scored_files.append((score, pf, text, matched_lines))

    scored_files.sort(key=lambda x: x[0], reverse=True)
    top_files = scored_files[:4]

    matched_functions = [
        fn for fn in functions if any(kw in fn.name.lower() or kw in fn.qualified_name.lower() for kw in keywords)
    ][:8]
    matched_classes = [
        c for c in classes if any(kw in c.name.lower() or kw in c.qualified_name.lower() for kw in keywords)
    ][:6]

    citations: list[dict[str, Any]] = []
    seen_cite: set[tuple[str, int]] = set()

    def _add_cite(file_path: str, line: int, label: str, snippet: str = "") -> None:
        key = (file_path, line)
        if key not in seen_cite:
            seen_cite.add(key)
            citations.append(
                {
                    "file_path": file_path,
                    "line_number": line,
                    "label": label,
                    "snippet": snippet[:140],
                }
            )

    for fn in matched_functions:
        _add_cite(fn.file_path, fn.line_number, f"function {fn.qualified_name}")
    for cls in matched_classes:
        _add_cite(cls.file_path, cls.line_number, f"class {cls.qualified_name}")
    for _, pf, _, mlines in top_files:
        if mlines:
            for ln, snip in mlines[:2]:
                _add_cite(pf.relative_path, ln, pf.relative_path, snip)
        else:
            _add_cite(pf.relative_path, 1, pf.relative_path)

    return {
        "project": project,
        "run": run,
        "files": files,
        "modules": modules,
        "classes": classes,
        "functions": functions,
        "deps": deps,
        "diags": diags,
        "last_exec": last_exec,
        "top_files": top_files,
        "matched_functions": matched_functions,
        "matched_classes": matched_classes,
        "citations": citations,
        "keywords": keywords,
    }


def _build_local_grounded_answer(question: str, ctx: dict[str, Any]) -> tuple[str, bool]:
    q_lower = question.lower()
    run = ctx["run"]
    files: list[ProjectFile] = ctx["files"]
    functions: list[CodeFunction] = ctx["functions"]
    classes: list[CodeClass] = ctx["classes"]
    deps: list[Dependency] = ctx["deps"]
    diags: list[Diagnostic] = ctx["diags"]
    last_exec: ExecutionRun | None = ctx["last_exec"]
    top_files = ctx["top_files"]
    matched_functions: list[CodeFunction] = ctx["matched_functions"]
    matched_classes: list[CodeClass] = ctx["matched_classes"]
    citations: list[dict[str, Any]] = ctx["citations"]

    if not files:
        return (
            "No source files have been uploaded to this project yet. Upload a repository ZIP first so I can inspect real files and symbols.",
            True,
        )

    sections: list[str] = []
    limited = len(top_files) == 0 and not matched_functions and not matched_classes

    # 1. Entry point questions
    if any(w in q_lower for w in ("start", "entry", "entrypoint", "main", "boot")):
        entry_hits: list[str] = []
        work_dir = Path(ctx["project"].working_copy_path)
        for pf in files:
            fp = work_dir / pf.relative_path
            if not fp.exists():
                continue
            lines = fp.read_text(encoding="utf-8", errors="replace").splitlines()
            for idx, line in enumerate(lines, start=1):
                if '__name__ == "__main__"' in line or "__name__ == '__main__'" in line or "public static void main" in line:
                    entry_hits.append(f"- `{pf.relative_path}:{idx}` — `{line.strip()}`")
                    citations.append({"file_path": pf.relative_path, "line_number": idx, "label": "Entry point", "snippet": line.strip()})
        for fn in functions:
            if fn.name == "main":
                entry_hits.append(f"- Function `{fn.qualified_name}` defined at `{fn.file_path}:{fn.line_number}` (calls: {', '.join(fn.calls) or 'none'})")
        if entry_hits:
            sections.append("**Detected Application Entry Points:**\n" + "\n".join(dict.fromkeys(entry_hits)))
            limited = False

    # 2. Error / Bug / Diagnostic questions
    if any(w in q_lower for w in ("error", "bug", "exception", "fail", "diagnostic", "issue", "broken", "fix")):
        diag_lines = [
            f"- `[{d.severity.upper()}]` `{d.file_path}:{d.line_number}` ({d.category}): {d.message}"
            for d in diags[:8]
        ]
        if diag_lines:
            sections.append("**Detected Static Diagnostics:**\n" + "\n".join(diag_lines))
            for d in diags[:4]:
                citations.append({"file_path": d.file_path, "line_number": d.line_number, "label": d.category, "snippet": d.original_code.strip()})
            limited = False
        if last_exec and last_exec.exception_type:
            sections.append(
                f"**Latest Bug Journey Exception:**\n- `{last_exec.exception_type}: {last_exec.exception_message}` at `{last_exec.error_file}:{last_exec.error_line}` (run on `{last_exec.file_path}`)"
            )
            limited = False

    # 3. Dependency / Impact / Dependents questions
    if any(w in q_lower for w in ("depend", "caller", "call", "affect", "impact", "ripple", "use", "used")):
        dep_lines: list[str] = []
        target_names = {fn.qualified_name for fn in matched_functions} | {c.qualified_name for c in matched_classes}
        target_short = {fn.name for fn in matched_functions} | {c.name for c in matched_classes} | set(ctx["keywords"])
        for d in deps:
            if d.is_external:
                continue
            if (
                any(tn in d.target_key or tn in d.source_key for tn in target_names)
                or d.target_label.lower() in target_short
                or d.source_label.lower() in target_short
            ):
                dep_lines.append(f"- `{d.source_label}` --[{d.relation_type}]--> `{d.target_label}` (`{d.file_path}`)")
        if dep_lines:
            sections.append("**Extracted Dependency Relationships:**\n" + "\n".join(list(dict.fromkeys(dep_lines))[:12]))
            limited = False

    # 4. Function & Class details
    if matched_functions:
        fn_lines = []
        for fn in matched_functions[:5]:
            doc = f" — {fn.docstring.splitlines()[0]}" if fn.docstring else ""
            fn_lines.append(
                f"- `{fn.qualified_name}({', '.join(fn.parameters)})` at `{fn.file_path}:{fn.line_number}`-{fn.end_line} (CC={fn.complexity}, calls: {', '.join(fn.calls) or 'none'}){doc}"
            )
        sections.append("**Matching Functions:**\n" + "\n".join(fn_lines))
        limited = False

    if matched_classes:
        cls_lines = [
            f"- `{c.qualified_name}` at `{c.file_path}:{c.line_number}` (bases: {', '.join(c.bases) or 'object'})"
            for c in matched_classes[:4]
        ]
        sections.append("**Matching Classes:**\n" + "\n".join(cls_lines))
        limited = False

    # 5. Retrieved source snippets
    if top_files:
        file_notes: list[str] = []
        for _, pf, _, mlines in top_files[:3]:
            if mlines:
                snips = "; ".join(f"L{ln}: `{txt[:90]}`" for ln, txt in mlines[:3])
                file_notes.append(f"- `{pf.relative_path}` ({pf.language}, {pf.line_count} lines): {snips}")
            else:
                file_notes.append(f"- `{pf.relative_path}` ({pf.language}, {pf.line_count} lines)")
        sections.append("**Retrieved Source Files:**\n" + "\n".join(file_notes))

    if not sections:
        overview = (
            f"I inspected the indexed files for **{ctx['project'].name}** ({len(files)} files"
            + (f", {run.total_functions} functions, {run.total_classes} classes, {run.total_dependencies} dependencies" if run else "")
            + "), but found no strong keyword/symbol match for your specific phrasing.\n\n"
            "Try referencing a specific filename, function name, or class name (for example: "
            + ", ".join(f"`{f.relative_path}`" for f in files[:5])
            + ")."
        )
        return overview, True

    header = (
        "_Response generated using CODELENS local AST + source retrieval (no external LLM API key configured). "
        "All referenced files, lines, and symbols come directly from the uploaded workspace._\n\n"
    )
    return header + "\n\n".join(sections), limited


def _call_external_llm(question: str, ctx: dict[str, Any], history: list[ChatMessage]) -> tuple[str, str] | None:
    settings = get_settings()
    ai_status = settings.resolve_ai_status()
    if not ai_status["configured"]:
        return None

    # Construct grounded context strictly from retrieved files & analysis tables
    context_blocks: list[str] = [
        f"Project: {ctx['project'].name} ({ctx['project'].file_count} files)",
    ]
    if ctx["run"]:
        r = ctx["run"]
        context_blocks.append(
            f"Analysis summary: {r.analyzed_files} analyzed files, {r.total_classes} classes, {r.total_functions} functions, {r.total_dependencies} dependencies, {r.total_diagnostics} diagnostics."
        )
    if ctx["matched_functions"]:
        context_blocks.append(
            "Functions:\n"
            + "\n".join(
                f"- {fn.qualified_name}({', '.join(fn.parameters)}) at {fn.file_path}:{fn.line_number} calls={fn.calls}"
                for fn in ctx["matched_functions"][:8]
            )
        )
    if ctx["diags"]:
        context_blocks.append(
            "Diagnostics:\n"
            + "\n".join(
                f"- [{d.severity}] {d.file_path}:{d.line_number} {d.category}: {d.message}"
                for d in ctx["diags"][:8]
            )
        )
    for _, pf, text, _ in ctx["top_files"][:3]:
        numbered = "\n".join(f"{i}: {ln}" for i, ln in enumerate(text.splitlines()[:120], start=1))
        context_blocks.append(f"File {pf.relative_path}:\n```\n{numbered}\n```")

    system_prompt = (
        "You are CODELENS AI Code Assistant. Answer strictly based on the provided retrieved repository context. "
        "Always include exact file paths and line numbers from the context. Never invent file paths, functions, or execution results. "
        "If the retrieved files do not contain enough information, explicitly state that limitation."
    )
    grounded_context = "\n\n".join(context_blocks)

    try:
        if ai_status["active_provider"] == "gemini" and settings.gemini_api_key:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{settings.gemini_model}:generateContent"
            resp = httpx.post(
                url,
                params={"key": settings.gemini_api_key},
                json={
                    "system_instruction": {"parts": [{"text": system_prompt}]},
                    "contents": [
                        {
                            "role": "user",
                            "parts": [{"text": f"Retrieved Repository Context:\n{grounded_context}\n\nQuestion: {question}"}],
                        }
                    ],
                },
                timeout=20.0,
            )
            resp.raise_for_status()
            data = resp.json()
            text = data["candidates"][0]["content"]["parts"][0]["text"]
            return text, "gemini"

        if ai_status["active_provider"] == "openai" and settings.openai_api_key:
            msgs = [{"role": "system", "content": system_prompt}]
            for m in history[-4:]:
                msgs.append({"role": m.role, "content": m.content})
            msgs.append(
                {
                    "role": "user",
                    "content": f"Retrieved Repository Context:\n{grounded_context}\n\nQuestion: {question}",
                }
            )
            resp = httpx.post(
                f"{settings.openai_base_url.rstrip('/')}/chat/completions",
                headers={"Authorization": f"Bearer {settings.openai_api_key}"},
                json={"model": settings.openai_model, "messages": msgs, "temperature": 0.2},
                timeout=20.0,
            )
            resp.raise_for_status()
            data = resp.json()
            text = data["choices"][0]["message"]["content"]
            return text, "openai"
    except Exception:
        return None
    return None


def ask_project_question(
    db: Session, project_id: int, question: str, session_id: int | None = None
) -> tuple[ChatSession, ChatMessage]:
    project = get_project_or_404(db, project_id)
    session: ChatSession | None = None
    if session_id is not None:
        session = db.get(ChatSession, session_id)
        if not session or session.project_id != project.id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Chat session not found")
    else:
        session = ChatSession(project_id=project.id, title=question[:80])
        db.add(session)
        db.flush()

    history = list(
        db.scalars(
            select(ChatMessage)
            .where(ChatMessage.session_id == session.id)
            .order_by(ChatMessage.id.asc())
        ).all()
    )

    user_msg = ChatMessage(
        session_id=session.id,
        role="user",
        content=question,
        citations=[],
        provider="user",
        limited_context=False,
    )
    db.add(user_msg)
    db.flush()

    ctx = _retrieve_project_context(db, project.id, question)
    external_res = _call_external_llm(question, ctx, history)

    if external_res:
        answer_text, provider_name = external_res
        limited = len(ctx["top_files"]) == 0
    else:
        answer_text, limited = _build_local_grounded_answer(question, ctx)
        provider_name = "local_retrieval"

    # Deduplicate citations
    dedup_cites: list[dict[str, Any]] = []
    seen_c: set[tuple[str, int]] = set()
    for c in ctx["citations"]:
        k = (c["file_path"], c["line_number"])
        if k not in seen_c:
            seen_c.add(k)
            dedup_cites.append(c)

    assistant_msg = ChatMessage(
        session_id=session.id,
        role="assistant",
        content=answer_text,
        citations=dedup_cites[:10],
        provider=provider_name,
        limited_context=limited,
    )
    db.add(assistant_msg)
    db.commit()
    db.refresh(session)
    db.refresh(assistant_msg)
    return session, assistant_msg


def list_chat_sessions(db: Session, project_id: int) -> list[ChatSession]:
    get_project_or_404(db, project_id)
    sessions = list(
        db.scalars(
            select(ChatSession)
            .where(ChatSession.project_id == project_id)
            .order_by(ChatSession.id.desc())
        ).all()
    )
    for s in sessions:
        s.messages = list(
            db.scalars(
                select(ChatMessage).where(ChatMessage.session_id == s.id).order_by(ChatMessage.id.asc())
            ).all()
        )
    return sessions

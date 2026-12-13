from __future__ import annotations

import hashlib
import io
import os
import shutil
import threading
import zipfile
from pathlib import Path, PurePosixPath
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import Project, ProjectFile

EXTENSION_LANGUAGE_MAP = {
    ".py": "python",
    ".pyw": "python",
    ".java": "java",
    ".js": "javascript",
    ".mjs": "javascript",
    ".cjs": "javascript",
    ".ts": "typescript",
    ".tsx": "typescript",
    ".jsx": "javascript",
    ".c": "c",
    ".h": "c",
    ".cpp": "cpp",
    ".cc": "cpp",
    ".cxx": "cpp",
    ".hpp": "cpp",
    ".json": "json",
    ".yml": "yaml",
    ".yaml": "yaml",
    ".md": "markdown",
    ".txt": "text",
    ".toml": "toml",
    ".xml": "xml",
    ".html": "html",
    ".htm": "html",
    ".css": "css",
    ".sql": "sql",
}


def detect_language(path: Path) -> str:
    return EXTENSION_LANGUAGE_MAP.get(path.suffix.lower(), "other")


def is_test_file(rel_path: str) -> bool:
    parts = [p.lower() for p in PurePosixPath(rel_path).parts]
    name = parts[-1] if parts else ""
    if any(p in ("test", "tests", "__tests__") for p in parts[:-1]):
        return True
    return (
        name.startswith("test_")
        or name.endswith("_test.py")
        or name.endswith("test.java")
        or name.endswith("tests.java")
    )


def _should_ignore_parts(parts: tuple[str, ...]) -> bool:
    settings = get_settings()
    for part in parts[:-1]:
        if part in settings.ignored_dirs or part.startswith("."):
            return True
    filename = parts[-1] if parts else ""
    if filename.startswith(".") and filename not in (".env.example", ".gitignore"):
        return True
    ext = Path(filename).suffix.lower()
    if ext in settings.ignored_extensions:
        return True
    return False


def _strip_single_root_folder(paths: list[PurePosixPath]) -> list[PurePosixPath]:
    """If every entry in a ZIP shares one top-level folder (GitHub ZIP style), strip it."""
    if not paths:
        return paths
    first_parts = {p.parts[0] for p in paths if len(p.parts) > 1}
    has_root_files = any(len(p.parts) == 1 for p in paths)
    if len(first_parts) == 1 and not has_root_files:
        return [PurePosixPath(*p.parts[1:]) for p in paths]
    return paths


def _safe_rel_path(raw_name: str) -> PurePosixPath | None:
    normalized = raw_name.replace("\\", "/").strip("/")
    if not normalized:
        return None
    if ":" in normalized or normalized.startswith("/"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsafe path detected: {raw_name}",
        )
    posix = PurePosixPath(normalized)
    if ".." in posix.parts:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Path traversal detected: {raw_name}",
        )
    invalid_chars = set('<>:"|?*')
    for part in posix.parts:
        if not part or part in (".", "..") or any(ch in invalid_chars or ord(ch) < 32 for ch in part):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid path segment '{part}' in '{raw_name}'.",
            )
    return posix


def create_project(db: Session, name: str, description: str = "") -> Project:
    settings = get_settings()
    project = Project(
        name=name.strip(),
        description=description.strip(),
        root_path="",
        working_copy_path="",
        latest_analysis_status="pending",
    )
    db.add(project)
    db.flush()

    proj_dir = settings.storage_dir / f"project_{project.id}"
    orig_dir = proj_dir / "original"
    work_dir = proj_dir / "working"
    orig_dir.mkdir(parents=True, exist_ok=True)
    work_dir.mkdir(parents=True, exist_ok=True)

    project.root_path = str(orig_dir)
    project.working_copy_path = str(work_dir)
    db.commit()
    db.refresh(project)
    return project


def get_project_or_404(db: Session, project_id: int) -> Project:
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    return project


def list_projects(db: Session) -> list[Project]:
    return list(db.scalars(select(Project).order_by(Project.updated_at.desc())).all())


def delete_project(db: Session, project_id: int) -> None:
    project = get_project_or_404(db, project_id)
    proj_dir = Path(project.root_path).parent
    db.delete(project)
    db.commit()
    if proj_dir.exists():
        shutil.rmtree(proj_dir, ignore_errors=True)


def _clear_and_index_files(
    db: Session, project: Project, file_records: list[tuple[str, bytes]]
) -> Project:
    orig_dir = Path(project.root_path)
    work_dir = Path(project.working_copy_path)
    for target in (orig_dir, work_dir):
        if target.exists():
            shutil.rmtree(target)
        target.mkdir(parents=True, exist_ok=True)

    # Remove old file rows
    db.query(ProjectFile).filter(ProjectFile.project_id == project.id).delete()
    db.flush()

    lang_counts: dict[str, int] = {}
    total_bytes = 0

    for rel_str, data in file_records:
        orig_file = orig_dir / rel_str
        work_file = work_dir / rel_str
        orig_file.parent.mkdir(parents=True, exist_ok=True)
        work_file.parent.mkdir(parents=True, exist_ok=True)
        orig_file.write_bytes(data)
        work_file.write_bytes(data)

        lang = detect_language(Path(rel_str))
        if lang in ("python", "java"):
            lang_counts[lang] = lang_counts.get(lang, 0) + 1

        text_preview = data.decode("utf-8", errors="replace")
        line_count = len(text_preview.splitlines()) if text_preview else 0
        digest = hashlib.sha256(data).hexdigest()
        total_bytes += len(data)

        db.add(
            ProjectFile(
                project_id=project.id,
                relative_path=rel_str,
                filename=Path(rel_str).name,
                extension=Path(rel_str).suffix.lower(),
                language=lang,
                size_bytes=len(data),
                line_count=line_count,
                sha256=digest,
                is_test=is_test_file(rel_str),
            )
        )

    if lang_counts:
        primary_lang = max(lang_counts.items(), key=lambda item: item[1])[0]
    elif file_records:
        primary_lang = "other"
    else:
        primary_lang = "unknown"

    project.file_count = len(file_records)
    project.total_bytes = total_bytes
    project.primary_language = primary_lang
    project.latest_analysis_status = "uploaded"
    db.commit()
    db.refresh(project)
    return project


def ingest_zip_bytes(db: Session, project_id: int, zip_bytes: bytes) -> Project:
    settings = get_settings()
    project = get_project_or_404(db, project_id)

    max_bytes = settings.max_upload_size_mb * 1024 * 1024
    if len(zip_bytes) > max_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"ZIP archive exceeds {settings.max_upload_size_mb} MB limit.",
        )

    try:
        zf = zipfile.ZipFile(io.BytesIO(zip_bytes))
    except zipfile.BadZipFile as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is not a valid ZIP archive.",
        ) from exc

    raw_entries: list[tuple[PurePosixPath, bytes]] = []
    with zf:
        for info in zf.infolist():
            if info.is_dir():
                continue
            # Reject symlinks (external_attr Unix mode 0o120000)
            if (info.external_attr >> 16) & 0o170000 == 0o120000:
                continue
            rel = _safe_rel_path(info.filename)
            if rel is None:
                continue
            if info.file_size > settings.max_single_file_bytes:
                continue
            if _should_ignore_parts(rel.parts):
                continue
            data = zf.read(info.filename)
            if b"\x00" in data[:4096]:
                # Skip binary blobs
                continue
            raw_entries.append((rel, data))
            if len(raw_entries) > settings.max_project_files:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Archive exceeds maximum allowed file count ({settings.max_project_files}).",
                )

    stripped_paths = _strip_single_root_folder([r[0] for r in raw_entries])
    records = [(stripped_paths[i].as_posix(), raw_entries[i][1]) for i in range(len(raw_entries))]
    if not records:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No readable source files found inside the ZIP archive.",
        )
    return _clear_and_index_files(db, project, records)


def ingest_directory(db: Session, project_id: int, source_dir: Path) -> Project:
    settings = get_settings()
    project = get_project_or_404(db, project_id)
    if not source_dir.exists() or not source_dir.is_dir():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Source directory not found: {source_dir}",
        )

    records: list[tuple[str, bytes]] = []
    for root, dirs, files in os.walk(source_dir):
        dirs[:] = [d for d in dirs if d not in settings.ignored_dirs and not d.startswith(".")]
        for fname in sorted(files):
            full_path = Path(root) / fname
            rel = full_path.relative_to(source_dir).as_posix()
            parts = tuple(PurePosixPath(rel).parts)
            if _should_ignore_parts(parts):
                continue
            if full_path.stat().st_size > settings.max_single_file_bytes:
                continue
            data = full_path.read_bytes()
            if b"\x00" in data[:4096]:
                continue
            records.append((rel, data))
            if len(records) > settings.max_project_files:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Directory exceeds maximum allowed file count ({settings.max_project_files}).",
                )

    return _clear_and_index_files(db, project, records)


def ingest_folder_uploads(
    db: Session,
    project_id: int,
    entries: list[tuple[str, bytes]],
) -> Project:
    settings = get_settings()
    project = get_project_or_404(db, project_id)

    max_bytes = settings.max_upload_size_mb * 1024 * 1024
    total_raw_bytes = 0
    raw_entries: list[tuple[PurePosixPath, bytes]] = []

    for rel_str, data in entries:
        rel = _safe_rel_path(rel_str)
        if rel is None:
            continue
        if _should_ignore_parts(rel.parts):
            continue
        if len(data) > settings.max_single_file_bytes:
            continue
        if b"\x00" in data[:4096]:
            continue
        total_raw_bytes += len(data)
        if total_raw_bytes > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"Folder upload exceeds {settings.max_upload_size_mb} MB limit.",
            )
        raw_entries.append((rel, data))
        if len(raw_entries) > settings.max_project_files:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Folder upload exceeds maximum allowed file count ({settings.max_project_files}).",
            )

    if not raw_entries:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No readable source files found in uploaded folder.",
        )

    stripped_paths = _strip_single_root_folder([r[0] for r in raw_entries])
    records = [(stripped_paths[i].as_posix(), raw_entries[i][1]) for i in range(len(raw_entries))]
    return _clear_and_index_files(db, project, records)


def list_project_files(db: Session, project_id: int) -> list[ProjectFile]:
    get_project_or_404(db, project_id)
    return list(
        db.scalars(
            select(ProjectFile)
            .where(ProjectFile.project_id == project_id)
            .order_by(ProjectFile.relative_path.asc())
        ).all()
    )


def build_file_tree(files: list[ProjectFile], work_root: Path | None = None) -> list[dict[str, Any]]:
    settings = get_settings()
    root: dict[str, Any] = {"name": "", "path": "", "type": "dir", "children": {}}

    def _ensure_dir(rel_parts: tuple[str, ...]) -> dict[str, Any]:
        cur = root
        acc: list[str] = []
        for part in rel_parts:
            acc.append(part)
            joined = "/".join(acc)
            if part not in cur["children"]:
                cur["children"][part] = {
                    "name": part,
                    "path": joined,
                    "type": "dir",
                    "children": {},
                }
            cur = cur["children"][part]
        return cur

    # Include directories from working_copy_path so empty folders remain visible
    if work_root and work_root.exists():
        for dirpath, dirnames, _ in os.walk(work_root):
            dirnames[:] = [d for d in dirnames if d not in settings.ignored_dirs and not d.startswith(".")]
            rel_dir = Path(dirpath).relative_to(work_root)
            if rel_dir.parts:
                _ensure_dir(tuple(rel_dir.parts))

    for f in files:
        parts = PurePosixPath(f.relative_path).parts
        parent = _ensure_dir(parts[:-1])
        leaf_name = parts[-1]
        parent["children"][leaf_name] = {
            "name": leaf_name,
            "path": f.relative_path,
            "type": "file",
            "language": f.language,
            "line_count": f.line_count,
            "size_bytes": f.size_bytes,
            "is_test": f.is_test,
        }

    def _to_list(node: dict[str, Any]) -> list[dict[str, Any]]:
        items = list(node["children"].values())
        items.sort(key=lambda x: (0 if x["type"] == "dir" else 1, x["name"].lower()))
        for item in items:
            if item["type"] == "dir":
                item["children"] = _to_list(item)
        return items

    return _to_list(root)


def _resolve_working_file(project: Project, relative_path: str) -> tuple[Path, Path]:
    rel = _safe_rel_path(relative_path)
    if rel is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid file path")
    work_root = Path(project.working_copy_path).resolve()
    orig_root = Path(project.root_path).resolve()
    work_file = (work_root / rel.as_posix()).resolve()
    orig_file = (orig_root / rel.as_posix()).resolve()
    if work_root not in work_file.parents and work_file != work_root:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Path outside project root")
    return work_file, orig_file


def read_project_file(db: Session, project_id: int, relative_path: str) -> dict[str, Any]:
    project = get_project_or_404(db, project_id)
    work_file, orig_file = _resolve_working_file(project, relative_path)
    if not work_file.exists() or not work_file.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")
    work_bytes = work_file.read_bytes()
    modified = False
    if orig_file.exists():
        modified = hashlib.sha256(work_bytes).hexdigest() != hashlib.sha256(orig_file.read_bytes()).hexdigest()
    return {
        "relative_path": relative_path,
        "language": detect_language(work_file),
        "content": work_bytes.decode("utf-8", errors="replace"),
        "working_copy_modified": modified,
    }


def update_working_file(db: Session, project_id: int, relative_path: str, content: str) -> dict[str, Any]:
    project = get_project_or_404(db, project_id)
    work_file, _ = _resolve_working_file(project, relative_path)
    if not work_file.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")
    data = content.encode("utf-8")
    work_file.write_bytes(data)

    pf = db.scalar(
        select(ProjectFile).where(
            ProjectFile.project_id == project_id, ProjectFile.relative_path == relative_path
        )
    )
    if pf:
        pf.size_bytes = len(data)
        pf.line_count = len(content.splitlines())
        pf.sha256 = hashlib.sha256(data).hexdigest()
        db.commit()

    return read_project_file(db, project_id, relative_path)


def restore_working_file(db: Session, project_id: int, relative_path: str) -> dict[str, Any]:
    project = get_project_or_404(db, project_id)
    work_file, orig_file = _resolve_working_file(project, relative_path)
    if not orig_file.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Original file not found")
    data = orig_file.read_bytes()
    work_file.write_bytes(data)
    pf = db.scalar(
        select(ProjectFile).where(
            ProjectFile.project_id == project_id, ProjectFile.relative_path == relative_path
        )
    )
    if pf:
        pf.size_bytes = len(data)
        pf.line_count = len(data.decode("utf-8", errors="replace").splitlines())
        pf.sha256 = hashlib.sha256(data).hexdigest()
        db.commit()
    return read_project_file(db, project_id, relative_path)


def _recompute_project_stats(db: Session, project: Project) -> None:
    files = list(db.scalars(select(ProjectFile).where(ProjectFile.project_id == project.id)).all())
    lang_counts: dict[str, int] = {}
    total_bytes = 0
    for f in files:
        total_bytes += f.size_bytes
        if f.language in ("python", "java"):
            lang_counts[f.language] = lang_counts.get(f.language, 0) + 1
    if lang_counts:
        project.primary_language = max(lang_counts.items(), key=lambda item: item[1])[0]
    elif files:
        project.primary_language = "other"
    else:
        project.primary_language = "unknown"
    project.file_count = len(files)
    project.total_bytes = total_bytes
    db.commit()
    db.refresh(project)


def create_working_file(db: Session, project_id: int, relative_path: str, content: str = "") -> dict[str, Any]:
    settings = get_settings()
    project = get_project_or_404(db, project_id)
    rel_posix = _safe_rel_path(relative_path)
    if rel_posix is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="File path cannot be empty")
    rel_str = rel_posix.as_posix()

    if project.file_count >= settings.max_project_files:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Project has reached maximum file limit ({settings.max_project_files}).",
        )

    work_file, _ = _resolve_working_file(project, rel_str)
    if work_file.exists():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Entry '{rel_str}' already exists.")

    data = content.encode("utf-8")
    if len(data) > settings.max_single_file_bytes:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="File content exceeds size limit.")

    work_file.parent.mkdir(parents=True, exist_ok=True)
    work_file.write_bytes(data)

    lang = detect_language(work_file)
    db.add(
        ProjectFile(
            project_id=project.id,
            relative_path=rel_str,
            filename=work_file.name,
            extension=work_file.suffix.lower(),
            language=lang,
            size_bytes=len(data),
            line_count=len(content.splitlines()) if content else 0,
            sha256=hashlib.sha256(data).hexdigest(),
            is_test=is_test_file(rel_str),
        )
    )
    db.flush()
    _recompute_project_stats(db, project)
    return read_project_file(db, project_id, rel_str)


def create_working_folder(db: Session, project_id: int, relative_path: str) -> dict[str, str]:
    project = get_project_or_404(db, project_id)
    rel_posix = _safe_rel_path(relative_path)
    if rel_posix is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Folder path cannot be empty")
    rel_str = rel_posix.as_posix()
    work_dir, _ = _resolve_working_file(project, rel_str)
    if work_dir.exists():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Entry '{rel_str}' already exists.")
    work_dir.mkdir(parents=True, exist_ok=False)
    return {"path": rel_str, "status": "created"}


def duplicate_working_file(
    db: Session, project_id: int, source_path: str, new_path: str | None = None
) -> dict[str, Any]:
    project = get_project_or_404(db, project_id)
    src_file, _ = _resolve_working_file(project, source_path)
    if not src_file.exists() or not src_file.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Source file not found")

    if new_path:
        target_rel = _safe_rel_path(new_path)
        if target_rel is None:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid target path")
        target_str = target_rel.as_posix()
    else:
        p = PurePosixPath(source_path)
        stem = p.stem
        suffix = p.suffix
        parent = p.parent.as_posix()
        counter = 1
        while True:
            cand_name = f"{stem}_copy{'' if counter == 1 else counter}{suffix}"
            cand_rel = f"{parent}/{cand_name}" if parent != "." else cand_name
            cand_file, _ = _resolve_working_file(project, cand_rel)
            if not cand_file.exists():
                target_str = cand_rel
                break
            counter += 1

    content = src_file.read_text(encoding="utf-8", errors="replace")
    return create_working_file(db, project_id, target_str, content)


def rename_working_entry(
    db: Session, project_id: int, old_path: str, new_path: str
) -> dict[str, Any]:
    project = get_project_or_404(db, project_id)
    old_posix = _safe_rel_path(old_path)
    new_posix = _safe_rel_path(new_path)
    if old_posix is None or new_posix is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid path")
    old_str = old_posix.as_posix()
    new_str = new_posix.as_posix()
    if old_str == new_str:
        return {"old_path": old_str, "new_path": new_str, "updated_files": 0}

    src_entry, _ = _resolve_working_file(project, old_str)
    dst_entry, _ = _resolve_working_file(project, new_str)
    if not src_entry.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Entry '{old_str}' not found")
    if dst_entry.exists():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Destination '{new_str}' already exists")
    if src_entry.is_dir() and (src_entry in dst_entry.parents):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot move a folder inside itself")

    dst_entry.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(src_entry), str(dst_entry))

    updated_count = 0
    if dst_entry.is_file():
        pf = db.scalar(
            select(ProjectFile).where(
                ProjectFile.project_id == project.id,
                ProjectFile.relative_path == old_str,
            )
        )
        if pf:
            pf.relative_path = new_str
            pf.filename = dst_entry.name
            pf.extension = dst_entry.suffix.lower()
            pf.language = detect_language(dst_entry)
            pf.is_test = is_test_file(new_str)
            updated_count = 1
    else:
        prefix = f"{old_str}/"
        child_files = list(
            db.scalars(
                select(ProjectFile).where(
                    ProjectFile.project_id == project.id,
                    ProjectFile.relative_path.like(f"{prefix}%"),
                )
            ).all()
        )
        for pf in child_files:
            suffix = pf.relative_path[len(prefix) :]
            pf.relative_path = f"{new_str}/{suffix}"
            pf.is_test = is_test_file(pf.relative_path)
            updated_count += 1

    db.flush()
    _recompute_project_stats(db, project)
    return {"old_path": old_str, "new_path": new_str, "updated_files": updated_count}


def delete_working_entry(db: Session, project_id: int, relative_path: str) -> dict[str, Any]:
    project = get_project_or_404(db, project_id)
    rel_posix = _safe_rel_path(relative_path)
    if rel_posix is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid path")
    rel_str = rel_posix.as_posix()
    target, _ = _resolve_working_file(project, rel_str)
    if not target.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Entry '{rel_str}' not found")

    removed_files = 0
    if target.is_file():
        target.unlink()
        removed_files = (
            db.query(ProjectFile)
            .filter(ProjectFile.project_id == project.id, ProjectFile.relative_path == rel_str)
            .delete()
        )
    else:
        shutil.rmtree(target)
        prefix = f"{rel_str}/"
        removed_files = (
            db.query(ProjectFile)
            .filter(ProjectFile.project_id == project.id, ProjectFile.relative_path.like(f"{prefix}%"))
            .delete(synchronize_session=False)
        )

    db.flush()
    _recompute_project_stats(db, project)
    return {"deleted_path": rel_str, "removed_files": removed_files}


_SYNC_LOCKS_GUARD = threading.Lock()
_SYNC_LOCKS: dict[int, threading.Lock] = {}


def _get_sync_lock(project_id: int) -> threading.Lock:
    with _SYNC_LOCKS_GUARD:
        if project_id not in _SYNC_LOCKS:
            _SYNC_LOCKS[project_id] = threading.Lock()
        return _SYNC_LOCKS[project_id]


def sync_working_copy_index(db: Session, project_id: int) -> dict[str, Any]:
    """Rescan working_copy_path on disk so files created/modified/renamed/deleted via terminal sync into DB."""
    settings = get_settings()
    project = get_project_or_404(db, project_id)
    work_root = Path(project.working_copy_path).resolve()

    lock = _get_sync_lock(project_id)
    with lock:
        try:
            if not work_root.exists():
                work_root.mkdir(parents=True, exist_ok=True)

            disk_files: dict[str, bytes] = {}
            warnings: list[str] = []
            limit_hit = False

            for root, dirs, files in os.walk(work_root):
                dirs[:] = [d for d in dirs if d not in settings.ignored_dirs and not d.startswith(".")]
                for fname in sorted(files):
                    full = Path(root) / fname
                    rel = full.relative_to(work_root).as_posix()
                    if _should_ignore_parts(tuple(PurePosixPath(rel).parts)):
                        continue
                    try:
                        st = full.stat()
                    except OSError as exc:
                        warnings.append(f"Could not stat '{rel}': {exc}")
                        continue
                    if st.st_size > settings.max_single_file_bytes:
                        warnings.append(
                            f"Skipped '{rel}' ({st.st_size} bytes exceeds {settings.max_single_file_bytes} byte limit)."
                        )
                        continue
                    try:
                        data = full.read_bytes()
                    except OSError as exc:
                        warnings.append(f"Could not read '{rel}': {exc}")
                        continue
                    if b"\x00" in data[:4096]:
                        continue
                    disk_files[rel] = data
                    if len(disk_files) >= settings.max_project_files:
                        limit_hit = True
                        break
                if limit_hit:
                    break

            if limit_hit:
                warnings.append(
                    f"Reached maximum indexed file limit ({settings.max_project_files}); additional files were not indexed."
                )

            existing_rows = list(
                db.scalars(select(ProjectFile).where(ProjectFile.project_id == project.id)).all()
            )
            by_path: dict[str, ProjectFile] = {}
            for pf in existing_rows:
                if pf.relative_path in by_path:
                    db.delete(pf)
                else:
                    by_path[pf.relative_path] = pf

            for rel, pf in list(by_path.items()):
                if rel not in disk_files:
                    db.delete(pf)
                    del by_path[rel]

            # Flush deletions before inserting so renames/case changes never trigger unique constraint conflicts
            db.flush()

            for rel, data in disk_files.items():
                digest = hashlib.sha256(data).hexdigest()
                text_preview = data.decode("utf-8", errors="replace")
                line_count = len(text_preview.splitlines()) if text_preview else 0
                if rel in by_path:
                    pf = by_path[rel]
                    if pf.sha256 != digest or pf.size_bytes != len(data):
                        pf.size_bytes = len(data)
                        pf.line_count = line_count
                        pf.sha256 = digest
                        pf.filename = Path(rel).name
                        pf.extension = Path(rel).suffix.lower()
                        pf.language = detect_language(Path(rel))
                        pf.is_test = is_test_file(rel)
                else:
                    db.add(
                        ProjectFile(
                            project_id=project.id,
                            relative_path=rel,
                            filename=Path(rel).name,
                            extension=Path(rel).suffix.lower(),
                            language=detect_language(Path(rel)),
                            size_bytes=len(data),
                            line_count=line_count,
                            sha256=digest,
                            is_test=is_test_file(rel),
                        )
                    )

            db.flush()
            _recompute_project_stats(db, project)
            files = list_project_files(db, project.id)
            tree = build_file_tree(files, work_root)
            return {
                "project": project,
                "files": files,
                "tree": tree,
                "warnings": warnings,
            }
        except OSError as exc:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_507_INSUFFICIENT_STORAGE,
                detail=f"Filesystem synchronization failed: {exc}",
            ) from exc


def search_working_files(
    db: Session, project_id: int, query: str, include_content: bool = True
) -> list[dict[str, Any]]:
    project = get_project_or_404(db, project_id)
    q = query.strip().lower()
    if not q:
        return []
    work_root = Path(project.working_copy_path)
    files = list_project_files(db, project_id)
    results: list[dict[str, Any]] = []

    for pf in files:
        name_match = q in pf.relative_path.lower()
        matches: list[dict[str, Any]] = []
        if include_content:
            fp = work_root / pf.relative_path
            if fp.exists() and fp.is_file():
                lines = fp.read_text(encoding="utf-8", errors="replace").splitlines()
                for idx, line in enumerate(lines, start=1):
                    if q in line.lower():
                        matches.append({"line_number": idx, "preview": line.strip()[:140]})
                        if len(matches) >= 5:
                            break
        if name_match or matches:
            results.append(
                {
                    "relative_path": pf.relative_path,
                    "filename": pf.filename,
                    "language": pf.language,
                    "name_match": name_match,
                    "matches": matches,
                }
            )
    return results[:50]

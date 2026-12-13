from __future__ import annotations

import ast
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

from app.config import get_settings

BLOCKED_IMPORTS = {
    "subprocess",
    "socket",
    "ctypes",
    "multiprocessing",
    "threading",
    "urllib",
    "http",
    "ftplib",
    "smtplib",
    "poplib",
    "imaplib",
    "telnetlib",
    "webbrowser",
    "shutil",
    "winreg",
    "pty",
    "fcntl",
    "resource",
    "signal",
}

BLOCKED_CALLS = {
    "eval",
    "exec",
    "compile",
    "__import__",
    "os.system",
    "os.popen",
    "os.spawn",
    "os.exec",
    "os.remove",
    "os.unlink",
    "os.rmdir",
    "os.rename",
    "os.chmod",
    "os.chown",
    "os.kill",
    "importlib.import_module",
}


def _call_name(node: ast.AST) -> str:
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        base = _call_name(node.value)
        return f"{base}.{node.attr}" if base else node.attr
    return ""


def check_python_safety(project_dir: Path, entry_rel_path: str | None = None) -> tuple[bool, str | None]:
    """Static AST safety gate before running untrusted code in restricted_subprocess mode."""
    files_to_check = (
        [project_dir / entry_rel_path]
        if entry_rel_path and (project_dir / entry_rel_path).exists()
        else list(project_dir.rglob("*.py"))
    )
    # Also scan all .py files in project_dir because entry script may import sibling modules
    all_py = list(project_dir.rglob("*.py"))
    seen: set[Path] = set()
    for py_file in files_to_check + all_py:
        resolved = py_file.resolve()
        if resolved in seen or not py_file.exists():
            continue
        seen.add(resolved)
        source = py_file.read_text(encoding="utf-8", errors="replace")
        try:
            tree = ast.parse(source, filename=str(py_file.name))
        except SyntaxError:
            # Syntax errors will fail safely at parse/compile time when executed
            continue

        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    top = alias.name.split(".")[0]
                    if top in BLOCKED_IMPORTS:
                        return False, f"Blocked import '{alias.name}' in {py_file.name} for sandbox safety."
            elif isinstance(node, ast.ImportFrom):
                if node.module:
                    top = node.module.split(".")[0]
                    if top in BLOCKED_IMPORTS:
                        return False, f"Blocked import from '{node.module}' in {py_file.name} for sandbox safety."
            elif isinstance(node, ast.Call):
                cname = _call_name(node.func)
                if cname in BLOCKED_CALLS:
                    return False, f"Blocked call '{cname}()' in {py_file.name} for sandbox safety."
                if cname == "open" and len(node.args) >= 2:
                    mode_arg = node.args[1]
                    if isinstance(mode_arg, ast.Constant) and isinstance(mode_arg.value, str):
                        if any(ch in mode_arg.value for ch in ("w", "a", "x", "+")):
                            return False, f"Blocked file write open(..., '{mode_arg.value}') in {py_file.name}."
                for kw in node.keywords:
                    if cname == "open" and kw.arg == "mode":
                        if isinstance(kw.value, ast.Constant) and isinstance(kw.value.value, str):
                            if any(ch in kw.value.value for ch in ("w", "a", "x", "+")):
                                return False, f"Blocked file write open(..., mode='{kw.value.value}') in {py_file.name}."

    return True, None


def _clean_env() -> dict[str, str]:
    env: dict[str, str] = {
        "PYTHONIOENCODING": "utf-8",
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    for key in ("PATH", "SystemRoot", "SYSTEMROOT", "TEMP", "TMP", "PATHEXT"):
        if key in os.environ:
            env[key] = os.environ[key]
    return env


def run_python_driver_isolated(
    working_copy_dir: Path,
    driver_filename: str,
    driver_code: str,
    stdin_data: str = "",
    timeout_seconds: int | None = None,
    check_rel_path: str | None = None,
) -> dict[str, Any]:
    """Copy project working copy to an isolated temp directory and run a Python driver script."""
    settings = get_settings()
    mode, mode_note = settings.resolve_sandbox_mode()
    timeout = timeout_seconds or settings.execution_timeout_seconds

    if mode == "disabled":
        return {
            "status": "blocked",
            "execution_mode": "disabled",
            "mode_note": mode_note,
            "stdout": "",
            "stderr": mode_note,
            "returncode": -1,
            "timed_out": False,
        }

    with tempfile.TemporaryDirectory(prefix="codelens_sandbox_") as tmp_str:
        tmp_dir = Path(tmp_str)
        sandbox_proj = tmp_dir / "workspace"
        shutil.copytree(working_copy_dir, sandbox_proj)

        if mode == "restricted_subprocess":
            safe, reason = check_python_safety(sandbox_proj, check_rel_path)
            if not safe:
                return {
                    "status": "blocked",
                    "execution_mode": mode,
                    "mode_note": mode_note,
                    "stdout": "",
                    "stderr": reason or "Execution blocked by AST safety policy.",
                    "returncode": -1,
                    "timed_out": False,
                }

        driver_path = sandbox_proj / driver_filename
        driver_path.write_text(driver_code, encoding="utf-8")

        if mode == "docker":
            cmd = [
                "docker",
                "run",
                "--rm",
                "-i",
                "--network=none",
                f"--memory={settings.execution_memory_limit_mb}m",
                "--cpus=0.5",
                "--pids-limit=64",
                "-v",
                f"{sandbox_proj.resolve()}:/workspace:ro",
                "-w",
                "/workspace",
                "python:3.12-slim",
                "python",
                driver_filename,
            ]
        else:
            cmd = [sys.executable, "-I", str(driver_path)]

        try:
            proc = subprocess.run(
                cmd,
                cwd=str(sandbox_proj),
                input=stdin_data,
                capture_output=True,
                text=True,
                timeout=timeout,
                env=_clean_env(),
                check=False,
            )
            return {
                "status": "completed" if proc.returncode == 0 else "error",
                "execution_mode": mode,
                "mode_note": mode_note,
                "stdout": proc.stdout,
                "stderr": proc.stderr,
                "returncode": proc.returncode,
                "timed_out": False,
            }
        except subprocess.TimeoutExpired as exc:
            return {
                "status": "timeout",
                "execution_mode": mode,
                "mode_note": mode_note,
                "stdout": (exc.stdout or "") if isinstance(exc.stdout, str) else "",
                "stderr": f"Execution exceeded {timeout}s timeout limit and was terminated.",
                "returncode": -1,
                "timed_out": True,
            }

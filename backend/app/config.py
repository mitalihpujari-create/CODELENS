from __future__ import annotations

import os
import shutil
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent.parent
WORKSPACE_ROOT = BASE_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(WORKSPACE_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "CODELENS API"
    app_version: str = "1.0.0"
    environment: str = "development"

    # Database: SQLite by default, PostgreSQL-compatible via DATABASE_URL
    database_url: str = f"sqlite:///{(BASE_DIR / 'data' / 'codelens.db').as_posix()}"

    # Storage paths
    storage_dir: Path = BASE_DIR / "data" / "projects"
    demo_repo_dir: Path = WORKSPACE_ROOT / "CODELENS_DEMO_REPOSITORY"

    # Upload limits
    max_upload_size_mb: int = 25
    max_project_files: int = 500
    max_single_file_bytes: int = 1_000_000  # 1 MB per source file

    # Ignored directories and binary extensions
    ignored_dirs: set[str] = {
        "node_modules",
        ".git",
        "__pycache__",
        "build",
        "dist",
        ".venv",
        "venv",
        "env",
        ".idea",
        ".vscode",
        "target",
        "out",
        ".pytest_cache",
        ".mypy_cache",
        ".ruff_cache",
        "coverage",
    }
    ignored_extensions: set[str] = {
        ".pyc",
        ".pyo",
        ".pyd",
        ".class",
        ".jar",
        ".war",
        ".exe",
        ".dll",
        ".so",
        ".dylib",
        ".o",
        ".a",
        ".bin",
        ".zip",
        ".tar",
        ".gz",
        ".png",
        ".jpg",
        ".jpeg",
        ".gif",
        ".ico",
        ".pdf",
        ".woff",
        ".woff2",
        ".ttf",
    }

    # Execution & Sandbox
    # 'auto' checks if Docker daemon is available; if not, uses 'restricted_subprocess' (or 'disabled' if explicitly set)
    sandbox_mode: Literal["auto", "docker", "restricted_subprocess", "disabled"] = "auto"
    execution_timeout_seconds: int = 5
    benchmark_timeout_seconds: int = 10
    execution_memory_limit_mb: int = 128

    # AI / LLM Configuration (never hardcoded; read from environment)
    llm_provider: Literal["auto", "openai", "gemini", "local"] = "auto"
    openai_api_key: str | None = None
    openai_base_url: str = "https://api.openai.com/v1"
    openai_model: str = "gpt-4o-mini"
    gemini_api_key: str | None = None
    gemini_model: str = "gemini-2.0-flash"

    # CORS
    cors_origins: list[str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ]

    def resolve_sandbox_mode(self) -> tuple[str, str]:
        """Return (active_mode, explanation) for execution isolation."""
        if self.sandbox_mode == "disabled":
            return (
                "disabled",
                "Controlled execution is disabled by CODELENS_SANDBOX_MODE=disabled.",
            )
        docker_bin = shutil.which("docker")
        if self.sandbox_mode in ("auto", "docker") and docker_bin:
            # Verify daemon is reachable without hanging
            import subprocess

            try:
                res = subprocess.run(
                    [docker_bin, "info"],
                    capture_output=True,
                    timeout=2,
                    check=False,
                )
                if res.returncode == 0:
                    return (
                        "docker",
                        "Executing untrusted code inside ephemeral Docker containers (--network=none, memory/CPU caps).",
                    )
            except Exception:
                pass
            if self.sandbox_mode == "docker":
                return (
                    "disabled",
                    "Docker mode was requested, but the Docker daemon is not running or unreachable.",
                )

        if self.sandbox_mode in ("auto", "restricted_subprocess"):
            return (
                "restricted_subprocess",
                "Docker is not available on this host. Running in an isolated temporary subprocess with AST safety checks, clean environment variables, and strict wall-clock timeouts (no OS container isolation).",
            )

        return ("disabled", "No supported sandbox backend available.")

    def resolve_ai_status(self) -> dict[str, str | bool]:
        """Return active AI provider metadata without exposing secrets."""
        if self.llm_provider == "local":
            return {
                "configured": False,
                "active_provider": "local_retrieval",
                "model": "AST + Source Retrieval Fallback",
                "message": "Using deterministic local source retrieval (LLM_PROVIDER=local).",
            }
        if self.llm_provider in ("auto", "gemini") and self.gemini_api_key:
            return {
                "configured": True,
                "active_provider": "gemini",
                "model": self.gemini_model,
                "message": "Gemini API configured via environment variable.",
            }
        if self.llm_provider in ("auto", "openai") and self.openai_api_key:
            return {
                "configured": True,
                "active_provider": "openai",
                "model": self.openai_model,
                "message": "OpenAI-compatible API configured via environment variable.",
            }
        return {
            "configured": False,
            "active_provider": "local_retrieval",
            "model": "AST + Source Retrieval Fallback",
            "message": "No external LLM API key configured (OPENAI_API_KEY / GEMINI_API_KEY). Using source-grounded local analysis fallback.",
        }


@lru_cache
def get_settings() -> Settings:
    settings = Settings()
    settings.storage_dir.mkdir(parents=True, exist_ok=True)
    db_dir = BASE_DIR / "data"
    db_dir.mkdir(parents=True, exist_ok=True)
    return settings

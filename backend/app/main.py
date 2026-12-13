from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import get_settings
from app.database import init_db
from app.routers import analysis, debugging, fixes, modules, projects

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("codelens")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    logger.info("CODELENS database initialized.")
    yield


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description="CODELENS — Next-Generation Interactive Code Visualization & Software Intelligence Platform (CODERED'26 | Team Abhyudaya | Unisys PS02)",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(projects.router)
    app.include_router(analysis.router)
    app.include_router(debugging.router)
    app.include_router(fixes.router)
    app.include_router(modules.router)

    @app.get("/api/healthcheck", tags=["System"])
    def healthcheck():
        return {"status": "ok", "service": settings.app_name, "version": settings.app_version}

    return app


app = create_app()

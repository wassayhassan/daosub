"""FastAPI application factory for daosub web."""

import os
from pathlib import Path
from typing import Optional

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from daosub.web.config import DEFAULT_MODELS_FILE, DEFAULT_WORK_ROOT, WebConfig
from daosub.web.jobs import JobManager
from daosub.web.routes import build_router


def create_app(
    work_root: Optional[Path] = None,
    models_file: Optional[Path] = None,
    allow_local_paths: Optional[bool] = None,
) -> FastAPI:
    cfg = WebConfig(
        work_root=Path(work_root).resolve() if work_root else Path(os.environ.get("DAOSUB_WORK_ROOT", str(DEFAULT_WORK_ROOT))).resolve(),
        models_file=Path(models_file).resolve() if models_file else Path(os.environ.get("DAOSUB_MODELS_FILE", str(DEFAULT_MODELS_FILE))).resolve(),
        allow_local_paths=allow_local_paths if allow_local_paths is not None else (os.environ.get("DAOSUB_ALLOW_LOCAL_PATHS", "1") != "0"),
    )
    cfg.work_root.mkdir(parents=True, exist_ok=True)

    app = FastAPI(
        title="daosub Studio API",
        description="Web API for hard-coded Chinese subtitle OCR, ad cleaning, glossary locking, and translation.",
        version="1.0.0",
    )

    cors_origins = os.environ.get("DAOSUB_CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[o.strip() for o in cors_origins if o.strip()] or ["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-Frame-Width", "X-Frame-Height", "X-Frame-Duration", "X-Frame-At"],
    )

    job_manager = JobManager()
    app.state.config = cfg
    app.state.job_manager = job_manager

    @app.get("/api/health")
    async def health():
        return {"status": "ok"}

    app.include_router(build_router(cfg, job_manager))
    return app


app = create_app()

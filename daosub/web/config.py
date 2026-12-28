"""Runtime configuration, safe project path resolution, and BYOK API key handling."""

import importlib
import json
import os
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, Optional

from fastapi import HTTPException, Request

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DEFAULT_MODELS_FILE = REPO_ROOT / "models.json"
DEFAULT_WORK_ROOT = REPO_ROOT / "work"

# Allowlisted environment variable names that may be supplied via browser BYOK headers.
ALLOWED_KEY_ENV_RE = re.compile(r"^[A-Z][A-Z0-9_]{1,63}$")
BLOCKED_ENV_NAMES = {
    "PATH", "PYTHONPATH", "PYTHONHOME", "HOME", "USER", "SHELL", "LD_PRELOAD",
    "DYLD_INSERT_LIBRARIES", "DYLD_LIBRARY_PATH", "LD_LIBRARY_PATH",
    "SUBTRANS_TEST_OCR", "TMPDIR", "TEMP", "TMP",
}


@dataclass
class WebConfig:
    work_root: Path = field(default_factory=lambda: Path(os.environ.get("DAOSUB_WORK_ROOT", str(DEFAULT_WORK_ROOT))).resolve())
    models_file: Path = field(default_factory=lambda: Path(os.environ.get("DAOSUB_MODELS_FILE", str(DEFAULT_MODELS_FILE))).resolve())
    allow_local_paths: bool = field(default_factory=lambda: os.environ.get("DAOSUB_ALLOW_LOCAL_PATHS", "1") != "0")


def available_ocr_engines() -> list[str]:
    """Detect which OCR engines are usable on this host."""
    engines: list[str] = []
    if sys.platform == "darwin":
        try:
            importlib.import_module("Vision")
            engines.append("vision")
        except Exception:
            pass
    try:
        importlib.import_module("rapidocr_onnxruntime")
        engines.append("rapid")
    except Exception:
        pass
    return engines


def default_ocr_engine() -> str:
    engines = available_ocr_engines()
    if "vision" in engines:
        return "vision"
    if "rapid" in engines:
        return "rapid"
    return "vision" if sys.platform == "darwin" else "rapid"


def safe_project_dir(work_root: Path, project_id: str, must_exist: bool = True) -> Path:
    """Resolve a project directory under work_root, rejecting path traversal."""
    if not project_id or "/" in project_id or "\\" in project_id or project_id in (".", ".."):
        raise HTTPException(status_code=400, detail="Invalid project ID")
    root = work_root.resolve()
    target = (root / project_id).resolve()
    if target.parent != root:
        raise HTTPException(status_code=400, detail="Invalid project path")
    if must_exist and not target.is_dir():
        raise HTTPException(status_code=404, detail=f"Project '{project_id}' not found")
    return target


def extract_byok_keys(request: Optional[Request], body_keys: Optional[Dict[str, str]] = None) -> Dict[str, str]:
    """Extract sanitized API keys / workspace IDs from X-Daosub-Keys JSON header and/or request body.
    Keys are validated against safe uppercase env-var names and never persisted to models.json."""
    merged: Dict[str, str] = {}
    if request is not None:
        raw = request.headers.get("x-daosub-keys")
        if raw:
            try:
                parsed = json.loads(raw)
                if isinstance(parsed, dict):
                    for k, v in parsed.items():
                        if isinstance(k, str) and isinstance(v, str) and v.strip():
                            merged[k.strip()] = v.strip()
            except ValueError:
                pass
    if body_keys:
        for k, v in body_keys.items():
            if isinstance(k, str) and isinstance(v, str) and v.strip():
                merged[k.strip()] = v.strip()

    sanitized: Dict[str, str] = {}
    for k, v in merged.items():
        if k in BLOCKED_ENV_NAMES:
            continue
        if ALLOWED_KEY_ENV_RE.match(k):
            sanitized[k] = v
    return sanitized


def build_subprocess_env(extra_keys: Optional[Dict[str, str]] = None) -> Dict[str, str]:
    """Build an environment dictionary for daosub subprocesses with unbuffered output and BYOK overrides."""
    env = dict(os.environ)
    env["PYTHONUNBUFFERED"] = "1"
    if extra_keys:
        env.update(extra_keys)
    return env

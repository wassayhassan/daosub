"""FastAPI route definitions for the daosub web studio."""

import asyncio
import importlib
import json
import os
import re
import shutil
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, Response, StreamingResponse
from pydantic import BaseModel, Field

from daosub.constants import VIDEO_EXTS
from daosub.llm.profiles import load_profiles
from daosub.subtitles.srt import ts, write_srt
from daosub.utils.files import find_video, save_json
from daosub.web.config import (
    WebConfig,
    available_ocr_engines,
    default_ocr_engine,
    extract_byok_keys,
    safe_project_dir,
)
from daosub.web.jobs import JobManager
from daosub.web.preview import encode_frame_jpeg, run_ocr_preview, stream_video_range
from daosub.web.projects import (
    link_local_video,
    list_all_projects,
    list_reusable_glossaries,
    read_project_settings,
    slugify,
    summarize_project,
    write_project_settings,
)

ENV_VAR_IN_URL_RE = re.compile(r"\$\{([A-Z0-9_]+)\}|\$([A-Z0-9_]+)")


# --- Pydantic request schemas ---

class LinkLocalRequest(BaseModel):
    path: str
    title: Optional[str] = None


class YoutubeProjectRequest(BaseModel):
    url: str
    max_height: int = 1080
    cookies_from_browser: Optional[str] = None
    start_download: bool = True


class ProjectSettingsPatch(BaseModel):
    source: Optional[str] = None
    title: Optional[str] = None
    model: Optional[str] = None
    engine: Optional[str] = None
    crop_x: Optional[List[float]] = None
    crop_y: Optional[List[float]] = None
    min_conf: Optional[float] = None
    sample_fps: Optional[float] = None
    text_thresh: Optional[int] = None
    min_gap: Optional[float] = None
    no_rescue: Optional[bool] = None
    no_mux: Optional[bool] = None
    no_auto_context: Optional[bool] = None
    max_height: Optional[int] = None
    cookies_from_browser: Optional[str] = None
    base_glossary: Optional[str] = None
    remove: Optional[List[str]] = None


class OcrPreviewRequest(BaseModel):
    at: float = 60.0
    crop_x: Tuple[float, float] = (0.0, 1.0)
    crop_y: Tuple[float, float] = (0.78, 1.0)
    engine: Optional[str] = None
    min_conf: float = 0.3


class GlossaryItem(BaseModel):
    zh: str
    en: str
    count: Optional[int] = None
    new: Optional[bool] = None
    note: Optional[str] = None


class GlossaryUpdateRequest(BaseModel):
    items: List[GlossaryItem]


class ContextUpdateRequest(BaseModel):
    series_context: Optional[str] = None
    facts: Optional[str] = None
    context: Optional[str] = None


class SubtitleEditItem(BaseModel):
    id: int
    zh: Optional[str] = None
    en: Optional[str] = None
    start: Optional[float] = None
    end: Optional[float] = None


class SubtitlesUpdateRequest(BaseModel):
    model: Optional[str] = None
    edits: List[SubtitleEditItem]
    lead: float = 0.0


class RunPipelineRequest(BaseModel):
    model: Optional[str] = None
    engine: Optional[str] = None
    crop_x: Optional[List[float]] = None
    crop_y: Optional[List[float]] = None
    min_conf: Optional[float] = None
    sample_fps: Optional[float] = None
    jobs: Optional[int] = None
    ocr_workers: Optional[int] = None
    reader: Optional[str] = None
    text_thresh: Optional[int] = None
    min_gap: Optional[float] = None
    no_rescue: bool = False
    no_mux: bool = False
    no_auto_context: bool = False
    redo_ocr: bool = False
    base_glossary: Optional[str] = None
    use_facts: bool = True
    remove: List[str] = Field(default_factory=list)
    cookies_from_browser: Optional[str] = None
    max_height: int = 1080


class StepRequest(BaseModel):
    model: Optional[str] = None
    models: Optional[List[str]] = None  # for bakeoff
    engine: Optional[str] = None
    crop_x: Optional[List[float]] = None
    crop_y: Optional[List[float]] = None
    min_conf: Optional[float] = None
    sample_fps: Optional[float] = None
    text_thresh: Optional[int] = None
    no_gate: bool = False
    remove: List[str] = Field(default_factory=list)
    dry_run: bool = False
    force: bool = False
    fresh: bool = False
    batch: Optional[int] = None
    overlap: int = 8
    lead: float = 0.0
    chunk: Optional[int] = None
    base_glossary: Optional[str] = None
    keep_notes: bool = False
    use_facts: bool = True
    start: int = 0
    count: int = 100
    out_format: str = "mkv"
    url: Optional[str] = None
    max_height: int = 1080
    cookies_from_browser: Optional[str] = None


class ProfileUpdateRequest(BaseModel):
    provider: str = "openai"
    base_url: str
    api_key_env: str
    model: str
    model_hint: Optional[str] = None
    key_help: Optional[str] = None
    temperature: float = 0.3
    max_tokens: int = 8000
    batch: int = 60
    parallel: int = 1
    min_interval: float = 2.0
    timeout: int = 300
    reasoning_effort: Optional[str] = None
    reasoning_budget: Optional[int] = None
    extra_body: Optional[Dict[str, Any]] = None


class TestSetupRequest(BaseModel):
    model: str = "gemini"
    skip_test: bool = False
    keys: Optional[Dict[str, str]] = None


class ListModelsRequest(BaseModel):
    model: str = "gemini"
    keys: Optional[Dict[str, str]] = None


# --- Internal helpers ---

def _extract_url_env_vars(base_url: str) -> List[str]:
    vars_found: List[str] = []
    for m in ENV_VAR_IN_URL_RE.finditer(base_url or ""):
        name = m.group(1) or m.group(2)
        if name and name not in vars_found:
            vars_found.append(name)
    return vars_found


def _expand_url_with_env(base_url: str, env: Dict[str, str]) -> str:
    def repl(m: re.Match) -> str:
        name = m.group(1) or m.group(2)
        return env.get(name, m.group(0))

    return ENV_VAR_IN_URL_RE.sub(repl, base_url or "")


def _make_llm_isolated(name: str, profile: Dict[str, Any], byok_keys: Dict[str, str]):
    """Construct an LLM instance using merged env + BYOK keys without mutating global os.environ."""
    import threading
    from openai import OpenAI
    from daosub.llm.client import LLM

    merged_env = dict(os.environ)
    merged_env.update(byok_keys)

    key_env = profile.get("api_key_env") or ""
    key = merged_env.get(key_env, "") if key_env else "none"
    if not key:
        raise HTTPException(
            status_code=400,
            detail=f"Missing API key for '{name}' ({key_env}). Add it in Models & Keys or set the environment variable.",
        )
    raw_url = profile.get("base_url") or ""
    base_url = _expand_url_with_env(raw_url, merged_env)
    if "${" in base_url or "$" in base_url:
        missing_vars = _extract_url_env_vars(base_url)
        raise HTTPException(
            status_code=400,
            detail=f"Missing required variable(s) for '{name}' base_url: {', '.join(missing_vars)}",
        )

    llm = object.__new__(LLM)
    llm.name = name
    llm.p = dict(profile)
    llm.parallel = max(1, int(profile.get("parallel", 1)))
    llm.client = OpenAI(base_url=base_url or None, api_key=key, timeout=profile.get("timeout", 120), max_retries=0)
    llm._lock = threading.Lock()
    llm._next = 0.0
    return llm


def _parse_bakeoff_md(path: Path) -> Dict[str, Any]:
    """Parse bakeoff.md into structured stats + side-by-side rows for the UI."""
    text = path.read_text(encoding="utf-8")
    lines = text.splitlines()
    title = lines[0].lstrip("# ").strip() if lines else "Bakeoff"
    stats: List[Dict[str, str]] = []
    models: List[str] = []
    rows: List[Dict[str, Any]] = []

    section = "stats"
    for line in lines:
        if line.startswith("## Side by side"):
            section = "rows"
            continue
        if not line.startswith("|"):
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if not cells or all(set(c) <= set("-: ") for c in cells):
            continue
        if section == "stats":
            if cells[0].lower() == "model":
                continue
            if len(cells) >= 5:
                stats.append({
                    "model": cells[0],
                    "time_s": cells[1],
                    "missing": cells[2],
                    "flagged": cells[3],
                    "glossary_hits": cells[4],
                })
        else:
            if cells[0].lower() == "id":
                models = cells[2:]
                continue
            if len(cells) >= 2 + len(models):
                try:
                    cid = int(cells[0])
                except ValueError:
                    cid = cells[0]
                rows.append({
                    "id": cid,
                    "zh": cells[1],
                    "translations": {m: cells[2 + idx] for idx, m in enumerate(models)},
                })

    return {"title": title, "models": models, "stats": stats, "rows": rows, "raw_markdown": text}


def _load_models_raw(models_file: Path) -> Dict[str, Any]:
    if not models_file.exists():
        raise HTTPException(status_code=404, detail=f"models.json not found at {models_file}")
    return json.loads(models_file.read_text(encoding="utf-8"))


def build_router(config: WebConfig, job_manager: JobManager) -> APIRouter:
    router = APIRouter(prefix="/api")

    # =====================================================================
    # SYSTEM & SETTINGS
    # =====================================================================

    @router.get("/system")
    async def get_system():
        engines = available_ocr_engines()
        active_jobs = [j for j in job_manager.jobs.values() if j.status in ("queued", "running")]
        return {
            "platform": sys.platform,
            "python_version": sys.version.split()[0],
            "available_engines": engines,
            "default_engine": default_ocr_engine(),
            "has_ffmpeg": shutil.which("ffmpeg") is not None,
            "has_deno": shutil.which("deno") is not None,
            "allow_local_paths": config.allow_local_paths,
            "work_root": str(config.work_root),
            "models_file": str(config.models_file),
            "default_model": os.environ.get("SUBTRANS_MODEL", "gemini"),
            "active_jobs_count": len(active_jobs),
        }

    @router.get("/profiles")
    async def get_profiles(request: Request):
        byok = extract_byok_keys(request)
        profiles = load_profiles(config.models_file)
        env_vars: Dict[str, Dict[str, Any]] = {}
        items = []

        for name, p in profiles.items():
            key_env = p.get("api_key_env") or ""
            url_vars = _extract_url_env_vars(p.get("base_url") or "")
            required_vars = ([key_env] if key_env else []) + [v for v in url_vars if v != key_env]
            for v in required_vars:
                if v not in env_vars:
                    env_vars[v] = {
                        "name": v,
                        "in_server_env": bool(os.environ.get(v)),
                        "in_browser": bool(byok.get(v)),
                        "key_help": p.get("key_help", ""),
                        "is_secret": "KEY" in v or "TOKEN" in v or "SECRET" in v,
                    }
            missing = [v for v in required_vars if not (os.environ.get(v) or byok.get(v))]
            items.append({
                "name": name,
                **p,
                "required_env_vars": required_vars,
                "missing_env_vars": missing,
                "ready": len(missing) == 0,
            })

        return {"profiles": items, "env_vars": list(env_vars.values())}

    @router.put("/profiles/{name}")
    async def upsert_profile(name: str, payload: ProfileUpdateRequest):
        if not re.match(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$", name):
            raise HTTPException(status_code=400, detail="Invalid profile name")
        raw = _load_models_raw(config.models_file)
        entry: Dict[str, Any] = {
            "provider": payload.provider,
            "base_url": payload.base_url.strip(),
            "api_key_env": payload.api_key_env.strip(),
            "model": payload.model.strip(),
            "temperature": payload.temperature,
            "max_tokens": payload.max_tokens,
            "batch": payload.batch,
            "parallel": payload.parallel,
            "min_interval": payload.min_interval,
            "timeout": payload.timeout,
        }
        if payload.model_hint:
            entry["model_hint"] = payload.model_hint.strip()
        if payload.key_help:
            entry["key_help"] = payload.key_help.strip()
        if payload.reasoning_effort:
            entry["reasoning_effort"] = payload.reasoning_effort.strip()
        if payload.reasoning_budget is not None:
            entry["reasoning_budget"] = payload.reasoning_budget
        if payload.extra_body:
            entry["extra_body"] = payload.extra_body
        raw[name] = entry
        save_json(config.models_file, raw, indent=2)
        return {"ok": True, "name": name, "profile": entry}

    @router.delete("/profiles/{name}")
    async def delete_profile(name: str):
        raw = _load_models_raw(config.models_file)
        if name not in raw or name.startswith("_"):
            raise HTTPException(status_code=404, detail=f"Profile '{name}' not found")
        del raw[name]
        save_json(config.models_file, raw, indent=2)
        return {"ok": True}

    @router.post("/settings/test-setup")
    async def test_setup(payload: TestSetupRequest, request: Request):
        byok = extract_byok_keys(request, payload.keys)
        profiles = load_profiles(config.models_file)
        prof = profiles.get(payload.model)
        if not prof:
            raise HTTPException(status_code=404, detail=f"Model profile '{payload.model}' not found")

        checks = []
        checks.append({
            "label": "ffmpeg",
            "ok": shutil.which("ffmpeg") is not None,
            "fix": "brew install ffmpeg (or apt install ffmpeg)",
        })
        checks.append({
            "label": "deno (optional, for YouTube yt-dlp)",
            "ok": shutil.which("deno") is not None,
            "optional": True,
            "fix": "brew install deno",
        })
        mod_checks = [
            ("cv2", "opencv-python", False),
            ("numpy", "numpy", False),
            ("yt_dlp", "yt-dlp", False),
            ("openai", "openai", False),
            ("Vision", "pyobjc-framework-Vision", sys.platform != "darwin"),
            ("rapidocr_onnxruntime", "rapidocr-onnxruntime", sys.platform == "darwin"),
        ]
        for mod_name, pkg, opt in mod_checks:
            try:
                importlib.import_module(mod_name)
                ok = True
            except Exception:
                ok = False
            checks.append({"label": f"python: {mod_name}", "ok": ok, "optional": opt, "fix": f"pip install {pkg}"})

        merged_env = dict(os.environ)
        merged_env.update(byok)
        key_env = prof.get("api_key_env") or ""
        if key_env:
            checks.append({
                "label": f"API key ({key_env})",
                "ok": bool(merged_env.get(key_env)),
                "fix": f"Set {key_env} in Models & Keys or environment",
            })
        for v in _extract_url_env_vars(prof.get("base_url") or ""):
            checks.append({
                "label": f"URL variable ({v})",
                "ok": bool(merged_env.get(v)),
                "fix": f"Set {v} in Models & Keys or environment",
            })

        smoke = None
        if not payload.skip_test:
            missing_required = [c for c in checks if not c["ok"] and not c.get("optional")]
            if not missing_required:
                def _run_smoke():
                    from daosub.translation.translator import translate_cues

                    llm = _make_llm_isolated(payload.model, prof, byok)
                    cues = [
                        {"id": 1, "start": 0, "end": 2, "zh": "他已经结成金丹了"},
                        {"id": 2, "start": 2, "end": 4, "zh": "师兄，你的道心不稳"},
                    ]
                    t0 = time.time()
                    done, _, miss = translate_cues(
                        llm,
                        cues,
                        [{"zh": "金丹", "en": "Golden Core"}, {"zh": "道心", "en": "Dao heart"}],
                        "",
                        quiet=True,
                    )
                    lines = [{"zh": c["zh"], "en": done.get(c["id"], "(missing)")} for c in cues]
                    passed = "golden core" in done.get(1, "").lower() and not miss
                    return {"passed": passed, "elapsed_s": round(time.time() - t0, 2), "lines": lines}

                try:
                    smoke = await asyncio.to_thread(_run_smoke)
                except HTTPException:
                    raise
                except SystemExit as e:
                    smoke = {"passed": False, "error": str(e), "lines": []}
                except Exception as e:
                    smoke = {"passed": False, "error": str(e), "lines": []}

        return {"model": payload.model, "checks": checks, "smoke_test": smoke}

    @router.post("/settings/list-models")
    async def list_remote_models(payload: ListModelsRequest, request: Request):
        byok = extract_byok_keys(request, payload.keys)
        profiles = load_profiles(config.models_file)
        prof = profiles.get(payload.model)
        if not prof:
            raise HTTPException(status_code=404, detail=f"Model profile '{payload.model}' not found")

        def _fetch():
            llm = _make_llm_isolated(payload.model, prof, byok)
            return sorted(m.id for m in llm.client.models.list().data)

        try:
            ids = await asyncio.to_thread(_fetch)
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(status_code=502, detail=f"Could not list models from provider: {e}")
        return {"profile": payload.model, "models": ids}

    @router.get("/glossaries")
    async def get_reusable_glossaries():
        return {"glossaries": list_reusable_glossaries(config.work_root)}

    # =====================================================================
    # PROJECTS
    # =====================================================================

    @router.get("/projects")
    async def get_projects():
        projects = list_all_projects(config.work_root)
        for p in projects:
            active = job_manager.active_project_job(p["id"])
            p["active_job"] = active.to_dict() if active else None
        return {"projects": projects}

    @router.post("/projects/upload")
    async def upload_project_video(
        file: UploadFile = File(...),
        title: Optional[str] = Form(None),
    ):
        orig_name = file.filename or "video.mp4"
        ext = Path(orig_name).suffix.lower().lstrip(".")
        if ext not in VIDEO_EXTS:
            ext = "mp4"
        stem = Path(orig_name).stem or "video"
        project_id = slugify(stem, f"{orig_name}-{time.time()}")
        work = config.work_root / project_id
        work.mkdir(parents=True, exist_ok=True)
        dest = work / f"video.{ext}"
        try:
            with open(dest, "wb") as out_f:
                while True:
                    chunk = await file.read(1024 * 1024)
                    if not chunk:
                        break
                    out_f.write(chunk)
        finally:
            await file.close()
        (work / "context.txt").write_text(f"Video file name: {stem}\n", encoding="utf-8")
        write_project_settings(work, {"source": str(dest), "title": title or stem})
        return {"project": summarize_project(work, include_video_probe=True)}

    @router.post("/projects/link")
    async def link_project_video(payload: LinkLocalRequest):
        if not config.allow_local_paths:
            raise HTTPException(status_code=403, detail="Linking local filesystem paths is disabled on this server")
        try:
            work = link_local_video(config.work_root, payload.path, title=payload.title)
        except FileNotFoundError as e:
            raise HTTPException(status_code=404, detail=str(e))
        return {"project": summarize_project(work, include_video_probe=True)}

    @router.post("/projects/youtube")
    async def create_youtube_project(payload: YoutubeProjectRequest, request: Request):
        url = payload.url.strip()
        if not re.match(r"^https?://", url):
            raise HTTPException(status_code=400, detail="Please enter a valid http(s) URL")

        def _extract_meta():
            import yt_dlp
            from daosub.commands.download import write_meta

            opts: Dict[str, Any] = {"noplaylist": True, "quiet": True, "no_warnings": True}
            if payload.cookies_from_browser:
                opts["cookiesfrombrowser"] = (payload.cookies_from_browser,)
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(url, download=False)
            vid = info.get("id") or slugify(info.get("title") or "youtube", url)
            work = config.work_root / vid
            write_meta(work, info)
            return work, info

        try:
            work, info = await asyncio.to_thread(_extract_meta)
            title = info.get("title") or work.name
        except Exception as e:
            raise HTTPException(status_code=422, detail=f"Could not inspect URL with yt-dlp: {e}")

        write_project_settings(work, {
            "source": url,
            "title": title,
            "max_height": payload.max_height,
            "cookies_from_browser": payload.cookies_from_browser or "",
        })

        job_dict = None
        if payload.start_download:
            cli_args = ["download", url, "--work", str(work), "--max-height", str(payload.max_height)]
            if payload.cookies_from_browser:
                cli_args += ["--cookies-from-browser", payload.cookies_from_browser]
            job = await job_manager.start_job(work.name, "download", cli_args, extract_byok_keys(request))
            job_dict = job.to_dict()

        return {"project": summarize_project(work, include_video_probe=False), "job": job_dict}

    @router.get("/projects/{project_id}")
    async def get_project(project_id: str):
        work = safe_project_dir(config.work_root, project_id)
        data = summarize_project(work, include_video_probe=True)
        active = job_manager.active_project_job(project_id)
        data["active_job"] = active.to_dict(include_logs=True) if active else None
        data["recent_jobs"] = job_manager.list_jobs(project_id)[:10]
        return data

    @router.patch("/projects/{project_id}/settings")
    async def patch_project_settings(project_id: str, payload: ProjectSettingsPatch):
        work = safe_project_dir(config.work_root, project_id)
        updated = write_project_settings(work, payload.model_dump(exclude_none=True))
        return {"settings": updated}

    @router.delete("/projects/{project_id}")
    async def delete_project(project_id: str):
        work = safe_project_dir(config.work_root, project_id)
        active = job_manager.active_project_job(project_id)
        if active:
            await job_manager.cancel_job(active.id)
        shutil.rmtree(work)
        return {"ok": True}

    # =====================================================================
    # INTERACTIVE CROP PREVIEW & VIDEO STREAMING
    # =====================================================================

    @router.get("/projects/{project_id}/frame")
    async def get_video_frame(project_id: str, at: float = Query(60.0, ge=0.0)):
        work = safe_project_dir(config.work_root, project_id)
        video = find_video(work)
        if not video:
            raise HTTPException(status_code=404, detail="No video file found in this project yet")
        jpg, meta = await asyncio.to_thread(encode_frame_jpeg, video, at)
        return Response(
            content=jpg,
            media_type="image/jpeg",
            headers={
                "Cache-Control": "no-store",
                "X-Frame-Width": str(meta["width"]),
                "X-Frame-Height": str(meta["height"]),
                "X-Frame-Duration": str(meta["duration"]),
                "X-Frame-At": str(meta["at"]),
            },
        )

    @router.post("/projects/{project_id}/ocr-preview")
    async def post_ocr_preview(project_id: str, payload: OcrPreviewRequest):
        work = safe_project_dir(config.work_root, project_id)
        video = find_video(work)
        if not video:
            raise HTTPException(status_code=404, detail="No video file found in this project yet")
        engine = payload.engine or default_ocr_engine()
        try:
            result = await asyncio.to_thread(
                run_ocr_preview,
                video,
                payload.at,
                payload.crop_x,
                payload.crop_y,
                engine,
                payload.min_conf,
            )
        except SystemExit as e:
            raise HTTPException(status_code=400, detail=str(e))
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"OCR preview failed: {e}")
        return result

    @router.get("/projects/{project_id}/video")
    async def get_project_video(project_id: str, request: Request):
        work = safe_project_dir(config.work_root, project_id)
        video = find_video(work)
        if not video:
            raise HTTPException(status_code=404, detail="No video file found in this project")
        return stream_video_range(video, request)

    # =====================================================================
    # GLOSSARY, CONTEXT & SUBTITLE EDITORS
    # =====================================================================

    @router.get("/projects/{project_id}/glossary")
    async def get_glossary(project_id: str):
        work = safe_project_dir(config.work_root, project_id)
        p = work / "glossary.json"
        if not p.exists():
            return {"exists": False, "items": []}
        try:
            items = json.loads(p.read_text(encoding="utf-8"))
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"Failed to read glossary.json: {e}")
        return {"exists": True, "items": items if isinstance(items, list) else []}

    @router.put("/projects/{project_id}/glossary")
    async def put_glossary(project_id: str, payload: GlossaryUpdateRequest):
        work = safe_project_dir(config.work_root, project_id)
        cleaned = []
        seen = set()
        for item in payload.items:
            zh = item.zh.strip()
            en = item.en.strip()
            if not zh or not en or zh in seen:
                continue
            seen.add(zh)
            d: Dict[str, Any] = {"zh": zh, "en": en}
            if item.count is not None:
                d["count"] = item.count
            if item.new:
                d["new"] = True
            if item.note and item.note.strip():
                d["note"] = item.note.strip()
            cleaned.append(d)
        save_json(work / "glossary.json", cleaned)
        return {"ok": True, "count": len(cleaned), "items": cleaned}

    @router.get("/projects/{project_id}/context")
    async def get_context_files(project_id: str):
        work = safe_project_dir(config.work_root, project_id)
        sc = work / "series_context.txt"
        facts = work / "facts.txt"
        ctx = work / "context.txt"
        return {
            "series_context": sc.read_text(encoding="utf-8") if sc.exists() else "",
            "has_series_context": sc.exists(),
            "facts": facts.read_text(encoding="utf-8") if facts.exists() else "",
            "context": ctx.read_text(encoding="utf-8") if ctx.exists() else "",
        }

    @router.put("/projects/{project_id}/context")
    async def put_context_files(project_id: str, payload: ContextUpdateRequest):
        work = safe_project_dir(config.work_root, project_id)
        if payload.series_context is not None:
            sc = work / "series_context.txt"
            if payload.series_context.strip():
                sc.write_text(payload.series_context.rstrip() + "\n", encoding="utf-8")
            elif sc.exists():
                sc.unlink()
        if payload.facts is not None:
            fp = work / "facts.txt"
            if payload.facts.strip():
                fp.write_text(payload.facts.rstrip() + "\n", encoding="utf-8")
            elif fp.exists():
                fp.unlink()
        if payload.context is not None:
            (work / "context.txt").write_text(payload.context, encoding="utf-8")
        return {"ok": True}

    @router.get("/projects/{project_id}/subtitles")
    async def get_subtitles(project_id: str, model: Optional[str] = None):
        work = safe_project_dir(config.work_root, project_id)
        cues_path = work / "cues.json"
        if not cues_path.exists():
            return {"cues": [], "model": model, "available_models": [], "summary": {"total": 0, "translated": 0, "flagged": 0, "untranslated": 0, "long": 0}}
        cues = json.loads(cues_path.read_text(encoding="utf-8"))

        # Discover available model translation outputs
        avail = sorted({
            p.name[len("en.") : -len(".partial.json")]
            if p.name.endswith(".partial.json")
            else p.name[len("en.") : -len(".json")]
            for p in work.glob("en.*.json")
        })
        chosen = model if (model and model in avail) else (avail[0] if avail else model)

        en_map: Dict[int, str] = {}
        flagged_ids: set[int] = set()
        if chosen:
            final_json = work / f"en.{chosen}.json"
            partial_json = work / f"en.{chosen}.partial.json"
            if final_json.exists():
                raw_en = json.loads(final_json.read_text(encoding="utf-8"))
                en_map = {int(k): v for k, v in raw_en.items()}
            elif partial_json.exists():
                raw_p = json.loads(partial_json.read_text(encoding="utf-8"))
                done = raw_p.get("done", raw_p) if isinstance(raw_p, dict) else {}
                en_map = {int(k): v for k, v in done.items() if str(k).isdigit()}
                for fid in raw_p.get("flagged", []) if isinstance(raw_p, dict) else []:
                    try:
                        flagged_ids.add(int(fid))
                    except ValueError:
                        pass
            rev = work / f"review.{chosen}.txt"
            if rev.exists():
                for line in rev.read_text(encoding="utf-8").splitlines():
                    m = re.match(r"^(\d+)\s+\d{2}:\d{2}:", line)
                    if m:
                        flagged_ids.add(int(m.group(1)))

        merged = []
        n_translated = n_flagged = n_untranslated = n_long = 0
        for c in cues:
            cid = int(c["id"])
            en = en_map.get(cid, "")
            is_untranslated = bool(en.startswith("[untranslated]"))
            is_flagged = cid in flagged_ids or en.startswith("[?]")
            dur = round(float(c["end"]) - float(c["start"]), 3)
            is_long = dur > 8.0
            if en and not is_untranslated:
                n_translated += 1
            if is_flagged:
                n_flagged += 1
            if is_untranslated:
                n_untranslated += 1
            if is_long:
                n_long += 1
            merged.append({
                "id": cid,
                "start": c["start"],
                "end": c["end"],
                "start_ts": ts(c["start"]),
                "end_ts": ts(c["end"]),
                "duration": dur,
                "zh": c["zh"],
                "en": en,
                "flagged": is_flagged,
                "untranslated": is_untranslated,
                "long": is_long,
            })

        return {
            "model": chosen,
            "available_models": avail,
            "cues": merged,
            "summary": {
                "total": len(merged),
                "translated": n_translated,
                "flagged": n_flagged,
                "untranslated": n_untranslated,
                "long": n_long,
            },
        }

    @router.put("/projects/{project_id}/subtitles")
    async def put_subtitles(project_id: str, payload: SubtitlesUpdateRequest):
        work = safe_project_dir(config.work_root, project_id)
        cues_path = work / "cues.json"
        if not cues_path.exists():
            raise HTTPException(status_code=404, detail="cues.json not found")
        cues = json.loads(cues_path.read_text(encoding="utf-8"))
        edits_by_id = {e.id: e for e in payload.edits}

        cues_changed = False
        for c in cues:
            ed = edits_by_id.get(int(c["id"]))
            if not ed:
                continue
            if ed.zh is not None and ed.zh != c["zh"]:
                c["zh"] = ed.zh
                cues_changed = True
            if ed.start is not None and ed.start != c["start"]:
                c["start"] = ed.start
                cues_changed = True
            if ed.end is not None and ed.end != c["end"]:
                c["end"] = ed.end
                cues_changed = True

        if cues_changed:
            save_json(cues_path, cues)
            write_srt(work / "cues.zh.srt", cues, "zh", wrap=0)

        en_updated = False
        if payload.model:
            en_path = work / f"en.{payload.model}.json"
            partial_path = work / f"en.{payload.model}.partial.json"
            texts: Dict[int, str] = {}
            if en_path.exists():
                texts = {int(k): v for k, v in json.loads(en_path.read_text(encoding="utf-8")).items()}
            elif partial_path.exists():
                raw_p = json.loads(partial_path.read_text(encoding="utf-8"))
                done = raw_p.get("done", raw_p) if isinstance(raw_p, dict) else {}
                texts = {int(k): v for k, v in done.items() if str(k).isdigit()}

            for cid, ed in edits_by_id.items():
                if ed.en is not None:
                    texts[cid] = ed.en
                    en_updated = True

            if en_updated or cues_changed:
                save_json(en_path, {str(k): v for k, v in texts.items()})
                write_srt(work / f"en.{payload.model}.srt", cues, texts, lead=payload.lead)
                if partial_path.exists():
                    try:
                        pdata = json.loads(partial_path.read_text(encoding="utf-8"))
                        if isinstance(pdata, dict) and isinstance(pdata.get("done"), dict):
                            for cid, ed in edits_by_id.items():
                                if ed.en is not None:
                                    pdata["done"][str(cid)] = ed.en
                            save_json(partial_path, pdata)
                    except Exception:
                        pass

        return {"ok": True, "cues_changed": cues_changed, "en_updated": en_updated}

    @router.get("/projects/{project_id}/bakeoff")
    async def get_bakeoff(project_id: str):
        work = safe_project_dir(config.work_root, project_id)
        md_path = work / "bakeoff.md"
        if not md_path.exists():
            return {"exists": False, "models": [], "stats": [], "rows": []}
        data = _parse_bakeoff_md(md_path)
        data["exists"] = True
        return data

    @router.get("/projects/{project_id}/download/{filename}")
    async def download_artifact(project_id: str, filename: str):
        work = safe_project_dir(config.work_root, project_id)
        if "/" in filename or "\\" in filename or filename in (".", ".."):
            raise HTTPException(status_code=400, detail="Invalid filename")
        target = (work / filename).resolve()
        if target.parent != work.resolve() or not target.is_file():
            raise HTTPException(status_code=404, detail=f"Artifact '{filename}' not found")
        return FileResponse(path=str(target), filename=target.name)

    # =====================================================================
    # PIPELINE & STEP EXECUTION
    # =====================================================================

    @router.post("/projects/{project_id}/run")
    async def run_full_pipeline(project_id: str, payload: RunPipelineRequest, request: Request):
        work = safe_project_dir(config.work_root, project_id)
        if job_manager.active_project_job(project_id):
            raise HTTPException(status_code=409, detail="A job is already running for this project")

        settings = read_project_settings(work)
        video = find_video(work)
        source = str(video) if video else settings.get("source", "")
        if not source:
            raise HTTPException(status_code=400, detail="Project has no video file or source URL")

        model = payload.model or settings.get("model") or os.environ.get("SUBTRANS_MODEL", "gemini")
        engine = payload.engine or settings.get("engine") or default_ocr_engine()
        crop_x = payload.crop_x or settings.get("crop_x") or [0.0, 1.0]
        crop_y = payload.crop_y or settings.get("crop_y") or [0.78, 1.0]
        min_conf = payload.min_conf if payload.min_conf is not None else settings.get("min_conf", 0.3)
        sample_fps = payload.sample_fps if payload.sample_fps is not None else settings.get("sample_fps", 4.0)
        text_thresh = payload.text_thresh if payload.text_thresh is not None else settings.get("text_thresh", 200)
        min_gap = payload.min_gap if payload.min_gap is not None else settings.get("min_gap", 20.0)
        base_glossary = payload.base_glossary if payload.base_glossary is not None else settings.get("base_glossary", "")
        removes = payload.remove if payload.remove else settings.get("remove", [])

        # Persist settings for next time
        write_project_settings(work, {
            "model": model,
            "engine": engine,
            "crop_x": crop_x,
            "crop_y": crop_y,
            "min_conf": min_conf,
            "sample_fps": sample_fps,
            "text_thresh": text_thresh,
            "min_gap": min_gap,
            "no_rescue": payload.no_rescue,
            "no_mux": payload.no_mux,
            "no_auto_context": payload.no_auto_context,
            "base_glossary": base_glossary,
            "remove": removes,
        })

        # Notice: `cmd_run` computes its own work subdir from `source` when given a local file path,
        # so when we already have an initialized project work directory with a video inside it,
        # we run a tiny helper sequence OR if source is already inside `work`, wait:
        # Let's check cmd_run! cmd_run hashes `path` to compute work dir -> that would create a DIFFERENT dir!
        # Good catch!! Instead, we pass `--work-dir` or run our dedicated `web-run` helper?
        # Even better: let's add an optional `--work` flag to `cmd_run` in `daosub/cli.py` and `daosub/commands/run.py`
        # so `python -m daosub run <source> --work <exact_work_dir>` uses the exact project folder!
        cli_args = [
            "run", source,
            "--work", str(work),
            "--model", model,
            "--models-file", str(config.models_file),
            "--engine", engine,
            "--crop-x", str(crop_x[0]), str(crop_x[1]),
            "--crop-y", str(crop_y[0]), str(crop_y[1]),
            "--min-conf", str(min_conf),
            "--sample-fps", str(sample_fps),
            "--text-thresh", str(text_thresh),
            "--min-gap", str(min_gap),
            "--max-height", str(payload.max_height),
        ]
        if payload.jobs:
            cli_args += ["--jobs", str(payload.jobs)]
        if payload.ocr_workers:
            cli_args += ["--ocr-workers", str(payload.ocr_workers)]
        if payload.reader:
            cli_args += ["--reader", payload.reader]
        if payload.no_rescue:
            cli_args.append("--no-rescue")
        if payload.no_mux:
            cli_args.append("--no-mux")
        if payload.no_auto_context:
            cli_args.append("--no-auto-context")
        if payload.redo_ocr:
            cli_args.append("--redo-ocr")
        if base_glossary:
            cli_args += ["--base-glossary", base_glossary]
        facts_path = work / "facts.txt"
        if payload.use_facts and facts_path.exists():
            cli_args += ["--facts", str(facts_path)]
        if payload.cookies_from_browser:
            cli_args += ["--cookies-from-browser", payload.cookies_from_browser]
        for r in removes:
            if r.strip():
                cli_args += ["--remove", r.strip()]

        job = await job_manager.start_job(project_id, "run", cli_args, extract_byok_keys(request))
        return {"job": job.to_dict()}

    @router.post("/projects/{project_id}/steps/{step}")
    async def run_single_step(project_id: str, step: str, payload: StepRequest, request: Request):
        work = safe_project_dir(config.work_root, project_id)
        if job_manager.active_project_job(project_id):
            raise HTTPException(status_code=409, detail="A job is already running for this project")

        settings = read_project_settings(work)
        video = find_video(work)
        model = payload.model or settings.get("model") or os.environ.get("SUBTRANS_MODEL", "gemini")
        engine = payload.engine or settings.get("engine") or default_ocr_engine()
        crop_x = payload.crop_x or settings.get("crop_x") or [0.0, 1.0]
        crop_y = payload.crop_y or settings.get("crop_y") or [0.78, 1.0]
        removes = payload.remove if payload.remove else settings.get("remove", [])

        ctx_path = work / "series_context.txt"
        if not ctx_path.exists():
            ctx_path = work / "context.txt"
        ctx_args = ["--context", str(ctx_path)] if ctx_path.exists() else []

        if step == "download":
            url = payload.url or settings.get("source", "")
            if not url or not re.match(r"^https?://", url):
                raise HTTPException(status_code=400, detail="Valid URL required for download step")
            cli_args = ["download", url, "--work", str(work), "--max-height", str(payload.max_height)]
            if payload.cookies_from_browser:
                cli_args += ["--cookies-from-browser", payload.cookies_from_browser]
            if payload.force:
                cli_args.append("--force")

        elif step == "ocr":
            if not video:
                raise HTTPException(status_code=400, detail="No video file in project")
            cli_args = [
                "ocr", str(video), "--work", str(work),
                "--engine", engine,
                "--crop-x", str(crop_x[0]), str(crop_x[1]),
                "--crop-y", str(crop_y[0]), str(crop_y[1]),
                "--min-conf", str(payload.min_conf if payload.min_conf is not None else settings.get("min_conf", 0.3)),
                "--sample-fps", str(payload.sample_fps if payload.sample_fps is not None else settings.get("sample_fps", 4.0)),
                "--text-thresh", str(payload.text_thresh if payload.text_thresh is not None else settings.get("text_thresh", 200)),
            ]
            if payload.no_gate:
                cli_args.append("--no-gate")
            for r in removes:
                if r.strip():
                    cli_args += ["--remove", r.strip()]

        elif step == "clean":
            cli_args = ["clean", "--work", str(work)]
            for r in removes:
                if r.strip():
                    cli_args += ["--remove", r.strip()]
            if payload.dry_run:
                cli_args.append("--dry-run")

        elif step == "context":
            cli_args = ["context", "--work", str(work), "--model", model, "--models-file", str(config.models_file)]
            if payload.chunk:
                cli_args += ["--chunk", str(payload.chunk)]
            if payload.force:
                cli_args.append("--force")
            base_g = payload.base_glossary or settings.get("base_glossary")
            if (work / "glossary.json").exists():
                cli_args += ["--glossary", str(work / "glossary.json")]
            elif base_g:
                cli_args += ["--glossary", base_g]
            if payload.use_facts and (work / "facts.txt").exists():
                cli_args += ["--facts", str(work / "facts.txt")]

        elif step == "glossary":
            cli_args = ["glossary", "--work", str(work), "--model", model, "--models-file", str(config.models_file)] + ctx_args
            base_g = payload.base_glossary if payload.base_glossary is not None else settings.get("base_glossary")
            if base_g:
                cli_args += ["--base-glossary", base_g]
            if payload.keep_notes:
                cli_args.append("--keep-notes")
            if payload.chunk:
                cli_args += ["--chunk", str(payload.chunk)]

        elif step == "translate":
            cli_args = [
                "translate", "--work", str(work), "--model", model, "--models-file", str(config.models_file),
                "--overlap", str(payload.overlap), "--lead", str(payload.lead),
            ] + ctx_args
            if payload.batch:
                cli_args += ["--batch", str(payload.batch)]
            if payload.fresh:
                cli_args.append("--fresh")

        elif step == "mux":
            if not video:
                raise HTTPException(status_code=400, detail="No video file in project")
            srt = work / f"en.{model}.srt"
            if not srt.exists():
                srts = sorted(work.glob("en.*.srt"))
                if not srts:
                    raise HTTPException(status_code=400, detail="No translated English .srt found yet")
                srt = srts[0]
            ext = "mp4" if payload.out_format == "mp4" else "mkv"
            out_file = work / f"final.{ext}"
            cli_args = ["mux", str(video), str(srt), str(out_file)]

        elif step == "bakeoff":
            models_list = [m.strip() for m in (payload.models or []) if m.strip()]
            if len(models_list) < 2:
                raise HTTPException(status_code=400, detail="Select at least 2 model profiles for a bakeoff")
            cli_args = [
                "bakeoff", "--work", str(work), "--models-file", str(config.models_file),
                "--models", ",".join(models_list),
                "--start", str(payload.start),
                "--count", str(payload.count),
                "--batch", str(payload.batch or 40),
                "--overlap", str(payload.overlap),
            ] + ctx_args

        else:
            raise HTTPException(status_code=400, detail=f"Unknown step '{step}'")

        job = await job_manager.start_job(project_id, step, cli_args, extract_byok_keys(request))
        return {"job": job.to_dict()}

    # =====================================================================
    # JOBS & LIVE SSE LOG STREAMING
    # =====================================================================

    @router.get("/jobs")
    async def list_jobs(project_id: Optional[str] = None):
        return {"jobs": job_manager.list_jobs(project_id)}

    @router.get("/jobs/{job_id}")
    async def get_job(job_id: str):
        job = job_manager.get_job(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        return job.to_dict(include_logs=True)

    @router.post("/jobs/{job_id}/cancel")
    async def cancel_job(job_id: str):
        job = await job_manager.cancel_job(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        return {"job": job.to_dict()}

    @router.get("/jobs/{job_id}/events")
    async def stream_job_events(job_id: str, request: Request):
        job = job_manager.get_job(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")

        q = job_manager.subscribe(job)

        async def event_stream():
            try:
                # Replay snapshot + existing logs first
                yield f"event: status\ndata: {json.dumps(job.to_dict(), ensure_ascii=False)}\n\n"
                for idx, line in enumerate(list(job.logs), start=1):
                    yield f"event: log\ndata: {json.dumps({'line': line, 'index': idx}, ensure_ascii=False)}\n\n"
                if job.status not in ("queued", "running"):
                    yield f"event: done\ndata: {json.dumps(job.to_dict(), ensure_ascii=False)}\n\n"
                    return
                while True:
                    if await request.is_disconnected():
                        break
                    try:
                        event_name, payload = await asyncio.wait_for(q.get(), timeout=15.0)
                        yield f"event: {event_name}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"
                        if event_name == "done":
                            break
                    except asyncio.TimeoutError:
                        yield ": keepalive\n\n"
            finally:
                job_manager.unsubscribe(job, q)

        return StreamingResponse(
            event_stream(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )

    return router

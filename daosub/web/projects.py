"""Project (work folder) discovery, metadata inspection, settings persistence, and artifact helpers."""

import hashlib
import json
import re
import shutil
from pathlib import Path
from typing import Any, Dict, List, Optional

from daosub.cleaning.ad_patterns import AD_WORDS, SUSPECT
from daosub.constants import VIDEO_EXTS
from daosub.utils.files import find_video, save_json
from daosub.web.config import REPO_ROOT

DEFAULT_PROJECT_SETTINGS: Dict[str, Any] = {
    "source": "",
    "title": "",
    "model": "gemini",
    "engine": "",
    "crop_x": [0.0, 1.0],
    "crop_y": [0.78, 1.0],
    "min_conf": 0.3,
    "sample_fps": 4.0,
    "text_thresh": 200,
    "min_gap": 20.0,
    "no_rescue": False,
    "no_mux": False,
    "no_auto_context": False,
    "max_height": 1080,
    "cookies_from_browser": "",
    "base_glossary": "",
    "remove": [],
}


def slugify(name: str, salt: str = "") -> str:
    base = re.sub(r"[^\w\-]+", "_", name)[:40].strip("_") or "video"
    if salt:
        h = hashlib.md5(salt.encode("utf-8")).hexdigest()[:6]
        return f"{base}-{h}"
    return base


def read_project_settings(work: Path) -> Dict[str, Any]:
    cfg = dict(DEFAULT_PROJECT_SETTINGS)
    p = work / "web_config.json"
    if p.exists():
        try:
            loaded = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                cfg.update(loaded)
        except Exception:
            pass
    if not cfg.get("title"):
        ctx = work / "context.txt"
        if ctx.exists():
            first = ctx.read_text(encoding="utf-8", errors="replace").splitlines()
            for line in first[:3]:
                if line.startswith("Video title:"):
                    cfg["title"] = line.split(":", 1)[1].strip()
                    break
                if line.startswith("Video file name:"):
                    cfg["title"] = line.split(":", 1)[1].strip()
                    break
    return cfg


def write_project_settings(work: Path, patch: Dict[str, Any]) -> Dict[str, Any]:
    work.mkdir(parents=True, exist_ok=True)
    cfg = read_project_settings(work)
    for k, v in patch.items():
        if k in DEFAULT_PROJECT_SETTINGS and v is not None:
            cfg[k] = v
    save_json(work / "web_config.json", cfg, indent=2)
    return cfg


def probe_video_safe(video: Optional[Path]) -> Optional[Dict[str, Any]]:
    if not video or not video.exists():
        return None
    try:
        from daosub.ocr.video_reader import video_info
        fps, nframes, w, h = video_info(str(video))
        duration = round(nframes / fps, 2) if fps and nframes else 0.0
        return {
            "filename": video.name,
            "size_bytes": video.stat().st_size,
            "fps": round(fps, 3),
            "frames": nframes,
            "width": w,
            "height": h,
            "duration": duration,
        }
    except Exception:
        try:
            size = video.stat().st_size
        except OSError:
            size = 0
        return {"filename": video.name, "size_bytes": size, "fps": 0, "frames": 0, "width": 0, "height": 0, "duration": 0}


def list_translation_models(work: Path) -> List[Dict[str, Any]]:
    """Return translation progress & finished files per model in a work folder."""
    models: Dict[str, Dict[str, Any]] = {}
    for p in sorted(work.glob("en.*.json")):
        if p.name.endswith(".partial.json"):
            m = p.name[len("en.") : -len(".partial.json")]
            entry = models.setdefault(m, {"model": m, "has_srt": False, "has_json": False, "has_partial": False, "translated_count": 0, "flagged_count": 0, "untranslated_count": 0})
            entry["has_partial"] = True
            try:
                data = json.loads(p.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    done = data.get("done", data)
                    if isinstance(done, dict):
                        entry["translated_count"] = max(entry["translated_count"], len(done))
                    flagged = data.get("flagged", [])
                    if isinstance(flagged, list):
                        entry["flagged_count"] = max(entry["flagged_count"], len(flagged))
            except Exception:
                pass
        else:
            m = p.name[len("en.") : -len(".json")]
            entry = models.setdefault(m, {"model": m, "has_srt": False, "has_json": False, "has_partial": False, "translated_count": 0, "flagged_count": 0, "untranslated_count": 0})
            entry["has_json"] = True
            try:
                data = json.loads(p.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    entry["translated_count"] = len(data)
                    entry["untranslated_count"] = sum(1 for v in data.values() if isinstance(v, str) and v.startswith("[untranslated]"))
            except Exception:
                pass
    for p in sorted(work.glob("en.*.srt")):
        m = p.name[len("en.") : -len(".srt")]
        entry = models.setdefault(m, {"model": m, "has_srt": False, "has_json": False, "has_partial": False, "translated_count": 0, "flagged_count": 0, "untranslated_count": 0})
        entry["has_srt"] = True
    for m, entry in models.items():
        rev = work / f"review.{m}.txt"
        if rev.exists():
            try:
                entry["flagged_count"] = rev.read_text(encoding="utf-8").count("\n  zh: ")
            except Exception:
                pass
    return sorted(models.values(), key=lambda x: (not x["has_srt"], x["model"]))


def summarize_project(work: Path, include_video_probe: bool = False) -> Dict[str, Any]:
    """Build a complete status snapshot for one work folder."""
    video = find_video(work)
    settings = read_project_settings(work)

    has_samples = (work / "samples.json").exists()
    cues_path = work / "cues.json"
    has_cues = cues_path.exists()
    cue_count = 0
    long_cues = 0
    suspect_cues = 0
    if has_cues:
        try:
            cues = json.loads(cues_path.read_text(encoding="utf-8"))
            cue_count = len(cues)
            long_cues = sum(1 for c in cues if (c.get("end", 0) - c.get("start", 0)) > 8.0)
            suspect_cues = sum(1 for c in cues if SUSPECT.search(c.get("zh", "")) or AD_WORDS.search(c.get("zh", "")))
        except Exception:
            pass

    has_brief = (work / "series_context.txt").exists()
    glossary_path = work / "glossary.json"
    has_glossary = glossary_path.exists()
    glossary_count = 0
    glossary_new_count = 0
    if has_glossary:
        try:
            gl = json.loads(glossary_path.read_text(encoding="utf-8"))
            if isinstance(gl, list):
                glossary_count = len(gl)
                glossary_new_count = sum(1 for g in gl if isinstance(g, dict) and g.get("new"))
        except Exception:
            pass

    translations = list_translation_models(work)
    has_translation = any(t["has_srt"] for t in translations)
    has_partial_translation = any(t["has_partial"] or t["has_json"] for t in translations)
    has_mux = (work / "final.mkv").exists() or (work / "final.mp4").exists()
    has_bakeoff = (work / "bakeoff.md").exists()

    timing = None
    timing_path = work / "timing.json"
    if timing_path.exists():
        try:
            timing = json.loads(timing_path.read_text(encoding="utf-8"))
        except Exception:
            pass

    try:
        mtime = max(
            [work.stat().st_mtime] + [f.stat().st_mtime for f in work.iterdir() if f.is_file() and not f.name.startswith(".")]
        )
    except Exception:
        mtime = work.stat().st_mtime if work.exists() else 0

    artifacts = sorted(
        f.name
        for f in work.iterdir()
        if f.is_file()
        and (
            f.suffix.lower() in (".srt", ".mkv", ".mp4", ".md")
            or f.name in ("glossary.json", "series_context.txt", "cues.json")
        )
        and not f.name.startswith("video.")
    )

    return {
        "id": work.name,
        "title": settings.get("title") or work.name,
        "updated_at": mtime,
        "settings": settings,
        "video": probe_video_safe(video) if include_video_probe else ({"filename": video.name} if video else None),
        "steps": {
            "video": video is not None,
            "ocr": has_samples,
            "clean": has_cues and (work / "cues.raw.json").exists(),
            "cues": has_cues,
            "brief": has_brief,
            "glossary": has_glossary,
            "translate": has_translation,
            "translate_partial": has_partial_translation,
            "mux": has_mux,
        },
        "stats": {
            "cue_count": cue_count,
            "long_cues": long_cues,
            "suspect_cues": suspect_cues,
            "glossary_count": glossary_count,
            "glossary_new_count": glossary_new_count,
        },
        "translations": translations,
        "has_bakeoff": has_bakeoff,
        "timing": timing,
        "artifacts": artifacts,
    }


def list_all_projects(work_root: Path) -> List[Dict[str, Any]]:
    if not work_root.exists():
        return []
    dirs = [d for d in work_root.iterdir() if d.is_dir() and not d.name.startswith(".")]
    projects = [summarize_project(d, include_video_probe=False) for d in dirs]
    projects.sort(key=lambda p: p["updated_at"], reverse=True)
    return projects


def list_reusable_glossaries(work_root: Path) -> List[Dict[str, Any]]:
    """Find glossary.json files in projects and repo root for --base-glossary reuse."""
    found: List[Dict[str, Any]] = []
    if work_root.exists():
        for d in sorted(work_root.iterdir()):
            g = d / "glossary.json"
            if d.is_dir() and g.exists():
                try:
                    items = json.loads(g.read_text(encoding="utf-8"))
                    count = len(items) if isinstance(items, list) else 0
                except Exception:
                    count = 0
                found.append({
                    "label": f"{d.name} ({count} terms)",
                    "path": str(g.resolve()),
                    "project_id": d.name,
                    "count": count,
                })
    for g in sorted(REPO_ROOT.glob("*glossary*.json")):
        if g.is_file():
            try:
                items = json.loads(g.read_text(encoding="utf-8"))
                count = len(items) if isinstance(items, list) else 0
            except Exception:
                count = 0
            found.append({
                "label": f"{g.name} ({count} terms)",
                "path": str(g.resolve()),
                "project_id": None,
                "count": count,
            })
    return found


def link_local_video(work_root: Path, raw_path: str, title: Optional[str] = None) -> Path:
    path = Path(raw_path.replace("file://", "", 1)).expanduser().resolve()
    if not path.is_file():
        raise FileNotFoundError(f"File not found: {path}")
    project_id = slugify(path.stem, str(path))
    work = work_root / project_id
    work.mkdir(parents=True, exist_ok=True)
    if not find_video(work):
        ext = path.suffix.lower()
        link = work / (f"video{ext}" if ext[1:] in VIDEO_EXTS else "video.mp4")
        try:
            link.symlink_to(path)
        except OSError:
            shutil.copy2(path, link)
    if not (work / "context.txt").exists():
        (work / "context.txt").write_text(f"Video file name: {path.stem}\n", encoding="utf-8")
    write_project_settings(work, {"source": str(path), "title": title or path.stem})
    return work

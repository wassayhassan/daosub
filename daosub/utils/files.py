"""Reading and writing the files in a work folder (samples.json, cues.json, glossary.json, ...).
Each loader stops with a clear message if its file is not there yet; find_video() locates the video.
"""

import json
import sys
from pathlib import Path
from daosub.constants import VIDEO_EXTS


# Saves Python data (lists and dictionaries) into a .json file. ensure_ascii=False keeps Chinese characters
# readable instead of turning them into \u codes.
def save_json(path, data, indent=1):
    Path(path).write_text(json.dumps(data, ensure_ascii=False, indent=indent), encoding="utf-8")


# Small helpers that read the files in a work folder. Each stops with a clear message if the file isn't there yet.
def load_cues(work):
    p = Path(work) / "cues.json"
    if not p.exists():
        sys.exit(f"{p} not found. Run the 'ocr' command first.")
    return json.loads(p.read_text(encoding="utf-8"))


def load_samples(work):
    p = Path(work) / "samples.json"
    if not p.exists():
        sys.exit(f"{p} not found. Run 'ocr' (or 'run ... --redo-ocr') first.")
    return json.loads(p.read_text(encoding="utf-8"))


def load_glossary(work):
    p = Path(work) / "glossary.json"
    if not p.exists():
        print("note: no glossary.json found; translating without one.", file=sys.stderr)
        return []
    return json.loads(p.read_text(encoding="utf-8"))


def load_context(path):
    return Path(path).read_text(encoding="utf-8") if path else ""


# Finds the video inside a work folder by trying the known file types.
def find_video(work):
    for ext in VIDEO_EXTS:
        p = Path(work) / f"video.{ext}"
        if p.exists():
            return p
    return None

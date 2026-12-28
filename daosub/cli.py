"""The command-line menu: reads what you type (e.g. `python subtrans.py run video.mp4 --model sophea`),
picks the command and hands it the options. Each add_argument(...) defines one option.
To add a new command: write commands/<name>.py with cmd_<name>(a), then register it in main() below.
"""

import argparse
import os
import re
import sys
from pathlib import Path
from daosub.commands.bakeoff import cmd_bakeoff
from daosub.commands.clean import cmd_clean
from daosub.commands.context import cmd_context
from daosub.commands.download import cmd_download
from daosub.commands.glossary import cmd_glossary
from daosub.commands.models import cmd_models
from daosub.commands.mux import cmd_mux
from daosub.commands.ocr import cmd_ocr
from daosub.commands.preview import cmd_preview
from daosub.commands.run import cmd_run
from daosub.commands.setup import cmd_setup
from daosub.commands.translate import cmd_translate
from daosub.commands.web import cmd_web
from daosub.llm.errors import QuotaExhausted

# The overview text shown by `python subtrans.py -h`.
PROGRAM_HELP = """
subtrans - hard-coded Chinese subtitles -> OCR -> glossary-locked, context-aware
translation -> SRT. Built for cultivation (xianxia/xuanhuan) series on a Mac.
OCR runs on the Mac (Apple Vision); the language model runs in the cloud through any OpenAI-compatible API
(profiles in models.json: Gemini free tier by default, Qwen4-Max via QwenCloud). Set the profile's API key
environment variable and go; pick a profile with --model or SUBTRANS_MODEL.

Commands:
  setup     one-time: check tools and the API key, run a smoke test
  models    list the model IDs your API key can use (find the right "model" for models.json)
  run       everything for a YouTube URL or a local video file: OCR -> clean -> glossary -> translate
  download  fetch a video with yt-dlp
  preview   save/inspect the subtitle crop at a timestamp (tune the crop first)
  ocr       read the subtitles from the video -> WORK/samples.json, cues.json, cues.zh.srt
  clean     remove burned-in ad banners and rebuild the cues from the raw OCR samples
  context   write a series brief (premise, characters, relationships) from the transcript
  glossary  bootstrap a term glossary with an LLM -> WORK/glossary.json (edit it!)
  translate translate cues with one model        -> WORK/en.<model>.srt
  bakeoff   run several models on the same slice -> WORK/bakeoff.md
  mux       attach an SRT to the video as a soft subtitle track (ffmpeg)
  web       start the FastAPI backend server for the Next.js web UI

Files in a work folder:
  samples.json   every OCR reading (time, text). The source of truth; 'clean' rebuilds cues from it.
  cues.raw.json  cues before ad removal (for find_gaps.py)
  cues.json      final Chinese cues (id, start, end, zh)
  glossary.json  terms the translation must use
  en.<model>.partial.json  translation progress (resumes automatically)
  en.<model>.srt the English subtitles
"""


# The command-line menu. 'argparse' reads what you type (for example: python subtrans.py run video.mp4 --model
# sophea), decides which command to run (preview, ocr, run...) and passes the options on. Each add_argument(...)
# below defines one option.
def main(argv=None):
    default_models = str(Path(__file__).resolve().parent.parent / "models.json")
    ap = argparse.ArgumentParser(description=PROGRAM_HELP, formatter_class=argparse.RawDescriptionHelpFormatter)
    # Each command (preview, ocr, clean, ...) is a 'sub-parser' with its own options.
    sub = ap.add_subparsers(dest="cmd", required=True)

    # Option groups shared by several commands, defined once here and reused below: video/crop options, OCR speed
    # options, and AI model options.
    def video_args(p, with_video=True):
        if with_video:
            p.add_argument("video")
            p.add_argument("--work", default="work", help="working directory for all outputs")
        p.add_argument("--engine", choices=["vision", "rapid"], default="vision")
        p.add_argument("--crop-y", type=float, nargs=2, default=[0.78, 1.0], metavar=("TOP", "BOTTOM"),
                       help="subtitle strip as fractions of the frame height (default: bottom 22%%)")
        p.add_argument("--crop-x", type=float, nargs=2, default=[0.0, 1.0], metavar=("LEFT", "RIGHT"))
        p.add_argument("--min-conf", type=float, default=0.3, help="drop OCR results below this confidence")

    def ocr_speed_args(p):
        p.add_argument("--sample-fps", type=float, default=4.0, help="readings per second")
        p.add_argument("--jobs", type=int, default=max(1, min(8, (os.cpu_count() or 2) // 2)),
                       help="video segments read at the same time, one process each (default: half the CPU cores, max 8)")
        p.add_argument("--ocr-workers", type=int, default=2, help="OCR calls in parallel within each segment")
        p.add_argument("--reader", choices=["ffmpeg", "opencv"], default="ffmpeg",
                       help="frame reader: ffmpeg (hardware decoding, default) or opencv")

    def llm_args(p):
        p.add_argument("--work", default="work")
        p.add_argument("--models-file", default=default_models)
        p.add_argument("--context", help="text file: series synopsis, characters, relationships")
        p.add_argument("--model", default=os.environ.get("SUBTRANS_MODEL", "gemini"))

    p = sub.add_parser("preview", help=cmd_preview.__doc__)
    video_args(p)
    p.add_argument("--at", type=float, default=60.0, help="timestamp in seconds")
    p.set_defaults(fn=cmd_preview)

    p = sub.add_parser("ocr", help=cmd_ocr.__doc__)
    video_args(p)
    ocr_speed_args(p)
    p.add_argument("--text-thresh", type=int, default=200, help="gray level counted as subtitle text pixels")
    p.add_argument("--min-text-ratio", type=float, default=0.002, help="below this share of text pixels = no subtitle")
    p.add_argument("--change-thresh", type=float, default=0.1,
                   help="share of the subtitle's text pixels that must change to count as a new picture")
    p.add_argument("--no-gate", action="store_true", help="OCR every sample (slower, most robust)")
    p.add_argument("--from", dest="t_from", type=float, metavar="SEC", help="re-read only from this second")
    p.add_argument("--to", dest="t_to", type=float, metavar="SEC", help="re-read only up to this second")
    p.add_argument("--sim", type=float, default=0.75, help="text similarity to merge samples into one cue")
    p.add_argument("--min-votes", type=int, default=2, help="drop cues seen in fewer samples than this")
    p.add_argument("--remove", action="append", metavar="REGEX", help="extra ad/watermark regex to strip (repeatable)")
    p.set_defaults(fn=cmd_ocr)

    p = sub.add_parser("clean", help=cmd_clean.__doc__)
    p.add_argument("--work", default="work")
    p.add_argument("--remove", action="append", metavar="REGEX", help="extra regex to strip (repeatable)")
    p.add_argument("--dry-run", action="store_true", help="show what would change, write nothing")
    p.set_defaults(fn=cmd_clean)

    p = sub.add_parser("context", help=cmd_context.__doc__)
    p.add_argument("--work", default="work")
    p.add_argument("--models-file", default=default_models)
    p.add_argument("--model", default=os.environ.get("SUBTRANS_MODEL", "gemini"))
    p.add_argument("--chunk", type=int, default=600, help="cues read per model call")
    p.add_argument("--glossary", help="glossary.json to ground names in (default: <work>/glossary.json if present)")
    p.add_argument("--facts", help="text file of things you know are true (who the protagonist is, relationships...)")
    p.add_argument("--force", action="store_true", help="regenerate even if series_context.txt exists")
    p.set_defaults(fn=cmd_context)

    p = sub.add_parser("glossary", help=cmd_glossary.__doc__)
    llm_args(p)
    p.add_argument("--base-glossary", help="earlier season's glossary.json: its terms win; only new terms are added")
    p.add_argument("--keep-notes", action="store_true", help="keep the model's notes on new terms (dropped by default)")
    p.add_argument("--chunk", type=int, default=500)
    p.add_argument("--max-tokens", type=int, default=6000, help="cap on each reply (stops runaway term lists)")
    p.set_defaults(fn=cmd_glossary)

    p = sub.add_parser("translate", help="translate cues.json -> en.<model>.srt (resumes automatically)")
    llm_args(p)
    p.add_argument("--batch", type=int, default=None, help="cues per request (default: the profile's \"batch\", else 40)")
    p.add_argument("--overlap", type=int, default=8, help="context lines shown before/after each batch")
    p.add_argument("--fresh", action="store_true", help="ignore saved progress and translate everything again")
    p.add_argument("--lead", type=float, default=0.0,
                   help="shift subtitles this many seconds earlier (timing is already frame-exact; default 0)")
    p.set_defaults(fn=cmd_translate)

    p = sub.add_parser("bakeoff", help=cmd_bakeoff.__doc__)
    llm_args(p)
    p.add_argument("--models", required=True, help="comma-separated profile names")
    p.add_argument("--start", type=int, default=0, help="index of first cue in the test slice (0-based)")
    p.add_argument("--count", type=int, default=100)
    p.add_argument("--batch", type=int, default=40)
    p.add_argument("--overlap", type=int, default=8)
    p.set_defaults(fn=cmd_bakeoff)

    p = sub.add_parser("mux", help=cmd_mux.__doc__)
    p.add_argument("video")
    p.add_argument("srt")
    p.add_argument("out", help="output file; .mkv keeps SRT as-is, .mp4 uses mov_text")
    p.set_defaults(fn=cmd_mux)

    p = sub.add_parser("models", help=cmd_models.__doc__)
    p.add_argument("--model", default=os.environ.get("SUBTRANS_MODEL", "gemini"))
    p.add_argument("--models-file", default=default_models)
    p.set_defaults(fn=cmd_models)

    p = sub.add_parser("setup", help="check tools and the API key, smoke test")
    p.add_argument("--model", default=os.environ.get("SUBTRANS_MODEL", "gemini"))
    p.add_argument("--models-file", default=default_models)
    p.add_argument("--skip-model", action="store_true", help=argparse.SUPPRESS)  # nothing to download any more
    p.add_argument("--skip-test", action="store_true", help="skip the translation smoke test")
    p.set_defaults(fn=cmd_setup)

    p = sub.add_parser("download", help="fetch a video with yt-dlp")
    p.add_argument("url")
    p.add_argument("--work", default="work")
    p.add_argument("--max-height", type=int, default=1080)
    p.add_argument("--cookies-from-browser", help="e.g. safari, chrome, firefox (for age/region-restricted videos)")
    p.add_argument("--force", action="store_true")
    p.set_defaults(fn=cmd_download)

    p = sub.add_parser("run", help=cmd_run.__doc__)
    p.add_argument("source", help="YouTube URL, or path to a local video file")
    p.add_argument("--work-root", default="work", help="each video gets work-root/<video id or file name>/")
    p.add_argument("--work", help="explicit working directory (overrides --work-root/<slug>)")
    p.add_argument("--model", default=os.environ.get("SUBTRANS_MODEL", "gemini"))
    p.add_argument("--models-file", default=default_models)
    p.add_argument("--max-height", type=int, default=1080)
    p.add_argument("--cookies-from-browser")
    video_args(p, with_video=False)
    ocr_speed_args(p)
    p.add_argument("--context", help="series brief text file (default: auto-written from the transcript)")
    p.add_argument("--glossary", help="use this glossary.json as-is (skips term discovery)")
    p.add_argument("--base-glossary", help="earlier season's glossary.json: keep its terms, add new ones")
    p.add_argument("--facts", help="text file of known-true facts used when writing the series brief")
    p.add_argument("--pause-glossary", action="store_true", help="pause so you can edit glossary.json")
    p.add_argument("--no-auto-context", action="store_true",
                   help="don't write a series brief from the transcript when no --context is given")
    p.add_argument("--redo-ocr", action="store_true", help="read the subtitles again even if done before")
    p.add_argument("--no-mux", action="store_true", help="only write the SRT, no video file")
    p.add_argument("--yes", action="store_true", help=argparse.SUPPRESS)  # kept so old commands still work
    p.add_argument("--text-thresh", type=int, default=200, help="gray level counted as subtitle text pixels")
    p.add_argument("--min-gap", type=float, default=20,
                   help="stretches without subtitles at least this long (s) are re-read more carefully")
    p.add_argument("--no-rescue", action="store_true", help="don't re-read stretches without subtitles")
    p.add_argument("--remove", action="append", metavar="REGEX", help="extra ad text regex to strip (repeatable)")
    p.set_defaults(fn=cmd_run)

    p = sub.add_parser("web", help=cmd_web.__doc__)
    p.add_argument("--host", default="127.0.0.1", help="bind host (use 0.0.0.0 for Docker/LAN)")
    p.add_argument("--port", type=int, default=8000, help="API port (default: 8000)")
    p.add_argument("--work-root", default="work", help="working directory root for projects")
    p.add_argument("--models-file", default=default_models)
    p.add_argument("--reload", action="store_true", help="auto-reload backend on Python file changes")
    p.add_argument("--no-local-paths", action="store_true", help="disable linking arbitrary local file paths (for hosted deployments)")
    p.set_defaults(fn=cmd_web)

    # Read what the user typed, then run the chosen command. If the quota or credit runs out, stop cleanly with a
    # helpful message.
    a = ap.parse_args(argv)
    try:
        a.fn(a)
    except QuotaExhausted as e:
        detail = re.sub(r"\s+", " ", str(e))[:300]
        sys.exit(f"[model profile: {getattr(a, 'model', '?')}] the API said: {detail}\n"
                 "The API's quota or credit is used up (daily limit, free allowance, or account balance). Everything done so far is "
                 "saved: run the same command again after the quota resets, or add credit / switch --model, and it continues where it stopped.")

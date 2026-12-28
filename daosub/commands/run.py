"""Command `run`: everything for one video in order: get video -> OCR -> clean -> series brief -> glossary ->
translate -> attach to video. Each step is skipped when its result already exists, so a rerun resumes.
It only calls the other commands; the actual work lives in them.
"""

import hashlib
import re
import shutil
import sys
from pathlib import Path
from daosub.commands.download import write_meta, ydl_opts
from daosub.commands.run_support import preflight, rescue_gaps, summary
from daosub.constants import VIDEO_EXTS
from daosub.utils.files import find_video, load_cues
from daosub.utils.timing import StepTimer, stamp


# COMMAND 'run': does everything for one video: get the video, OCR (once), clean, series brief, glossary,
# translate, attach to video.
# Each step is skipped if its result file already exists, so running the same command again resumes where it
# stopped.
def cmd_run(a):
    """End to end: get the video, OCR (once), clean, context, glossary, translate, optionally mux."""
    from daosub.cli import main  # imported here, not at the top of the file, to avoid a circular import
    src = a.source
    explicit_work = getattr(a, "work", None)
    # The input can be a web link (downloaded first) or a file on your Mac.
    if re.match(r"^https?://", src):  # YouTube, or anything else yt-dlp supports
        import yt_dlp
        with yt_dlp.YoutubeDL(ydl_opts(a, quiet=True)) as ydl:
            info = ydl.extract_info(src, download=False)
        work = Path(explicit_work) if explicit_work else (Path(a.work_root) / info["id"])
        write_meta(work, info)
        print(f"== {info.get('title', info['id'])}\n   work dir: {work}")
        main(["download", src, "--work", str(work), "--max-height", str(a.max_height)]
             + (["--cookies-from-browser", a.cookies_from_browser] if a.cookies_from_browser else []))
    else:  # local video file: work dir named after the file (unless --work is given), video linked rather than copied
        path = Path(src.replace("file://", "", 1)).expanduser().resolve()
        if not path.is_file():
            sys.exit(f"'{src}' is not a URL and no such file exists")
        if explicit_work:
            work = Path(explicit_work)
        else:
            slug = re.sub(r"[^\w\-]+", "_", path.stem)[:40].strip("_") or "video"
            work = Path(a.work_root) / f"{slug}-{hashlib.md5(str(path).encode()).hexdigest()[:6]}"
        work.mkdir(parents=True, exist_ok=True)
        if not find_video(work):
            ext = path.suffix.lower()
            link = work / (f"video{ext}" if ext[1:] in VIDEO_EXTS else "video.mp4")
            try:
                link.symlink_to(path)
            except OSError:
                shutil.copy(path, link)
        if not (work / "context.txt").exists():
            (work / "context.txt").write_text(f"Video file name: {path.stem}\n", encoding="utf-8")
        print(f"== {path.name}\n   work dir: {work}")
    w, video = str(work), str(find_video(work))
    removes = [x for r in (a.remove or []) for x in ("--remove", r)]
    ocr_args = ["--engine", a.engine, "--sample-fps", str(a.sample_fps), "--jobs", str(a.jobs),
                "--ocr-workers", str(a.ocr_workers), "--reader", a.reader,
                "--crop-y", str(a.crop_y[0]), str(a.crop_y[1]), "--crop-x", str(a.crop_x[0]), str(a.crop_x[1])]

    # 1. OCR, only once per video (it is the slow part); --redo-ocr forces it
    tm = StepTimer(work)
    tm.begin("ocr")
    print(f"\n[{stamp()}] STEP 1/6: reading the subtitles (OCR, local)" + ("" if a.redo_ocr or not (work / "samples.json").exists() else " - already done, skipping"), file=sys.stderr)
    if a.redo_ocr or not (work / "samples.json").exists():
        main(["ocr", video, "--work", w, "--text-thresh", str(a.text_thresh)] + ocr_args + removes)
    # 2. ads (does nothing on a video without them), then a second, more sensitive look at empty stretches
    tm.begin("clean")
    print(f"\n[{stamp()}] STEP 2/6: cleaning ads and re-reading empty stretches", file=sys.stderr)
    main(["clean", "--work", w] + removes)
    if not a.no_rescue:
        rescue_gaps(a, work, video, ocr_args, removes)
    cues = load_cues(w)
    if len(cues) < 10:
        print(f"WARNING: only {len(cues)} cues found. Unless this is a very short clip, the crop is wrong: run "
              f"'preview', adjust --crop-y, then rerun with --redo-ocr.", file=sys.stderr)
    preflight(cues)

    # 3. context: --context file, else an auto-written series brief, else the video title/file name
    tm.begin("brief")
    print(f"\n[{stamp()}] STEP 3/6: series brief (API; skipped if series_context.txt exists)", file=sys.stderr)
    ctx = a.context
    if not ctx:
        sc = work / "series_context.txt"
        if not sc.exists() and not a.no_auto_context:
            main(["context", "--work", w, "--model", a.model, "--models-file", a.models_file]
                 + (["--glossary", a.glossary or a.base_glossary] if (a.glossary or a.base_glossary) else [])
                 + (["--facts", a.facts] if a.facts else []))
        ctx = str(sc) if sc.exists() else (str(work / "context.txt") if (work / "context.txt").exists() else None)
    llm_args = ["--work", w, "--models-file", a.models_file] + (["--context", ctx] if ctx else [])

    # 4. glossary: --glossary as-is, else made once (kept on reruns, so your edits survive)
    tm.begin("glossary")
    print(f"\n[{stamp()}] STEP 4/6: glossary (API; skipped if glossary.json exists)", file=sys.stderr)
    if a.glossary:
        shutil.copy(a.glossary, work / "glossary.json")
    elif not (work / "glossary.json").exists():
        main(["glossary", "--model", a.model] + llm_args
             + (["--base-glossary", a.base_glossary] if a.base_glossary else []))
    if a.pause_glossary and sys.stdin.isatty():
        input(f"Edit {work / 'glossary.json'} now if you like, then press Enter to translate... ")

    # 5. translate (resumes automatically), 6. optional soft-sub video
    tm.begin("translate")
    print(f"\n[{stamp()}] STEP 5/6: translating (API, resumes from saved progress)", file=sys.stderr)
    main(["translate", "--model", a.model] + llm_args)
    tm.begin("mux")
    print(f"\n[{stamp()}] STEP 6/6: " + ("attaching the subtitles to the video" if not a.no_mux else "done (no video requested)"), file=sys.stderr)
    if not a.no_mux:
        main(["mux", video, str(work / f"en.{a.model}.srt"), str(work / "final.mkv")])
        print(f"\nDone. Video with English soft subs: {work / 'final.mkv'}")
    print(f"Subtitles: {work / f'en.{a.model}.srt'}")
    tm.finish()
    summary(work, a.model, video, a.min_gap)

"""Command `ocr`: read all subtitles of a video (parallel segments) -> samples.json, cues.json.
"""

import json
import sys
import time
from pathlib import Path
from daosub.constants import OPEN_HINT
from daosub.ocr.segments import OCR_OPTS, ocr_segment
from daosub.ocr.video_reader import video_info
from daosub.subtitles.cues import build_cues
from daosub.subtitles.srt import ts, write_srt
from daosub.utils.files import save_json


# COMMAND 'ocr': reads all subtitles of a video. It splits the video into segments, OCRs them in parallel, and
# saves samples.json (every raw reading) and cues.json (finished subtitles).
def cmd_ocr(a):
    """Read the subtitles. Writes samples.json (all readings) and a first cues.json; 'clean' refines it.
    The video is split into --jobs segments read at the same time in separate processes (one per CPU core pair).
    With --from/--to only that range is read again and spliced into the existing samples.json."""
    work = Path(a.work)
    work.mkdir(parents=True, exist_ok=True)
    partial = a.t_from is not None or a.t_to is not None
    sp = work / "samples.json"
    if partial and not sp.exists():
        sys.exit("--from/--to redoes part of an earlier OCR; run the full ocr first")
    fps, nframes, _, _ = video_info(a.video)
    lo = a.t_from or 0.0
    hi = a.t_to if a.t_to is not None else nframes / fps
    jobs = max(1, min(a.jobs, int((hi - lo) // 60) or 1))  # segments of at least a minute
    opts = {k: getattr(a, k) for k in OCR_OPTS}
    t0 = time.time()
    if jobs == 1:
        samples, n_ocr, dt = ocr_segment(opts, a.video, a.t_from, a.t_to)
    else:
        import multiprocessing
        from concurrent.futures import ProcessPoolExecutor
        cuts = [lo + (hi - lo) * k / jobs for k in range(jobs + 1)]
        bounds = [(cuts[k], cuts[k + 1] if k < jobs - 1 else a.t_to) for k in range(jobs)]  # last one: to the end
        print(f"reading {ts(lo)[:8]} - {ts(hi)[:8]} in {jobs} parallel segments...", file=sys.stderr)
        # "spawn": Apple's frameworks must not be copied into a forked process
        with ProcessPoolExecutor(jobs, mp_context=multiprocessing.get_context("spawn")) as pool:
            futs = [pool.submit(ocr_segment, opts, a.video, b0, b1, True) for b0, b1 in bounds]
            for k, f in enumerate(futs):
                f.result()
                print(f"  segment {k + 1}/{jobs} done ({(time.time() - t0) / 60:.1f} min)", file=sys.stderr)
        parts = [f.result() for f in futs]
        samples = [x for part in parts for x in part[0]]
        n_ocr, dt = sum(part[1] for part in parts), parts[0][2]
    if not samples:
        sys.exit(f"no frames could be read from {a.video}\n{OPEN_HINT}")
    if partial:
        S = json.loads(sp.read_text(encoding="utf-8"))
        lo, hi = a.t_from or 0.0, a.t_to if a.t_to is not None else float("inf")
        S["samples"] = sorted([s for s in S["samples"] if not lo <= s[0] < hi] + samples, key=lambda s: s[0])
        print(f"re-read {ts(lo)} - {ts(min(hi, samples[-1][0] if samples else lo))}")
    else:
        S = {"dt": dt, "sim": a.sim, "min_votes": a.min_votes, "samples": samples}
    # Save every raw reading. 'clean' can always rebuild the cues from this file.
    save_json(sp, S, indent=None)
    cues = build_cues(S["samples"], S["dt"], S["sim"], S["min_votes"])
    save_json(work / "cues.json", cues)
    write_srt(work / "cues.zh.srt", cues, "zh", wrap=0)
    print(f"{len(cues)} cues from {len(samples)} samples ({n_ocr} OCR calls) in {(time.time() - t0) / 60:.1f} min")

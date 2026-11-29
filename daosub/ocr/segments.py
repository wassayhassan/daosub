"""Reading one stretch of the video. Long videos are cut into segments that run in parallel processes.
  ocr_segment()  OCR one time range and return its readings
  OCR_OPTS       the settings every worker process needs
  WARMUP         seconds read before each segment so edge subtitles are timed like any other
"""

import sys
from pathlib import Path
from daosub.cleaning.ad_patterns import strip_ads
from daosub.constants import CJK
from daosub.ocr.engines import make_ocr
from daosub.ocr.subtitle_reader import read_subtitles
from daosub.ocr.video_reader import iter_frames


# The settings that must be handed to each OCR worker process.
OCR_OPTS = ("work", "engine", "min_conf", "remove", "crop_x", "crop_y", "sample_fps", "ocr_workers", "reader",
            "text_thresh", "min_text_ratio", "change_thresh", "no_gate")


WARMUP = 1.0  # seconds read before each segment, so its first subtitle is timed as exactly as any other


# Reads the subtitles of one stretch of the video (lo to hi seconds). For long videos several segments run at
# once, each in its own process (one per pair of CPU cores).
def ocr_segment(opts, video, lo, hi, quiet=False):
    """Read the subtitles between lo and hi seconds (hi=None: to the end). Runs in its own process when the video is
    split across CPU cores; reading starts WARMUP seconds early and those samples are dropped.
    Returns (samples, number of OCR calls, sample interval)."""
    import types
    a = types.SimpleNamespace(**opts)
    a.quiet = quiet
    raw_ocr = make_ocr(a.engine, a.min_conf)
    extra = tuple(a.remove or ())

    errors = []

    # Wrapper around the OCR engine: remove ads and ignore readings with no Chinese. One failed call is counted
    # but doesn't stop the run.
    def ocr(crop):  # runs in a worker thread; one failed call must not end the whole run
        try:
            text = strip_ads(raw_ocr(crop), extra)
        except Exception as e:
            errors.append(e)
            return ""
        return text if CJK.search(text) else ""

    # read a little before and after the segment, so the subtitles at its edges are timed like any other
    start = max(0.0, lo - WARMUP) if lo else 0.0
    stop = hi + WARMUP if hi is not None else None
    frames, expected = iter_frames(video, a, start, stop)
    samples, n_ocr, dt = read_subtitles(frames, ocr, a, expected)
    # Safety net: if ffmpeg stopped early and the end of the video would be lost, redo it with the slower OpenCV
    # reader.
    if a.reader == "ffmpeg" and len(samples) < 0.95 * expected:  # safety net: never lose the end of a video
        print(f"ffmpeg reader stopped early ({len(samples)} of ~{expected} samples; see "
              f"{Path(a.work) / f'ffmpeg-{int(start)}.log'}). Reading again with OpenCV.", file=sys.stderr)
        a.reader = "opencv"
        frames, expected = iter_frames(video, a, start, stop)
        samples, n_ocr, dt = read_subtitles(frames, ocr, a, expected)
    if errors:
        print(f"WARNING: {len(errors)} OCR calls failed and were treated as 'no text' (first error: {errors[0]!r}). "
              f"If this number is large, rerun with --jobs 1 --ocr-workers 1.", file=sys.stderr)
    keep = [x for x in samples if x[0] >= (lo or 0.0) and (hi is None or x[0] < hi)]
    return keep, n_ocr, dt

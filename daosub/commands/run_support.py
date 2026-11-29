"""Helpers for the `run` command.
  preflight()        warn about lines that still look like ads
  empty_stretches()  find long stretches without subtitles
  rescue_gaps()      read those stretches again with the most sensitive settings
  summary()          short health check printed after a finished run
"""

import json
import sys
from daosub.cleaning.ad_patterns import SUSPECT
from daosub.ocr.video_reader import video_info
from daosub.subtitles.srt import ts
from daosub.utils.files import load_cues, load_samples, save_json


# Prints a note if some lines still look like ads (they may be real dialogue, so it only warns).
def preflight(cues):
    """Note anything that still looks like an ad (no pause: real dialogue about gambling is common)."""
    hits = [c for c in cues if SUSPECT.search(c["zh"])]
    if hits:
        print(f"note: {len(hits)} lines mention web addresses or gambling words, e.g. {hits[0]['zh']!r}. Usually "
              f"real dialogue; if they are ads, add --remove \"PHRASE\" to the command and run it again.",
              file=sys.stderr)


# Finds long stretches with no subtitle (opening songs, silent scenes, or subtitles that were missed).
def empty_stretches(cues, duration, min_gap):
    """(start, end) of every stretch of at least min_gap seconds without a subtitle."""
    edges = [0.0] + [x for c in cues for x in (c["start"], c["end"])] + [max(duration, cues[-1]["end"] if cues else 0)]
    return [(edges[k], edges[k + 1]) for k in range(0, len(edges) - 1, 2) if edges[k + 1] - edges[k] >= min_gap]


# Reads those empty stretches once more with the most sensitive settings, to catch dim or faded subtitles the fast
# pass skipped. Each stretch is tried only once per video.
def rescue_gaps(a, work, video, ocr_args, removes):
    """Read long stretches without subtitles once more, with the most sensitive settings: every reading OCR'd (no
    skipping) and dimmer text counted. Catches dim, yellow or faded subtitles the fast pass skipped. Each stretch
    is tried once per video (remembered in samples.json), so reruns don't repeat it."""
    from daosub.cli import main  # imported here, not at the top of the file, to avoid a circular import
    S = load_samples(work)
    tried = [tuple(r) for r in S.get("rescued", [])]
    fps, nframes, _, _ = video_info(video)
    duration = nframes / fps if nframes else (S["samples"][-1][0] if S["samples"] else 0.0)
    cues = load_cues(work)
    gaps = [(lo, hi) for lo, hi in empty_stretches(cues, duration, a.min_gap)
            if not any(l0 <= lo + 1 and hi - 1 <= h0 for l0, h0 in tried)]
    if not gaps:
        return
    print(f"re-reading {len(gaps)} stretches without subtitles ({sum(h - l for l, h in gaps) / 60:.1f} min) "
          f"with more sensitive settings...", file=sys.stderr)
    for lo, hi in gaps:
        main(["ocr", video, "--work", str(work), "--from", f"{lo:.3f}", "--to", f"{hi:.3f}", "--no-gate",
              "--text-thresh", str(min(a.text_thresh, 150))] + ocr_args + removes)
    S = load_samples(work)
    S["rescued"] = tried + [list(g) for g in gaps]
    save_json(work / "samples.json", S, indent=None)
    main(["clean", "--work", str(work)] + removes)
    found = len(load_cues(work)) - len(cues)
    print(f"  found {found} more lines there" if found > 0 else "  nothing more there: those stretches have no "
          "readable subtitles (silent scenes, opening, credits)", file=sys.stderr)


# Prints a short health check after a finished run.
def summary(work, model, video, min_gap):
    """A short health check of the finished episode (the same checks as find_gaps.py)."""
    cues = load_cues(work)
    texts = json.loads((work / f"en.{model}.json").read_text(encoding="utf-8"))
    fps, nframes, _, _ = video_info(video)
    gaps = empty_stretches(cues, nframes / fps if nframes else 0.0, min_gap)
    long = [c for c in cues if c["end"] - c["start"] > 8]
    untranslated = [k for k, v in texts.items() if v.startswith("[untranslated]")]
    review = work / f"review.{model}.txt"
    n_review = review.read_text(encoding="utf-8").count("\n  zh: ") if review.exists() else 0
    print("\n== Check")
    print(f"  {len(cues)} subtitles | {len(untranslated)} untranslated | {len(long)} suspiciously long | "
          f"{n_review} guessed (bad OCR)")
    if gaps:
        print(f"  {len(gaps)} stretches of {min_gap:.0f}+ s without subtitles, already re-read once: "
              + ", ".join(f"{ts(lo)[:8]}-{ts(hi)[:8]}" for lo, hi in gaps[:6]) + (" ..." if len(gaps) > 6 else ""))
        print("    (normal for opening/ending songs and scenes without dialogue)")
    if untranslated:
        print(f"  ! {len(untranslated)} lines stayed untranslated: their Chinese is garbled. They show as "
              f"'[untranslated] ...' in the SRT.")
    if long:
        print(f"  ! {len(long)} lines stay on screen over 8 s, e.g. at {ts(long[0]['start'])[:8]}: possibly several "
              f"lines read as one. Worth a look; send the output to Claude if it's many.")
    if n_review:
        print(f"  lines the model had to guess are listed in {review} (optional to check)")
    if not untranslated and not long:
        print("  all good")

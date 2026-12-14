"""Gluing back subtitles that were split but say the same thing.

  merge_repeated_text()  join neighbouring cues whose English text is identical, whose Chinese differs slightly, and
                         that touch (or nearly touch)

Why this is needed: the OCR can read one on-screen line as two slightly different Chinese strings (a misread
character, a flicker), so the cue builder starts a new cue. The translator then gives both the same English, and the
viewer sees the same line vanish and come back. Change this file to tune how aggressively such repeats are joined.
"""


# Two cues in a row with exactly the same English and (almost) no gap between them are one subtitle that was cut in
# two, not a character saying the same thing twice. 'gap' is the largest pause (in seconds) that still counts as
# "the same subtitle"; 0 turns the merging off.
def merge_repeated_text(cues, texts, gap=0.5):
    """Return a new list of cues where neighbouring cues with identical translated text (and a pause of at most
    `gap` seconds between them) are joined into one that runs from the first start to the last end.
    `texts` maps cue id -> English text and is not changed; each merged cue keeps the id of its first piece."""
    if gap <= 0:
        return [dict(c) for c in cues]
    out = []
    for c in cues:
        text = (texts.get(c["id"]) or "").strip()
        if out:
            prev = out[-1]
            prev_text = (texts.get(prev["id"]) or "").strip()
            # Identical Chinese as well means a character really said it twice: keep both. Only a split caused by the
            # OCR reading the same line two slightly different ways (different Chinese, same English) is joined.
            if text and text == prev_text and c["start"] - prev["end"] <= gap and c.get("zh") != prev.get("zh"):
                prev["end"] = max(prev["end"], c["end"])
                continue
        out.append(dict(c))
    return out

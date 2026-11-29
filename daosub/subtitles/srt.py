"""Writing subtitle (.srt) files.
  ts(sec)       seconds -> SRT time text (01:02:05,500)
  write_srt()   writes a whole .srt file from cues
Change this file if the subtitle FILE FORMAT should change (line wrapping, numbering, time shift).
"""

import textwrap
from pathlib import Path


# Converts seconds (for example 3725.5) into the SRT time format HH:MM:SS,mmm (01:02:05,500).
def ts(sec):
    ms = int(round(max(sec, 0) * 1000))
    # divmod(a, b) returns (how many times b fits in a, the remainder). We peel off hours, then minutes, then
    # seconds.
    h, ms = divmod(ms, 3600000)
    m, ms = divmod(ms, 60000)
    s, ms = divmod(ms, 1000)
    return f"{h:02}:{m:02}:{s:02},{ms:03}"


# Writes a subtitle (.srt) file. An SRT is plain text: a number, a time range, the text, then a blank line,
# repeated. 'texts' says what to write for each cue; 'wrap' breaks long lines at about 42 characters.
def write_srt(path, cues, texts, wrap=42, lead=0.0):
    """texts: {cue id: text}, or the name of a cue field such as "zh".
    lead: optional shift, in seconds, to show subtitles earlier (cue times are already measured to the frame,
    so this is normally 0); the shift never overlaps the previous cue."""
    # blocks collects the finished SRT entries; prev_end remembers where the previous subtitle ended.
    blocks, prev_end = [], 0.0
    for c in cues:
        start = min(max(c["start"] - lead, prev_end), c["start"]) if lead else c["start"]
        prev_end = c["end"]
        t = texts.get(c["id"]) if isinstance(texts, dict) else c.get(texts)
        if not t:
            continue
        # Break long lines so they fit on the screen.
        if wrap:
            t = "\n".join(textwrap.wrap(t, wrap)) or t
        # One SRT entry: its number, 'start --> end', then the text.
        blocks.append(f"{len(blocks) + 1}\n{ts(start)} --> {ts(c['end'])}\n{t}\n")
    Path(path).write_text("\n".join(blocks), encoding="utf-8")

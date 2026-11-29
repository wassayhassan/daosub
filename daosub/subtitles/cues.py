"""Turning raw OCR readings into timed subtitles ('cues').
  same_line()        do two readings show the same subtitle?
  build_cues()       merge consecutive readings into cues with start/end times and a majority-vote text
  merge_neighbours() glue back near-identical neighbouring cues
A cue is a dict: {"id", "start", "end", "zh"}. Change this file to tune how readings become cues.
"""

import difflib
from collections import Counter
from daosub.constants import CJK


# OCR reads the same subtitle many times with small mistakes. This decides whether two readings show the SAME
# subtitle (a similarity score from 0 to 1; at least 'sim' means same). Words both readings share, like a banner,
# are ignored first so a shared banner can't make different lines look alike.
def same_line(a, b, sim=0.75):
    """Do two OCR readings show the same subtitle? Text both share (an ad banner, a watermark) is set aside
    first: a long banner would otherwise make every line shown with it look 75% identical."""
    if a == b:
        return True
    if difflib.SequenceMatcher(None, a.replace(" ", ""), b.replace(" ", "")).ratio() < sim:
        return False
    common = set(a.split()) & set(b.split())
    ra = "".join(t for t in a.split() if t not in common)
    rb = "".join(t for t in b.split() if t not in common)
    if not ra or not rb:  # one side has nothing besides the shared part
        return len(CJK.findall(ra + rb)) <= 1
    return difflib.SequenceMatcher(None, ra, rb).ratio() >= 0.5


# Turns the raw stream of OCR readings (one every 0.25 s) into 'cues': one entry per subtitle with start time, end
# time and text. Consecutive readings of the same line are merged. If OCR read it slightly differently each time,
# the reading seen most often wins (a 'vote').
def build_cues(samples, dt, sim=0.75, min_votes=2):
    """samples: [time_sec, text, onset_sec, cont, until_sec] in time order, dt seconds apart (see read_subtitles).
    Consecutive readings of the same line become one cue; its text is the reading seen most often (OCR noise
    loses the vote). A cue starts at the onset of its first reading and ends at the 'until' of its last one,
    i.e. on the frames where the Chinese subtitle appeared and disappeared."""
    # cues = the finished subtitles. cur = the subtitle we are building right now.
    cues, cur = [], None

    # Finish the current subtitle at time 'end' and add it to the list. It is kept only if it was seen at least
    # min_votes times, otherwise it was probably an OCR flicker.
    def close(end):
        nonlocal cur
        if cur and cur["n"] >= min_votes:  # a "line" seen only once is usually an OCR flicker
            best = max(cur["votes"].items(), key=lambda kv: (kv[1], len(kv[0])))[0]
            end = min(end, cur["until"]) if cur["until"] is not None else end
            cues.append({"start": round(cur["start"], 3), "end": round(end, 3), "zh": best.strip()})
        cur = None

    def until(s):
        return s[4] if len(s) > 4 else None

    def onset(s):
        return s[2] if len(s) > 2 else s[0]

    def cont(s):
        return len(s) > 3 and s[3]

    # Walk through all readings in time order.
    for k, s in enumerate(samples):
        text = s[1]
        if not text.strip():
            if cur and cont(s):
                cur["until"] = until(s)
                continue  # same picture as before, OCR just missed it: the line goes on
            close(onset(s))
        elif cur and (text == cur["last"] or same_line(cur["ref"], text, sim)):
            cur["votes"][text] += 1
            cur["n"] += 1
            cur["last"] = text
            cur["until"] = until(s)
        else:
            close(onset(s))
            j = k  # start where this picture began, including readings OCR could not read yet (fade-in)
            while j > 0 and cont(samples[j]) and not samples[j - 1][1].strip():
                j -= 1
            cur = {"start": onset(samples[j]), "ref": text, "last": text, "votes": Counter({text: 1}), "n": 1,
                   "until": until(s)}
    close(samples[-1][0] + dt if samples else 0.0)  # the video ended
    # Number the cues 1, 2, 3... and make sure no cue overlaps the next one.
    for i, c in enumerate(cues):
        c["id"] = i + 1
        if i + 1 < len(cues) and c["end"] > cues[i + 1]["start"]:
            c["end"] = cues[i + 1]["start"]
    return cues


# After ads are removed, one line can end up split in two. This glues together neighbours that are almost
# identical and close in time.
def merge_neighbours(cues, gap=0.6, sim=0.85):
    """After ads are removed, a line that was split by a changing banner shows up as near-identical neighbours:
    join them again. Renumbers the ids."""
    out = []
    for c in cues:
        if out:
            m = out[-1]
            if c["start"] - m["end"] <= gap and \
                    difflib.SequenceMatcher(None, m["zh"].replace(" ", ""), c["zh"].replace(" ", "")).ratio() >= sim:
                m["end"] = c["end"]
                continue
        out.append(dict(c))
    for i, c in enumerate(out):
        c["id"] = i + 1
    return out

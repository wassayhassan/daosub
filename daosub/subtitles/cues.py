"""Turning raw OCR readings into timed subtitles ('cues').
  same_line()        do two readings show the same subtitle?
  build_cues()       merge consecutive readings into cues with start/end times and a majority-vote text
  merge_neighbours() glue back near-identical neighbouring cues
A cue is a dict: {"id", "start", "end", "zh"}. Change this file to tune how readings become cues.
"""

import difflib
import re
from collections import Counter
from daosub.constants import CJK

# ---- Settings you can tune (all about deciding "is this still the same subtitle?") ----
MIN_PARTIAL = 3   # a reading of at least this many characters that sits INSIDE a longer reading is the same line
                  # (OCR often reads only part of a line while it fades in or out)
SHORT_LINE = 6    # lines up to this many characters long are "short": one wrong character is a big share of them...
SHORT_SIM = 0.6   # ...so they only need this much similarity instead of the normal 'sim' (0.75)
JOIN_GAP = 0.6    # seconds: neighbouring cues this close together may be glued back into one
JOIN_SIM = 0.75   # similarity needed to glue them


# Punctuation and spaces are ignored when comparing lines: "什么？" and "什么?" are the same line.
_PUNCT = re.compile(r"[\s，。！？、；：,.!?;:…—\-~～“”\"'‘’（）()《》]")


def _norm(s):
    return _PUNCT.sub("", s)


# OCR reads the same subtitle many times with small mistakes. This decides whether two readings show the SAME
# subtitle (a similarity score from 0 to 1; at least 'sim' means same). Words both readings share, like a banner,
# are ignored first so a shared banner can't make different lines look alike.
def same_line(a, b, sim=0.75, fuzzy_short=True):
    """Do two OCR readings show the same subtitle? Text both share (an ad banner, a watermark) is set aside
    first: a long banner would otherwise make every line shown with it look 75% identical.
    Two things make it more forgiving, because OCR is rarely perfect:
      - a reading that is only PART of the other (fade-in / fade-out) counts as the same line;
      - a very short line may differ by one character (a single wrong character is a big share of 3-6 characters).
    fuzzy_short=False switches the second one off: short lines must then match exactly (ignoring punctuation) or be
    a part of each other. Use that when comparing finished cues, where "不可能" and "不可以" must stay two lines."""
    if a == b:
        return True
    ca, cb = _norm(a), _norm(b)
    if ca and ca == cb:
        return True
    shorter, longer = sorted((ca, cb), key=len)
    common = set(a.split()) & set(b.split())
    # Partial reading: "我娶了老李" is part of "我娶了老李的女儿". Not used when a banner is shared, because then a
    # banner-only reading would be "contained" in every line that is shown with it.
    if not common and len(shorter) >= MIN_PARTIAL and shorter in longer:
        return True
    short_pair = len(shorter) >= MIN_PARTIAL and len(longer) <= SHORT_LINE
    if short_pair and not fuzzy_short:
        return False
    # Short lines only need SHORT_SIM (never more than the normal threshold).
    needed = min(sim, SHORT_SIM) if short_pair else sim
    if difflib.SequenceMatcher(None, ca, cb).ratio() < needed:
        return False
    ra = "".join(t for t in a.split() if t not in common)
    rb = "".join(t for t in b.split() if t not in common)
    if not ra or not rb:  # one side has nothing besides the shared part
        return len(CJK.findall(ra + rb)) <= 1
    return difflib.SequenceMatcher(None, ra, rb).ratio() >= 0.5


# The reading seen most often (ties go to the longer one, because a partial reading is shorter).
def best_reading(votes):
    return max(votes.items(), key=lambda kv: (kv[1], len(kv[0])))[0]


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
            best = best_reading(cur["votes"])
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
        # A flicker changes back and forth ("什么？", "什么?", "什么？"); a real change to a different short line
        # stays for several readings in a row. Then short lines must not be matched loosely, or "不可能" followed by
        # "不可以" would become one cue. (A stable misreading that splits a cue is joined later if the English matches.)
        fuzzy = not (k + 2 < len(samples) and samples[k + 1][1] == text and samples[k + 2][1] == text)
        if not text.strip():
            if cur and cont(s):
                cur["until"] = until(s)
                continue  # same picture as before, OCR just missed it: the line goes on
            close(onset(s))
        elif cur and (text == cur["last"]
                      or same_line(cur["last"], text, sim, fuzzy) or same_line(cur["ref"], text, sim, fuzzy)
                      or same_line(best_reading(cur["votes"]), text, sim, fuzzy)):
            # Same line if it matches the previous reading (a fading line changes a little each time), the first
            # reading, or the reading that is winning the vote so far - not just the first one, which may be partial.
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
def merge_neighbours(cues, gap=JOIN_GAP, sim=JOIN_SIM):
    """One on-screen line can still end up as two or more cues (a changing banner, an OCR flicker that closed the cue).
    Neighbouring cues that are at most `gap` seconds apart and show the same line (same_line) are joined again.
    Renumbers the ids."""
    out = []
    for c in cues:
        if out:
            m = out[-1]
            if c["start"] - m["end"] <= gap and same_line(m["zh"], c["zh"], sim, fuzzy_short=False):
                m["end"] = c["end"]
                if len(c["zh"]) > len(m["zh"]) and m["zh"].replace(" ", "") in c["zh"].replace(" ", ""):
                    m["zh"] = c["zh"]  # the second piece was the complete reading: keep it
                continue
        out.append(dict(c))
    for i, c in enumerate(out):
        c["id"] = i + 1
    return out

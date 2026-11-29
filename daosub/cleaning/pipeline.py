"""The whole cleaning step in one function.
  clean_samples()  builds cues, learns the video's ads, removes them from every reading, rebuilds the cues.
"""

from daosub.cleaning.ad_model import ad_model, clean_text
from daosub.constants import CJK
from daosub.subtitles.cues import build_cues, merge_neighbours


# The whole cleaning step. S is the content of samples.json (every raw OCR reading).
def clean_samples(S, extra=()):
    """The whole cleaning step. S = contents of samples.json.
    Returns (cues before ad removal, final cues, ad model, report dict)."""
    samples, dt, sim, mv = S["samples"], S["dt"], S["sim"], S["min_votes"]
    # First build cues the normal way (ads still in) so we can learn from them.
    raw = build_cues(samples, dt, sim, mv)
    # Learn this video's ads.
    model = ad_model(raw)
    report = {"ad": 0, "changed": [], "dropped": 0, "review": []}
    for c in raw:  # only for the printed summary
        t, is_ad, suspect = clean_text(c["zh"], model, extra)
        report["ad"] += is_ad
        if t != c["zh"]:
            report["changed"].append((c["zh"], t))
            report["dropped"] += not CJK.search(t)
        if is_ad and suspect and CJK.search(t):
            report["review"].append(t)
    # A cache (memory of earlier answers): the same reading repeats thousands of times, so each distinct text is
    # cleaned only once.
    cache = {}

    def fix(x):  # the same reading repeats thousands of times: clean each distinct one once
        if x not in cache:
            y = clean_text(x, model, extra)[0] if x else ""
            cache[x] = y if CJK.search(y) else ""
        return cache[x]

    # Rebuild the cues from the cleaned readings, then glue back lines that an ad banner had split.
    cues = merge_neighbours(build_cues([[s[0], fix(s[1])] + s[2:] for s in samples], dt, sim, mv))
    return raw, cues, model, report

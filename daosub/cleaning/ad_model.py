"""Learning the ads of one particular video, and removing them from readings.
  ad_model()   finds banners/slogans: text that stays on screen for minutes across many cues
  clean_text() removes the learned ads from one OCR reading
Change this file to tune how ads are recognised (thresholds, slogan detection).
"""

import difflib
import re
from collections import Counter
from daosub.cleaning.ad_patterns import AD_WORDS, DOMAIN, looks_like_ad, strip_ads


# Learns THIS video's ads. The idea: an ad banner stays on screen for minutes across many cues, while real
# dialogue lasts a few seconds. So a phrase that appears in many cues for a long total time is an ad. Returns the
# learned web addresses and banner phrases.
def ad_model(cues):
    """Learn this video's ad banners from its cues: web addresses, banner phrases and slogans.
    What separates a banner from dialogue is screen time: a banner stays up for minutes across many cues,
    a line of dialogue (even a repeated catchphrase) for a few seconds. With no ads, everything is empty."""
    # The Chinese text and the on-screen duration (in seconds) of every cue.
    texts = [c["zh"] for c in cues]
    durs = [max(0.0, c["end"] - c["start"]) for c in cues]

    # Counts, for each key (a word or web address), in how many cues it appears and for how many seconds in total.
    def stats(rows, keys):  # how many cues contain each key, and for how many seconds in total
        n, sec = Counter(), Counter()
        for k in rows:
            for key in set(keys(texts[k])):
                n[key] += 1
                sec[key] += durs[k]
        return n, sec

    n_dom, _ = stats(range(len(texts)), DOMAIN.findall)
    # A web address seen in 3 or more cues is an ad.
    domains = {d for d, n in n_dom.items() if n >= 3}
    n_tok, sec_tok = stats(range(len(texts)), lambda x: [tk for tk in x.split() if len(tk) >= 4])
    # a gambling phrase standing on its own in 5+ cues (or 3+ cues and 12+ s) is a banner, even with no URL
    banners = {tk for tk in n_tok if looks_like_ad(tk) and (n_tok[tk] >= 5 or (n_tok[tk] >= 3 and sec_tok[tk] >= 12))}
    # The cues that contain a learned ad address or banner.
    ad_rows = [k for k, x in enumerate(texts)
               if any(d in x for d in domains) or any(tk in banners for tk in x.split())]
    # No ads found in this video: return empty lists.
    if not ad_rows:
        return {"domains": domains, "banners": banners, "short": set(), "learned": []}

    # Phrases that keep returning inside ad cues are slogans. Plain words need more screen time, so a line said
    # while a banner happens to be up is not mistaken for one.
    # Look inside the ad cues for other phrases that keep repeating for a long time (slogans).
    n_ad, sec_ad = stats(ad_rows, lambda x: x.split())
    learned = [tk for tk in n_ad if len(tk) >= 4 and (
        (looks_like_ad(tk) and n_ad[tk] >= 2 and sec_ad[tk] >= 10) or (n_ad[tk] >= 3 and sec_ad[tk] >= 30))]

    # Slogans glued to the dialogue on the same row ("<dialogue>成就你的赢家之路"): learn shared endings/starts.
    # Slogans are sometimes glued to the start or end of a dialogue line on the same row. Collect common endings
    # (suffixes) and beginnings (prefixes) of 5 to 15 characters to find them.
    suf_n, pre_n, af_sec = Counter(), Counter(), Counter()
    for k in ad_rows:
        sufs, pres = set(), set()
        for tk in texts[k].split():
            for L in range(5, min(16, len(tk))):
                sufs.add(tk[-L:])
                pres.add(tk[:L])
        suf_n.update(sufs)
        pre_n.update(pres)
        for af in sufs | pres:
            af_sec[af] += durs[k]

    # Decides whether a start/end piece is a real slogan: it must look like an ad, repeat often, and not be just a
    # one-character extension of something shorter.
    def slogan(af, n, shorter):
        # Stop at the slogan's edge: one more character is dialogue, so the count drops sharply there.
        return len(af) >= 6 and looks_like_ad(af) and n[af] >= 3 and af_sec[af] >= 10 and n[af] >= 0.6 * n[shorter]

    learned += [af for af in suf_n if slogan(af, suf_n, af[1:]) and not any(af in ph for ph in learned)]
    learned += [af for af in pre_n if slogan(af, pre_n, af[:-1]) and not any(af in ph for ph in learned)]
    # short banner pieces (刀塔) are removed only as whole tokens, and only when they are up for a long time
    # Very short banner words (2-3 characters) are removed only when they stay on screen a long time (60+
    # seconds).
    short = {tk for tk in n_ad if 2 <= len(tk) < 4 and n_ad[tk] >= 5 and sec_ad[tk] >= 60}
    return {"domains": domains, "banners": banners, "short": short,
            "learned": sorted(set(learned), key=len, reverse=True)}


# Removes the learned ads from ONE OCR reading. Returns (cleaned text, was it an ad?, is something suspicious
# left?).
def clean_text(t, model, extra=()):
    """Remove learned ad text from one OCR reading. Returns (text, is_ad, suspect).
    suspect = something gambling-like was kept (real dialogue, or a banner seen too rarely to learn)."""
    domains, learned = model["domains"], model["learned"]
    # Does this reading contain any known ad?
    is_ad = (any(d in t for d in domains) or any(tk in model["banners"] for tk in t.split())
             or any(ph in t for ph in learned))
    # Normal subtitle: only apply the fixed ad patterns.
    if not is_ad:
        return strip_ads(t, extra), False, False
    hit = False
    for ph in learned:  # longest first
        if ph in t:
            hit = True
            t = t.replace(ph, " ")
    kept, suspect = [], False
    # Go through the reading word by word (OCR separates rows with spaces) and drop the words that belong to the
    # ad.
    for tk in t.split():
        if DOMAIN.search(tk) or any(d in tk for d in domains) or tk in model["short"]:
            continue  # the web address itself (and OCR-damaged labels around it), or a short banner piece
        if len(tk) >= 6 and any(difflib.SequenceMatcher(None, tk, ph).ratio() >= 0.75 for ph in learned):
            continue  # an OCR-damaged copy of a learned slogan
        suspect = suspect or bool(AD_WORDS.search(tk))
        kept.append(tk)
    # Cut leftover half-words like '直营:' that remain at the end.
    joined = re.sub(r"\s*(?:直\s*营?|官\s*方|立即注册)\s*[:：]*\s*$", "", " ".join(kept))  # cut-off "直营：" tails
    joined = re.sub(r"^[:：，,、\s]+|[:：，,\s]+$", "", joined)
    return strip_ads(joined, extra), True, suspect or bool(kept and not hit)

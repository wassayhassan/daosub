"""Command `clean`: remove ads from the readings and rebuild the cues (safe to repeat).
"""

from pathlib import Path
from daosub.cleaning.ad_patterns import AD_WORDS, SUSPECT
from daosub.cleaning.pipeline import clean_samples
from daosub.subtitles.srt import write_srt
from daosub.utils.files import load_samples, save_json


# COMMAND 'clean': removes ad text from every reading and rebuilds the cues. Safe to repeat any time.
def cmd_clean(a):
    """Learn this video's ad banners, strip them from every OCR reading, and rebuild the cues.
    Safe to run any number of times: it always starts again from samples.json."""
    work = Path(a.work)
    raw, cues, model, rep = clean_samples(load_samples(work), a.remove)
    print(f"{rep['ad']} cues contained ads ({rep['dropped']} were only ads): {len(raw)} -> {len(cues)} cues")
    if model["learned"]:
        print("ad phrases learned: " + " | ".join(model["learned"][:12]))
    for before, after in rep["changed"][:5]:
        print(f"  {before}\n    -> {after or '(dropped)'}")
    left = [c["zh"] for c in cues if SUSPECT.search(c["zh"]) or AD_WORDS.search(c["zh"])]
    if left or rep["review"]:
        print("\nCheck these (real dialogue is fine; for ad text add --remove REGEX and run clean again):")
        for t in left[:8]:
            print(f"  still suspicious: {t}")
        for t in rep["review"][:8]:
            print(f"  one-off banner, kept: {t}")
    if a.dry_run:
        print("(dry run: nothing written)")
        return
    save_json(work / "cues.raw.json", raw)
    save_json(work / "cues.json", cues)
    write_srt(work / "cues.zh.srt", cues, "zh", wrap=0)
    print(f"wrote {work / 'cues.json'} and cues.zh.srt")

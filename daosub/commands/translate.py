"""Command `translate`: translate every cue and write the English .srt (resumes from saved progress).
"""

import re
import shutil
import sys
import time
from pathlib import Path
from daosub.llm.errors import QuotaExhausted
from daosub.llm.profiles import get_llm
from daosub.subtitles.srt import ts, write_srt
from daosub.translation.translator import translate_cues
from daosub.utils.files import load_context, load_cues, load_glossary, save_json


# COMMAND 'translate': translates every cue and writes the English .srt. Progress is kept in
# en.<model>.partial.json so it resumes; a different model continues from another model's saved progress. Lines the model skipped are retried, and anything still missing shows up
# as [untranslated].
def cmd_translate(a):
    work = Path(a.work)
    cues = load_cues(work)
    glossary = load_glossary(work)
    context = load_context(a.context)
    llm = get_llm(a.model, a.models_file)
    t0 = time.time()
    ckpt = work / f"en.{a.model}.partial.json"
    if a.fresh and ckpt.exists():
        ckpt.unlink()
    # Switching models (e.g. when one model's free quota is used up): start from the progress another model saved,
    # so only the lines that are still missing are sent to the new model.
    if not a.fresh and not ckpt.exists():
        others = sorted(work.glob("en.*.partial.json"), key=lambda f: f.stat().st_mtime, reverse=True)
        if others:
            shutil.copy(others[0], ckpt)
            print(f"continuing from the progress saved in {others[0].name}: lines it already translated are kept",
                  file=sys.stderr)
    a.batch = a.batch or int(llm.p.get("batch", 40))
    try:
        done, flagged, missing = translate_cues(llm, cues, glossary, context, a.batch, a.overlap, checkpoint=ckpt)
    except QuotaExhausted as e:
        detail = re.sub(r"\s+", " ", str(e))[:300]
        sys.exit(f"[model profile: {getattr(a, 'model', '?')}] the API said: {detail}\n"
                 "The API's quota or credit is used up. Progress is saved: run the same command again later, or with "
                 "--model <another profile> and it continues from the lines already done.")
    for _ in range(2):  # the model answers differently each time: lines it skipped usually go through on a retry
        if not missing:
            break
        print(f"{len(missing)} lines still untranslated; trying them again", file=sys.stderr)
        try:
            done, flagged, missing = translate_cues(llm, cues, glossary, context, a.batch, a.overlap, checkpoint=ckpt)
        except QuotaExhausted:
            sys.exit("The API's quota or credit is used up. Progress is saved: run again later or with --model <another profile>.")
    # The final text for each cue: the translation, or '[untranslated] <Chinese>' if we never got one.
    texts = {c["id"]: done.get(c["id"]) or "[untranslated] " + c["zh"] for c in cues}
    save_json(work / f"en.{a.model}.json", texts)
    write_srt(work / f"en.{a.model}.srt", cues, texts, lead=a.lead)
    # The Chinese .srt is written by ocr/clean, the English one here. If cues.json was rebuilt in between, the two
    # files no longer line up: write the cue list that was actually translated, and compare it with cues.zh.srt.
    write_srt(work / f"cues.zh.translated.srt", cues, "zh", wrap=0)
    zsrt = work / "cues.zh.srt"
    if zsrt.exists() and zsrt.read_bytes() != (work / "cues.zh.translated.srt").read_bytes():
        print("WARNING: cues.zh.srt differs from the cues that were just translated (cues.json was rebuilt after it "
              "was written). Use cues.zh.translated.srt next to this English file; run `clean` again to refresh "
              "cues.zh.srt.", file=sys.stderr)
    review = work / f"review.{a.model}.txt"
    if flagged:
        review.write_text("\n".join(f"{c['id']}  {ts(c['start'])}\n  zh: {c['zh']}\n  en: {texts[c['id']]}\n"
                                    for c in cues if c["id"] in flagged), encoding="utf-8")
    elif review.exists():
        review.unlink()
    print(f"done in {(time.time() - t0) / 60:.1f} min | {len(cues)} cues | {len(flagged)} flagged | "
          f"{len(missing)} missing\nwrote {work / f'en.{a.model}.srt'}")
    if missing:
        print(f"WARNING: {len(missing)} lines could not be translated (shown as '[untranslated] ...'); "
              f"their Chinese is probably garbled. See the summary at the end.")
    if flagged:
        print(f"lines the model had to guess, worth a look: {review}")

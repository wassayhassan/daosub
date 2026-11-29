"""Command `bakeoff`: translate the same slice with several models and write a side-by-side table.
"""

import sys
import time
from pathlib import Path
from daosub.llm.profiles import get_llm
from daosub.subtitles.srt import write_srt
from daosub.translation.translator import translate_cues
from daosub.utils.files import load_context, load_cues, load_glossary


# COMMAND 'bakeoff': translates the same slice with several models and writes a side-by-side table (bakeoff.md) so
# you can compare their quality.
def cmd_bakeoff(a):
    """Translate the same slice with several models and write a side-by-side comparison."""
    work = Path(a.work)
    cues, glossary, context = load_cues(work), load_glossary(work), load_context(a.context)
    end = a.start + a.count
    sl = cues[a.start:end]
    if not sl:
        sys.exit("empty slice; check --start/--count")
    names = [m.strip() for m in a.models.split(",") if m.strip()]
    results, stats = {}, []
    for name in names:
        llm = get_llm(name, a.models_file)
        t0 = time.time()
        done, flagged, missing = translate_cues(llm, cues, glossary, context, a.batch, a.overlap,
                                                start=a.start, end=end)
        results[name] = done
        hit = opp = 0
        for c in sl:  # how often a glossary term in the Chinese came out with its glossary English
            en = done.get(c["id"], "").lower()
            for g in glossary:
                if g["zh"] in c["zh"]:
                    opp += 1
                    hit += g["en"].lower() in en
        stats.append((name, time.time() - t0, len(missing), len(flagged), hit, opp))
        write_srt(work / f"bakeoff.{name}.srt", sl, {c["id"]: done.get(c["id"]) for c in sl})

    def esc(s):
        return (s or "").replace("|", "/").replace("\n", " ")

    md = [f"# Bakeoff: cues {sl[0]['id']}-{sl[-1]['id']}\n",
          "| model | time (s) | missing | flagged [?] | glossary hits |", "|---|---|---|---|---|"]
    for name, el, miss, flg, hit, opp in stats:
        gl = f"{hit}/{opp} ({100 * hit / opp:.0f}%)" if opp else "n/a (no glossary terms in slice)"
        md.append(f"| {name} | {el:.0f} | {miss} | {flg} | {gl} |")
    md += ["", "## Side by side", "", "| id | zh | " + " | ".join(names) + " |", "|---|---|" + "---|" * len(names)]
    for c in sl:
        md.append(f"| {c['id']} | {esc(c['zh'])} | " + " | ".join(esc(results[n].get(c['id'])) for n in names) + " |")
    out = work / "bakeoff.md"
    out.write_text("\n".join(md), encoding="utf-8")
    print(f"wrote {out}")
    for name, el, miss, flg, hit, opp in stats:
        print(f"  {name}: {el:.0f}s, missing {miss}, flagged {flg}, glossary {hit}/{opp}")

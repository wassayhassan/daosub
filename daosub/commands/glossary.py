"""Command `glossary`: ask the AI for names and cultivation terms -> glossary.json (edit it by hand if you like).
"""

import json
import sys
from pathlib import Path
from daosub.llm.profiles import get_llm
from daosub.llm.prompts import SYSTEM_GL, fmt_glossary
from daosub.llm.replies import parse_json
from daosub.utils.files import load_context, load_cues, save_json


# COMMAND 'glossary': asks the AI to find recurring names and cultivation terms and their English renderings.
# Saved to glossary.json. Edit it by hand if you like: every translation obeys it. NOTE: it saves only at the very
# end, so stopping halfway means it starts over.
def cmd_glossary(a):
    """Find names and terms with the LLM. With --base-glossary, earlier terms are kept as they are and only
    new ones are added, marked "new": true for review."""
    cues = load_cues(a.work)
    llm = get_llm(a.model, a.models_file)
    context = load_context(a.context)
    base = json.loads(Path(a.base_glossary).read_text(encoding="utf-8")) if a.base_glossary else []
    for g in base:
        g.pop("new", None)  # flags from an earlier review no longer apply
    known = {g["zh"] for g in base}
    ctx_block = f"SERIES CONTEXT:\n{context.strip()}\n\n" if context else ""

    # Ask the AI for candidate terms from one chunk of 500 lines.
    def terms(s):  # candidate terms from one chunk of the transcript
        lines = "\n".join(c["zh"] for c in cues[s:s + a.chunk])
        # Only the known terms that occur in these lines: the whole base glossary grows every season and would
        # make each request huge (slow, costly, and long prompts make the model ramble and invent terms).
        rel = [g for g in base if g["zh"] in lines]
        known_block = f"ALREADY KNOWN TERMS (keep these renderings):\n{fmt_glossary(rel)}\n\n" if rel else ""
        out = parse_json(llm.complete(SYSTEM_GL, ctx_block + known_block + "SUBTITLE LINES:\n" + lines,
                                      max_tokens=a.max_tokens), "array")
        print(f"  glossary: processed cues {s + 1}-{min(s + a.chunk, len(cues))}", file=sys.stderr)
        return out

    # Combine the results from all chunks. The first time a term appears wins.
    found = {}
    for chunk_terms in llm.map(terms, list(range(0, len(cues), a.chunk))):  # first mention of a term wins
        for g in chunk_terms:
            if isinstance(g, dict) and g.get("zh") and g.get("en") and g["zh"] not in found and g["zh"] not in known:
                found[g["zh"]] = g
    alltext = "\n".join(c["zh"] for c in cues)
    new, dropped = [], 0
    for g in found.values():
        g["count"] = alltext.count(g["zh"])
        if g["count"] == 0:  # not in the subtitles at all: the model made it up
            dropped += 1
            continue
        if not a.keep_notes:
            g.pop("note", None)  # the model's notes are guesses (and sometimes leaked reasoning)
        if base:
            g["new"] = True
        new.append(g)
    # Most frequent terms first.
    new.sort(key=lambda g: -g["count"])
    p = Path(a.work) / "glossary.json"
    save_json(p, base + new)  # known terms always win; new terms are appended
    if dropped:
        print(f"  dropped {dropped} suggested terms that never occur in the subtitles", file=sys.stderr)
    if base:
        print(f"wrote {len(base) + len(new)} terms to {p}: {len(base)} from the base glossary + {len(new)} NEW "
              f"(marked \"new\": true)")
    else:
        print(f"wrote {len(new)} terms to {p}\nREVIEW AND EDIT THIS FILE before translating. "
              f"It is the main lever for terminology quality.")

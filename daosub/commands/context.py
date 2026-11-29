"""Command `context`: write the series brief (notes per chunk, then merged) that guides the translator.
"""

import json
import sys
from pathlib import Path
from daosub.llm.profiles import get_llm
from daosub.llm.prompts import SYSTEM_CTX_MAP, SYSTEM_CTX_REDUCE, fmt_glossary, select_glossary
from daosub.llm.replies import strip_think
from daosub.utils.files import load_cues


# COMMAND 'context': writes the 'series brief' (premise, characters, relationships) that helps the translator. Two
# stages: write notes for each chunk of 600 cues ('map'), then merge the notes into one brief ('reduce').
def cmd_context(a):
    """Write a series brief for the translator from the transcript (map over chunks, then merge)."""
    cues = load_cues(a.work)
    out = Path(a.work) / "series_context.txt"
    if out.exists() and not a.force:
        print(f"{out} already exists (use --force to regenerate)")
        return
    gpath = Path(a.glossary) if a.glossary else Path(a.work) / "glossary.json"
    glossary = json.loads(gpath.read_text(encoding="utf-8")) if gpath.exists() else []
    facts = Path(a.facts).read_text(encoding="utf-8").strip() if a.facts else ""
    facts_block = f"ESTABLISHED FACTS (true; override anything the lines seem to suggest):\n{facts}\n\n" if facts else ""
    if glossary:
        print(f"grounding the brief in {len(glossary)} glossary terms from {gpath}", file=sys.stderr)
    llm = get_llm(a.model, a.models_file)

    # Notes for one chunk of the transcript (one API request).
    def note(s):  # notes on one chunk of the transcript
        lines = "\n".join(c["zh"] for c in cues[s:s + a.chunk])
        names = select_glossary(glossary, lines, limit=0)  # only terms that occur in this chunk
        user = facts_block + (f"KNOWN NAMES AND TERMS:\n{fmt_glossary(names)}\n\n" if names else "") \
            + "SUBTITLE LINES:\n" + lines
        try:
            out = strip_think(llm.complete(SYSTEM_CTX_MAP, user, max_tokens=3000)).strip()
        except RuntimeError as e:
            print(f"  context: skipped cues {s + 1}-{min(s + a.chunk, len(cues))} ({e})", file=sys.stderr)
            return ""
        print(f"  context: read cues {s + 1}-{min(s + a.chunk, len(cues))}", file=sys.stderr)
        return out

    # Run all the chunks (one API request each).
    notes = [n for n in llm.map(note, list(range(0, len(cues), a.chunk))) if n]
    if not notes:  # the brief only helps; don't stop the whole run over it
        print("WARNING: could not write the series brief (API errors); translating without it. "
              "the next run tries again.", file=sys.stderr)
        return
    if len(notes) == 1:
        brief = notes[0]
    else:
        # Stage 2: merge all the notes into one brief (one more API request).
        joined = "\n\n".join(f"Part {i + 1}:\n{n}" for i, n in enumerate(notes))
        user = facts_block + (f"KNOWN NAMES AND TERMS:\n{fmt_glossary(glossary[:120])}\n\n" if glossary else "") + joined
        try:
            brief = strip_think(llm.complete(SYSTEM_CTX_REDUCE, user, max_tokens=4000)).strip()
        except RuntimeError:
            brief = joined  # unmerged notes are still useful
        if not brief:
            brief = joined
    # Save the brief. You should read it and fix any wrong names or relationships.
    out.write_text(brief + "\n", encoding="utf-8")
    print(f"wrote {out}\nIt is machine-written from the dialogue alone. Read it, fix wrong names or relationships, "
          f"and add anything it couldn't know (e.g. who the protagonist really is).")

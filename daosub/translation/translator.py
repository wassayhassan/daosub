"""Translating cues in batches.
  translate_cues()  batches of lines with context on each side, saved after every batch so a run can resume;
                    skipped lines are retried in smaller groups
  mostly_chinese()  rejects 'translations' that just copy the Chinese back
"""

import hashlib
import json
from collections import Counter
import re
import sys
from pathlib import Path
from daosub.constants import CJK, FLAG
from daosub.llm.prompts import SYSTEM_TL, build_user
from daosub.llm.replies import parse_json
from daosub.utils.files import save_json


# A fingerprint (hash) of the glossary and brief. Saved progress is reused only if the fingerprint is unchanged,
# otherwise old translations might use outdated terms.
def _key(glossary, context):
    """Translations stay valid as long as the glossary terms (Chinese, English, note) and the context are
    unchanged. Other fields, such as "count" or "new", don't affect the translation and are ignored."""
    terms = sorted((g.get("zh", ""), g.get("en", ""), g.get("note", "")) for g in glossary)
    h = hashlib.md5(json.dumps(terms, ensure_ascii=False).encode())
    h.update(context.encode())
    return h.hexdigest()


# True if a 'translation' is still mostly Chinese (the model just copied the line back).
def mostly_chinese(v):
    n = len(CJK.findall(v))
    return n >= 2 and n / max(1, len(re.sub(r"\s", "", v))) > 0.3


# Guards against the model shifting text between neighbouring cues (a sentence split across cues ends up in the
# first id). Returns the ids in `group` whose answer looks misplaced: identical or near-identical to the next
# cue's answer, or far too long for the Chinese it belongs to.
def suspicious_ids(group, answers):
    bad = set()
    for k, c in enumerate(group):
        v = answers.get(c["id"])
        if not v:
            continue
        n_zh = max(1, len(CJK.findall(c["zh"])))
        if len(v.split()) > 2 + 1.6 * n_zh:  # many more words than the Chinese can carry
            bad.add(c["id"])
        if k + 1 < len(group):
            w = answers.get(group[k + 1]["id"])
            if w and v.strip(" .,!?").lower() == w.strip(" .,!?").lower() and c["zh"] != group[k + 1]["zh"]:
                bad.update((c["id"], group[k + 1]["id"]))
    return bad


# Translates the cues in batches, with a few lines of context on each side. Returns ({id: english}, {ids the model
# guessed}, [ids still missing]).
# Progress is saved after every batch, so a stop or crash loses almost nothing. If the model skips a line, it is
# retried in smaller groups, down to one line at a time.
def translate_cues(llm, cues, glossary, context, batch=40, overlap=8, start=0, end=None, quiet=False,
                   checkpoint=None):
    """Translate cues[start:end] in batches with a few lines of context on each side.
    Returns ({id: english}, {flagged ids}, [missing ids]).
    Checkpoint: progress is saved per batch as {chinese line: english}, so a rerun skips finished lines, even
    after the cues were rebuilt (re-OCR, clean). It is only reused while glossary and context are unchanged.
    Lines the model skips or leaves in Chinese are retried in smaller groups, down to one line at a time."""
    end = len(cues) if end is None else min(end, len(cues))
    pos = {c["id"]: i for i, c in enumerate(cues)}
    key = _key(glossary, context)
    done, flagged = {}, set()
    # Resume support: load earlier translations from the checkpoint file.
    if checkpoint and Path(checkpoint).exists():
        try:
            saved = json.loads(Path(checkpoint).read_text(encoding="utf-8"))
            if saved.get("key") == key:
                by_zh, fl = saved["by_zh"], set(saved.get("flagged_zh", []))
                dup = {z for z, n in Counter(c["zh"] for c in cues).items() if n > 1}  # same text, different context
                done = {c["id"]: by_zh[c["zh"]] for c in cues if c["zh"] in by_zh and c["zh"] not in dup}
                flagged = {c["id"] for c in cues if c["id"] in done and c["zh"] in fl}
                if done and not quiet:
                    print(f"  resuming: {len(done)} of {len(cues)} lines already translated", file=sys.stderr)
            elif not quiet:
                print("  glossary or context changed since the last run; translating from scratch", file=sys.stderr)
        except (OSError, ValueError, KeyError):
            pass

    import threading
    lock = threading.Lock()

    # Writes the progress to disk. Called after every batch.
    def save():
        if checkpoint:
            with lock:
                zh = {c["id"]: c["zh"] for c in cues}
                n = Counter(zh.values())
                save_json(checkpoint, {"key": key, "by_zh": {zh[k]: v for k, v in list(done.items()) if n[zh[k]] == 1},
                                       "flagged_zh": [zh[k] for k in list(flagged)]}, indent=None)

    # Ask the model to translate one group of cues and keep the valid answers.
    def attempt(group):
        i0, i1 = pos[group[0]["id"]], pos[group[-1]["id"]]
        before, after = cues[max(0, i0 - overlap):i0], cues[i1 + 1:i1 + 1 + overlap]
        data = parse_json(llm.complete(SYSTEM_TL, build_user(group, before, after, glossary, context, done)))
        answers, flags = {}, set()
        for c in group:
            v = data.get(str(c["id"]))
            if not isinstance(v, str):
                continue
            flag = bool(FLAG.match(v))
            v = FLAG.sub("", v).strip()
            if v and not mostly_chinese(v):  # copying the Chinese back is not a translation
                answers[c["id"]] = v
                if flag:
                    flags.add(c["id"])
        # Answers that look shifted onto the wrong cue are not kept: they stay "missing" and the retry ladder
        # (smaller groups, down to single lines) translates them again, where a shift cannot happen.
        bad = suspicious_ids(group, answers) if len(group) > 1 else set()
        for i in bad:
            answers.pop(i, None)
        done.update(answers)
        flagged.update(flags & set(answers))

    # Go through the batches in order.
    def run_batches(starts):
        for s in starts:
            e = min(s + batch, end)
            todo = [c for c in cues[s:e] if c["id"] not in done]
            if not todo:  # finished in an earlier run
                continue
            for size in (batch, batch, 8, 1, 1):  # whole batch twice, then groups of 8, then single lines twice
                for k in range(0, len(todo), size):
                    attempt(todo[k:k + size])
                todo = [c for c in todo if c["id"] not in done]
                if not todo:
                    break
            save()
            if not quiet:
                print(f"  [{llm.name}] cues {s + 1}-{e} / {end}", file=sys.stderr)

    # With a cloud model, several stretches of the episode are translated at the same time. Each stretch is done in
    # order, so every batch still sees the translation of the lines just before it.
    # Where each batch begins: 0, 60, 120, ... (for batch size 60).
    starts = list(range(start, end, batch))
    n = min(llm.parallel, len(starts)) or 1
    try:
        llm.map(run_batches, [starts[k * len(starts) // n:(k + 1) * len(starts) // n] for k in range(n)])
    finally:
        save()  # progress survives a crash or a used-up daily quota
    return done, flagged, [c["id"] for c in cues[start:end] if c["id"] not in done]

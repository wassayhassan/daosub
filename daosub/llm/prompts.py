"""All instructions and message-building for the AI. Change a prompt here and nothing else.
  SYSTEM_TL / SYSTEM_GL / SYSTEM_CTX_MAP / SYSTEM_CTX_REDUCE   the instructions (translate, glossary, notes, brief)
  select_glossary(), fmt_glossary(), build_user()               build the message for one translation request
"""


# PROMPTS: the instructions we give the AI. SYSTEM_TL tells it how to translate subtitles: obey the glossary, keep
# lines short, mark guesses with [?], and reply ONLY in JSON.
SYSTEM_TL = """You are a professional subtitle translator for a Chinese cultivation (xianxia / xuanhuan) animated series, translating Simplified Chinese into natural English subtitles.

Rules:
1. Use the GLOSSARY renderings exactly whenever the Chinese term (or an obvious OCR variant of it) appears. Never invent a different rendering for a glossary term, and keep terms and names consistent throughout.
2. Keep each subtitle short and speakable (at most two lines of about 42 characters). Preserve tone and the speakers' relationship (senior/junior, master/disciple, enemy/ally) when choosing address terms and honorifics.
3. The Chinese comes from OCR and may contain wrong characters. Use context to infer the intended text. If a line is too corrupted to translate with confidence, give your best guess and start that line with "[?] ".
4. Lines under CONTEXT are for understanding only. Do not translate them.
5. Each id is one on-screen fragment with its own timing. A sentence is often split across several consecutive ids. Translate ONLY the words in that id's own Chinese text; never move words or a whole sentence from one id to a neighbouring id, never merge ids, and never repeat a neighbour's translation. A fragment may be an incomplete phrase: translate it as an incomplete phrase.
6. Output ONLY a JSON object mapping each cue id (as a string) to its English subtitle. No commentary, no code fences."""


# Instructions for finding recurring names and cultivation terms (builds the glossary).
SYSTEM_GL = """You are an expert in Chinese cultivation fiction (xianxia, xuanhuan, Daoist cosmology) and the established English fan and official translation conventions for it.

You will receive subtitle lines from ONE series. They come from OCR and may contain wrong characters. List every recurring or important proper noun and cultivation term: character names, sect and place names, realms and stages, techniques, artifacts, titles and honorifics, and special concepts.

For each give: zh (corrected if the OCR is obviously wrong), en (recommended English rendering following common conventions: translate meaningful terms with capitalization, keep pinyin for qi / dantian / Dao-type concepts and for personal names), category, and a short note.

Prefer terms that occur more than once. Skip ordinary vocabulary. Keep each note under 15 words and never include reasoning or uncertainty in a note. If ALREADY KNOWN TERMS are given, do not repeat them: list only new terms, and follow the same naming conventions (surname spellings, realm and title patterns). Output ONLY a JSON array of objects with keys: zh, en, category, note."""


# Instructions for writing short notes about one part of the story (stage 1 of the series brief).
SYSTEM_CTX_MAP = """You read OCR'd Chinese subtitle lines from part of a cultivation (xianxia/xuanhuan) animated series and write brief English notes for the translator: who appears (names as they appear in the lines, with roles or titles), how they relate and address each other (who outranks whom; ruler/consort, master/disciple, enemies, allies), the setting, and what happens in the plot. Under 150 words. The OCR may contain errors. Only use what the lines support; do not invent. If KNOWN NAMES AND TERMS are given, use those exact spellings and renderings. If ESTABLISHED FACTS are given, treat them as true and let them override anything the lines seem to suggest."""


# Instructions for merging all those notes into one series brief (stage 2).
SYSTEM_CTX_REDUCE = """You will receive notes written from consecutive parts of one series. Merge them into a single series brief for a subtitle translator, under 300 words, as plain text with these labelled sections:
Premise and setting:
Main characters and relationships: (Chinese name and pinyin, role, who is senior or junior to whom, allies and enemies)
Tone and register: (for example formal imperial court speech versus casual banter)
Address terms to keep consistent:
Only use what the notes support; do not invent. If KNOWN NAMES AND TERMS are given, use those exact spellings and renderings. If ESTABLISHED FACTS are given, treat them as true and let them override anything the lines seem to suggest. Output only the brief."""


# A small glossary is sent whole. A big one is cut down to the terms that actually occur in this text, which keeps
# requests short and the AI focused.
def select_glossary(glossary, text, limit=60):
    """Small glossaries go in whole; otherwise only the terms that occur in this text. A shorter prompt is
    faster on a local model and keeps its attention on the terms that matter."""
    if len(glossary) <= limit:
        return glossary

    # OCR often garbles one character of a term (吏部尚书 -> 更部尚书). An exact match would miss it and the term
    # would not be sent, so the model invents its own rendering. Terms of 3+ characters also match on any 3-character
    # slice; shorter terms must match exactly.
    def hit(z):
        if z in text:
            return True
        return len(z) >= 3 and any(z[i:i + 3] in text for i in range(len(z) - 2))
    return [g for g in glossary if hit(g["zh"])]


# Turns glossary entries into text lines like '金丹 = Golden Core' to put into a prompt.
def fmt_glossary(glossary):
    lines = []
    for g in glossary:
        line = f"{g['zh']} = {g['en']}"
        if g.get("note") and len(g["note"]) <= 200:  # long notes are usually leaked reasoning; skip them
            line += f"  ({g['note']})"
        lines.append(line)
    return "\n".join(lines)


# Assembles the message for one translation request: the series brief, the glossary terms that occur here, the
# already-translated lines before (for continuity), the lines to translate, and the lines after.
def build_user(chunk, before, after, glossary, context, done):
    """One translation request. The series context comes first and is the same every time, so a server with
    prompt caching can reuse it."""
    parts = ["SERIES CONTEXT:\n" + context.strip()] if context else []
    g = select_glossary(glossary, "".join(c["zh"] for c in before + chunk + after))
    if g:
        parts.append("GLOSSARY (use exactly):\n" + fmt_glossary(g))
    if before:
        parts.append("CONTEXT BEFORE (already translated, do not output):\n" + "\n".join(
            c["zh"] + (f"  =>  {done[c['id']]}" if c["id"] in done else "") for c in before))
    parts.append("TRANSLATE THESE (format: id|chinese):\n" + "\n".join(f"{c['id']}|{c['zh']}" for c in chunk))
    if after:
        parts.append("CONTEXT AFTER (do not output):\n" + "\n".join(c["zh"] for c in after))
    parts.append("Return a JSON object with exactly these keys: " + ", ".join(f'"{c["id"]}"' for c in chunk) + ".")
    return "\n\n".join(parts)

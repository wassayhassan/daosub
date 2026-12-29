/**
 * Exact TypeScript port of daosub/llm/prompts.py and daosub/llm/replies.py.
 */
import type { Cue, GlossaryEntry } from "@/lib/types";
import { CJK_GLOBAL_RE } from "./cues";

export const SYSTEM_TL = `You are a professional subtitle translator for a Chinese cultivation (xianxia / xuanhuan) animated series, translating Simplified Chinese into natural English subtitles.

Rules:
1. Use the GLOSSARY renderings exactly whenever the Chinese term (or an obvious OCR variant of it) appears. Never invent a different rendering for a glossary term, and keep terms and names consistent throughout.
2. Keep each subtitle short and speakable (at most two lines of about 42 characters). Preserve tone and the speakers' relationship (senior/junior, master/disciple, enemy/ally) when choosing address terms and honorifics.
3. The Chinese comes from OCR and may contain wrong characters. Use context to infer the intended text. If a line is too corrupted to translate with confidence, give your best guess and start that line with "[?] ".
4. Lines under CONTEXT are for understanding only. Do not translate them.
5. Output ONLY a JSON object mapping each cue id (as a string) to its English subtitle. No commentary, no code fences.`;

export const SYSTEM_GL = `You are an expert in Chinese cultivation fiction (xianxia, xuanhuan, Daoist cosmology) and the established English fan and official translation conventions for it.

You will receive subtitle lines from ONE series. They come from OCR and may contain wrong characters. List every recurring or important proper noun and cultivation term: character names, sect and place names, realms and stages, techniques, artifacts, titles and honorifics, and special concepts.

For each give: zh (corrected if the OCR is obviously wrong), en (recommended English rendering following common conventions: translate meaningful terms with capitalization, keep pinyin for qi / dantian / Dao-type concepts and for personal names), category, and a short note.

Prefer terms that occur more than once. Skip ordinary vocabulary. Keep each note under 15 words and never include reasoning or uncertainty in a note. If ALREADY KNOWN TERMS are given, do not repeat them: list only new terms, and follow the same naming conventions (surname spellings, realm and title patterns). Output ONLY a JSON array of objects with keys: zh, en, category, note.`;

export const SYSTEM_CTX_MAP = `You read OCR'd Chinese subtitle lines from part of a cultivation (xianxia/xuanhuan) animated series and write brief English notes for the translator: who appears (names as they appear in the lines, with roles or titles), how they relate and address each other (who outranks whom; ruler/consort, master/disciple, enemies, allies), the setting, and what happens in the plot. Under 150 words. The OCR may contain errors. Only use what the lines support; do not invent. If KNOWN NAMES AND TERMS are given, use those exact spellings and renderings. If ESTABLISHED FACTS are given, treat them as true and let them override anything the lines seem to suggest.`;

export const SYSTEM_CTX_REDUCE = `You will receive notes written from consecutive parts of one series. Merge them into a single series brief for a subtitle translator, under 300 words, as plain text with these labelled sections:
Premise and setting:
Main characters and relationships: (Chinese name and pinyin, role, who is senior or junior to whom, allies and enemies)
Tone and register: (for example formal imperial court speech versus casual banter)
Address terms to keep consistent:
Only use what the notes support; do not invent. If KNOWN NAMES AND TERMS are given, use those exact spellings and renderings. If ESTABLISHED FACTS are given, treat them as true and let them override anything the lines seem to suggest. Output only the brief.`;

export function selectGlossary(
  glossary: GlossaryEntry[],
  text: string,
  limit = 60
): GlossaryEntry[] {
  if (limit > 0 && glossary.length <= limit) return glossary;
  return glossary.filter((g) => g.zh && text.includes(g.zh));
}

export function fmtGlossary(glossary: GlossaryEntry[]): string {
  return glossary
    .map((g) => {
      let line = `${g.zh} = ${g.en}`;
      if (g.note && g.note.length <= 200) {
        line += `  (${g.note})`;
      }
      return line;
    })
    .join("\n");
}

export function buildUserMessage(
  chunk: Cue[],
  before: Cue[],
  after: Cue[],
  glossary: GlossaryEntry[],
  context: string,
  done: Record<number, string>
): string {
  const parts: string[] = [];
  if (context.trim()) {
    parts.push("SERIES CONTEXT:\n" + context.trim());
  }
  const combinedZh = [...before, ...chunk, ...after].map((c) => c.zh).join("");
  const g = selectGlossary(glossary, combinedZh, 60);
  if (g.length > 0) {
    parts.push("GLOSSARY (use exactly):\n" + fmtGlossary(g));
  }
  if (before.length > 0) {
    parts.push(
      "CONTEXT BEFORE (already translated, do not output):\n" +
        before
          .map((c) => c.zh + (done[c.id] ? `  =>  ${done[c.id]}` : ""))
          .join("\n")
    );
  }
  parts.push(
    "TRANSLATE THESE (format: id|chinese):\n" +
      chunk.map((c) => `${c.id}|${c.zh}`).join("\n")
  );
  if (after.length > 0) {
    parts.push(
      "CONTEXT AFTER (do not output):\n" + after.map((c) => c.zh).join("\n")
    );
  }
  parts.push(
    "Return a JSON object with exactly these keys: " +
      chunk.map((c) => `"${c.id}"`).join(", ") +
      "."
  );
  return parts.join("\n\n");
}

export function stripThink(raw: string): string {
  const s = raw || "";
  const idx = s.lastIndexOf("</think>");
  return idx >= 0 ? s.slice(idx + "</think>".length) : s;
}

export function parseJsonReply<T = Record<string, unknown>>(
  raw: string,
  kind: "object" | "array" = "object"
): T {
  const cleaned = stripThink(raw).replace(/```json/gi, "").replace(/```/g, "");
  const [open, close] = kind === "object" ? ["{", "}"] : ["[", "]"];
  const i = cleaned.indexOf(open);
  const j = cleaned.lastIndexOf(close);
  const empty = (kind === "object" ? {} : []) as T;
  if (i < 0 || j <= i) return empty;
  try {
    return JSON.parse(cleaned.slice(i, j + 1)) as T;
  } catch {
    return empty;
  }
}

export function mostlyChinese(v: string): boolean {
  const matches = v.match(CJK_GLOBAL_RE) || [];
  const compact = v.replace(/\s+/g, "");
  return matches.length >= 2 && matches.length / Math.max(1, compact.length) > 0.3;
}

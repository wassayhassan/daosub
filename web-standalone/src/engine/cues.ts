/**
 * Exact TypeScript port of daosub/subtitles/cues.py and daosub/subtitles/srt.py.
 */
import type { Cue, OcrSample } from "@/lib/types";

export const CJK_RE = /[\u4e00-\u9fff]/;
export const CJK_GLOBAL_RE = /[\u4e00-\u9fff]/g;
export const FLAG_RE = /^\s*\[\?\]\s*/;

/**
 * Computes SequenceMatcher-style Gestalt similarity ratio (2 * M / T) using longest common substring
 * matching, matching Python's difflib.SequenceMatcher(None, a, b).ratio() closely.
 */
export function sequenceRatio(a: string, b: string): number {
  if (a === b) return 1.0;
  const lenA = a.length;
  const lenB = b.length;
  if (!lenA || !lenB) return 0.0;

  function matchedChars(a0: number, a1: number, b0: number, b1: number): number {
    let bestI = a0;
    let bestJ = b0;
    let bestSize = 0;
    const prev = new Int32Array(b1 - b0 + 1);
    const curr = new Int32Array(b1 - b0 + 1);
    for (let i = a0; i < a1; i++) {
      curr.fill(0);
      const ch = a.charCodeAt(i);
      for (let j = b0; j < b1; j++) {
        if (ch === b.charCodeAt(j)) {
          const val = prev[j - b0] + 1;
          curr[j - b0 + 1] = val;
          if (val > bestSize) {
            bestSize = val;
            bestI = i - val + 1;
            bestJ = j - val + 1;
          }
        }
      }
      prev.set(curr);
    }
    if (bestSize === 0) return 0;
    let total = bestSize;
    if (bestI > a0 && bestJ > b0) {
      total += matchedChars(a0, bestI, b0, bestJ);
    }
    if (bestI + bestSize < a1 && bestJ + bestSize < b1) {
      total += matchedChars(bestI + bestSize, a1, bestJ + bestSize, b1);
    }
    return total;
  }

  return (2.0 * matchedChars(0, lenA, 0, lenB)) / (lenA + lenB);
}

export function sameLine(a: string, b: string, sim = 0.75): boolean {
  if (a === b) return true;
  if (sequenceRatio(a.replace(/\s+/g, ""), b.replace(/\s+/g, "")) < sim) {
    return false;
  }
  const aParts = a.trim().split(/\s+/).filter(Boolean);
  const bParts = b.trim().split(/\s+/).filter(Boolean);
  const bSet = new Set(bParts);
  const common = new Set(aParts.filter((t) => bSet.has(t)));
  const ra = aParts.filter((t) => !common.has(t)).join("");
  const rb = bParts.filter((t) => !common.has(t)).join("");
  if (!ra || !rb) {
    return ((ra + rb).match(CJK_GLOBAL_RE) || []).length <= 1;
  }
  return sequenceRatio(ra, rb) >= 0.5;
}

export function buildCues(
  samples: OcrSample[],
  dt: number,
  sim = 0.75,
  minVotes = 2
): Cue[] {
  const cues: Cue[] = [];
  let cur: {
    start: number;
    ref: string;
    last: string;
    votes: Map<string, number>;
    n: number;
    until: number | null;
  } | null = null;

  function close(end: number) {
    if (cur && cur.n >= minVotes) {
      let bestText = "";
      let bestVotes = -1;
      for (const [txt, cnt] of cur.votes.entries()) {
        if (cnt > bestVotes || (cnt === bestVotes && txt.length > bestText.length)) {
          bestVotes = cnt;
          bestText = txt;
        }
      }
      const finalEnd = cur.until !== null ? Math.min(end, cur.until) : end;
      cues.push({
        id: 0,
        start: Math.round(cur.start * 1000) / 1000,
        end: Math.round(finalEnd * 1000) / 1000,
        zh: bestText.trim(),
      });
    }
    cur = null;
  }

  const onset = (s: OcrSample) => (s.length > 2 ? s[2] : s[0]);
  const cont = (s: OcrSample) => s.length > 3 && Boolean(s[3]);
  const until = (s: OcrSample) => (s.length > 4 ? s[4] : null);

  for (let k = 0; k < samples.length; k++) {
    const s = samples[k];
    const text = s[1] || "";
    if (!text.trim()) {
      if (cur && cont(s)) {
        cur.until = until(s);
        continue;
      }
      close(onset(s));
    } else if (cur && (text === cur.last || sameLine(cur.ref, text, sim))) {
      cur.votes.set(text, (cur.votes.get(text) || 0) + 1);
      cur.n += 1;
      cur.last = text;
      cur.until = until(s);
    } else {
      close(onset(s));
      let j = k;
      while (j > 0 && cont(samples[j]) && !(samples[j - 1][1] || "").trim()) {
        j -= 1;
      }
      const votes = new Map<string, number>();
      votes.set(text, 1);
      cur = {
        start: onset(samples[j]),
        ref: text,
        last: text,
        votes,
        n: 1,
        until: until(s),
      };
    }
  }

  close(samples.length ? samples[samples.length - 1][0] + dt : 0.0);

  for (let i = 0; i < cues.length; i++) {
    cues[i].id = i + 1;
    if (i + 1 < cues.length && cues[i].end > cues[i + 1].start) {
      cues[i].end = cues[i + 1].start;
    }
  }
  return cues;
}

export function mergeNeighbours(cues: Cue[], gap = 0.6, sim = 0.85): Cue[] {
  const out: Cue[] = [];
  for (const c of cues) {
    if (out.length > 0) {
      const m = out[out.length - 1];
      if (
        c.start - m.end <= gap &&
        sequenceRatio(m.zh.replace(/\s+/g, ""), c.zh.replace(/\s+/g, "")) >= sim
      ) {
        m.end = c.end;
        continue;
      }
    }
    out.push({ ...c });
  }
  for (let i = 0; i < out.length; i++) {
    out[i].id = i + 1;
  }
  return out;
}

export function ts(sec: number): string {
  const totalMs = Math.round(Math.max(sec, 0) * 1000);
  const h = Math.floor(totalMs / 3600000);
  const remH = totalMs % 3600000;
  const m = Math.floor(remH / 60000);
  const remM = remH % 60000;
  const s = Math.floor(remM / 1000);
  const ms = remM % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

function wrapText(text: string, width: number): string {
  if (!width || text.length <= width) return text;
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    if (!line) {
      line = w;
    } else if (line.length + 1 + w.length <= width) {
      line += " " + w;
    } else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines.join("\n") || text;
}

export function formatSrt(
  cues: Cue[],
  texts: Record<number, string> | "zh",
  wrap = 42,
  lead = 0.0
): string {
  const blocks: string[] = [];
  let prevEnd = 0.0;
  for (const c of cues) {
    const start = lead ? Math.min(Math.max(c.start - lead, prevEnd), c.start) : c.start;
    prevEnd = c.end;
    let t = texts === "zh" ? c.zh : texts[c.id];
    if (!t) continue;
    if (wrap > 0) t = wrapText(t, wrap);
    blocks.push(`${blocks.length + 1}\n${ts(start)} --> ${ts(c.end)}\n${t}\n`);
  }
  return blocks.join("\n");
}

/** Parse a standard .srt file into cues (for users importing existing Chinese SRTs). */
export function parseSrtToCues(srtText: string): Cue[] {
  const blocks = srtText.replace(/\r\n/g, "\n").trim().split(/\n\s*\n/);
  const cues: Cue[] = [];
  const timeRe = /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})/;
  for (const block of blocks) {
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    const tIdx = lines.findIndex((l) => timeRe.test(l));
    if (tIdx < 0) continue;
    const m = lines[tIdx].match(timeRe);
    if (!m) continue;
    const start =
      Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
    const end =
      Number(m[5]) * 3600 + Number(m[6]) * 60 + Number(m[7]) + Number(m[8]) / 1000;
    const zh = lines.slice(tIdx + 1).join(" ").trim();
    if (!zh) continue;
    cues.push({ id: cues.length + 1, start: Math.round(start * 1000) / 1000, end: Math.round(end * 1000) / 1000, zh });
  }
  return cues;
}

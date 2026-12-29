/**
 * Complete browser-side pipeline runner:
 *   Step 1: OCR (Tesseract.js WASM + pixel-change gate)
 *   Step 2: Clean Ads (ad_model + fixed patterns + custom regexes)
 *   Step 3: Series Brief (map/reduce via LLM)
 *   Step 4: Glossary Discovery (via LLM, optional base glossary)
 *   Step 5: Glossary-locked Batch Translation (auto-resumes from IndexedDB checkpoint)
 *   + Bakeoff multi-model slice comparison & Smoke Test
 */
import type {
  BakeoffData,
  Cue,
  GlossaryEntry,
  ModelTranslationData,
  SmokeTestResult,
  StoredProject,
} from "@/lib/types";
import { cleanSamples, SUSPECT_RE } from "./cleaning";
import { buildCues, FLAG_RE } from "./cues";
import { AbortError, BrowserLLM, QuotaExhaustedError, stamp } from "./llm";
import { runBrowserVideoOcr } from "./ocr";
import {
  buildUserMessage,
  fmtGlossary,
  mostlyChinese,
  parseJsonReply,
  selectGlossary,
  stripThink,
  SYSTEM_CTX_MAP,
  SYSTEM_CTX_REDUCE,
  SYSTEM_GL,
  SYSTEM_TL,
} from "./prompts";
import { getAttachedVideo, getStoredProject, saveStoredProject } from "./store";

export interface RunCallbacks {
  onLog: (line: string) => void;
  onStep?: (index: number, total: number, label: string) => void;
  onProgress?: (pct: number | null) => void;
  onProjectUpdated?: (project: StoredProject) => void;
  signal?: AbortSignal;
}

function fingerprintKey(glossary: GlossaryEntry[], context: string): string {
  const terms = [...glossary]
    .map((g) => `${g.zh}|${g.en}|${g.note || ""}`)
    .sort()
    .join("\n");
  const full = terms + "\n---\n" + context;
  // Simple FNV-1a 64-ish deterministic hash (no Node crypto needed in browser)
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < full.length; i++) {
    const ch = full.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  return (h1 >>> 0).toString(16) + (h2 >>> 0).toString(16);
}

function recordStepTime(project: StoredProject, stepKey: string, elapsedSec: number) {
  project.timing.steps[stepKey] =
    Math.round(((project.timing.steps[stepKey] || 0) + elapsedSec) * 10) / 10;
  project.timing.total_seconds =
    Math.round((project.timing.total_seconds + elapsedSec) * 10) / 10;
}

export async function runStepOcr(project: StoredProject, cb: RunCallbacks): Promise<StoredProject> {
  const attached = getAttachedVideo(project.id);
  if (!attached) {
    throw new Error(
      "Video file is not attached to this browser session. Re-select the video file first."
    );
  }
  const t0 = performance.now();
  const { samples, dt, ocrCalls } = await runBrowserVideoOcr(attached.url, project.settings, {
    onLog: cb.onLog,
    onProgress: (pct) => cb.onProgress?.(pct),
    signal: cb.signal,
  });

  const sim = 0.75;
  const minVotes = 2;
  const cues = buildCues(samples, dt, sim, minVotes);
  project.samplesData = { dt, sim, min_votes: minVotes, samples };
  project.cues = cues;
  recordStepTime(project, "ocr", (performance.now() - t0) / 1000);
  await saveStoredProject(project);
  cb.onProjectUpdated?.(project);
  cb.onLog(
    `[${stamp()}] OCR done: ${cues.length} cues from ${samples.length} ticks (${ocrCalls} OCR calls) in ${((performance.now() - t0) / 60000).toFixed(1)} min.`
  );
  return project;
}

export async function runStepClean(project: StoredProject, cb: RunCallbacks): Promise<StoredProject> {
  if (!project.samplesData) {
    throw new Error("No OCR samples found. Run OCR first.");
  }
  const t0 = performance.now();
  const { raw, cues, report } = cleanSamples(project.samplesData, project.settings.remove || []);
  project.cuesRaw = raw;
  project.cues = cues;
  recordStepTime(project, "clean", (performance.now() - t0) / 1000);
  await saveStoredProject(project);
  cb.onProjectUpdated?.(project);

  cb.onLog(
    `[${stamp()}] Clean done: ${report.ad} cues had ads (${report.dropped} dropped): ${raw.length} -> ${cues.length} cues.`
  );
  if (report.learned.length > 0) {
    cb.onLog("  ad phrases learned: " + report.learned.slice(0, 10).join(" | "));
  }
  const left = cues.filter((c) => SUSPECT_RE.test(c.zh));
  if (left.length > 0) {
    cb.onLog(
      `  note: ${left.length} lines still mention web/gambling terms (e.g. "${left[0].zh}"). If ads, add a --remove regex and re-run Clean.`
    );
  }
  return project;
}

export async function runStepContext(
  project: StoredProject,
  opts: { model?: string; force?: boolean; chunk?: number },
  cb: RunCallbacks
): Promise<StoredProject> {
  if (!project.cues.length) throw new Error("No cues found. Run OCR or import a Chinese SRT first.");
  if (project.seriesContext.trim() && !opts.force) {
    cb.onLog(`[${stamp()}] Series brief already exists — skipping.`);
    return project;
  }

  const t0 = performance.now();
  const modelName = opts.model || project.settings.model || "gemini";
  const llm = BrowserLLM.fromProfileName(modelName);
  const chunk = opts.chunk || 600;
  const factsBlock = project.facts.trim()
    ? `ESTABLISHED FACTS (true; override anything the lines seem to suggest):\n${project.facts.trim()}\n\n`
    : "";

  let glossary = project.glossary;
  if (!glossary.length && project.settings.base_glossary_project_id) {
    const baseProj = await getStoredProject(project.settings.base_glossary_project_id);
    if (baseProj?.glossary.length) glossary = baseProj.glossary;
  }

  const notes: string[] = [];
  const totalChunks = Math.ceil(project.cues.length / chunk);
  for (let s = 0; s < project.cues.length; s += chunk) {
    if (cb.signal?.aborted) throw new AbortError();
    const slice = project.cues.slice(s, s + chunk);
    const lines = slice.map((c) => c.zh).join("\n");
    const names = selectGlossary(glossary, lines, 0);
    const user =
      factsBlock +
      (names.length ? `KNOWN NAMES AND TERMS:\n${fmtGlossary(names)}\n\n` : "") +
      "SUBTITLE LINES:\n" +
      lines;
    const out = stripThink(
      await llm.complete(SYSTEM_CTX_MAP, user, { maxTokens: 3000, onLog: cb.onLog, signal: cb.signal })
    ).trim();
    if (out) notes.push(out);
    cb.onLog(`  context: read cues ${s + 1}-${Math.min(s + chunk, project.cues.length)}`);
    cb.onProgress?.(Math.round(((Math.floor(s / chunk) + 1) / (totalChunks + 1)) * 100));
  }

  if (notes.length === 0) {
    cb.onLog("WARNING: could not generate series brief; continuing without it.");
    return project;
  }

  let brief = notes[0];
  if (notes.length > 1) {
    const joined = notes.map((n, i) => `Part ${i + 1}:\n${n}`).join("\n\n");
    const user =
      factsBlock +
      (glossary.length ? `KNOWN NAMES AND TERMS:\n${fmtGlossary(glossary.slice(0, 120))}\n\n` : "") +
      joined;
    const merged = stripThink(
      await llm.complete(SYSTEM_CTX_REDUCE, user, { maxTokens: 4000, onLog: cb.onLog, signal: cb.signal })
    ).trim();
    brief = merged || joined;
  }

  project.seriesContext = brief;
  recordStepTime(project, "brief", (performance.now() - t0) / 1000);
  await saveStoredProject(project);
  cb.onProjectUpdated?.(project);
  cb.onLog(`[${stamp()}] Series brief saved (${brief.length} chars).`);
  return project;
}

export async function runStepGlossary(
  project: StoredProject,
  opts: { model?: string; baseGlossary?: GlossaryEntry[]; chunk?: number; keepNotes?: boolean },
  cb: RunCallbacks
): Promise<StoredProject> {
  if (!project.cues.length) throw new Error("No cues found. Run OCR or import a Chinese SRT first.");

  const t0 = performance.now();
  const modelName = opts.model || project.settings.model || "gemini";
  const llm = BrowserLLM.fromProfileName(modelName);
  const chunk = opts.chunk || 500;

  let base: GlossaryEntry[] = opts.baseGlossary || [];
  if (!base.length && project.settings.base_glossary_project_id) {
    const baseProj = await getStoredProject(project.settings.base_glossary_project_id);
    if (baseProj?.glossary.length) base = baseProj.glossary;
  }
  const cleanBase = base.map(({ new: _n, ...rest }) => ({ ...rest }));
  const known = new Set(cleanBase.map((g) => g.zh));
  const ctxText = project.seriesContext.trim() || project.contextMeta.trim();
  const ctxBlock = ctxText ? `SERIES CONTEXT:\n${ctxText}\n\n` : "";

  const found = new Map<string, GlossaryEntry>();
  const totalChunks = Math.ceil(project.cues.length / chunk);
  for (let s = 0; s < project.cues.length; s += chunk) {
    if (cb.signal?.aborted) throw new AbortError();
    const lines = project.cues
      .slice(s, s + chunk)
      .map((c) => c.zh)
      .join("\n");
    const rel = cleanBase.filter((g) => lines.includes(g.zh));
    const knownBlock = rel.length ? `ALREADY KNOWN TERMS (keep these renderings):\n${fmtGlossary(rel)}\n\n` : "";
    const rawReply = await llm.complete(
      SYSTEM_GL,
      ctxBlock + knownBlock + "SUBTITLE LINES:\n" + lines,
      { maxTokens: 6000, onLog: cb.onLog, signal: cb.signal }
    );
    const arr = parseJsonReply<GlossaryEntry[]>(rawReply, "array");
    if (Array.isArray(arr)) {
      for (const g of arr) {
        if (g && typeof g === "object" && g.zh && g.en && !found.has(g.zh) && !known.has(g.zh)) {
          found.set(g.zh, { ...g });
        }
      }
    }
    cb.onLog(`  glossary: processed cues ${s + 1}-${Math.min(s + chunk, project.cues.length)}`);
    cb.onProgress?.(Math.round(((Math.floor(s / chunk) + 1) / totalChunks) * 100));
  }

  const allText = project.cues.map((c) => c.zh).join("\n");
  const added: GlossaryEntry[] = [];
  let dropped = 0;
  for (const g of found.values()) {
    const count = allText.split(g.zh).length - 1;
    if (count === 0) {
      dropped += 1;
      continue;
    }
    const entry: GlossaryEntry = { zh: g.zh, en: g.en, count };
    if (opts.keepNotes && g.note) entry.note = g.note;
    if (cleanBase.length > 0) entry.new = true;
    added.push(entry);
  }
  added.sort((a, b) => (b.count || 0) - (a.count || 0));

  project.glossary = [...cleanBase, ...added];
  recordStepTime(project, "glossary", (performance.now() - t0) / 1000);
  await saveStoredProject(project);
  cb.onProjectUpdated?.(project);

  if (dropped) cb.onLog(`  dropped ${dropped} hallucinated terms not in subtitles`);
  cb.onLog(
    `[${stamp()}] Glossary saved: ${project.glossary.length} total (${cleanBase.length} base + ${added.length} new).`
  );
  return project;
}

export async function translateSlice(
  llm: BrowserLLM,
  cues: Cue[],
  glossary: GlossaryEntry[],
  context: string,
  opts: {
    batch: number;
    overlap: number;
    start?: number;
    end?: number;
    existingCheckpoint?: { key: string; by_zh: Record<string, string>; flagged_zh: string[] };
    onSaveCheckpoint?: (ckpt: { key: string; by_zh: Record<string, string>; flagged_zh: string[] }, done: Record<number, string>, flagged: Set<number>) => Promise<void>;
    onLog?: (line: string) => void;
    onProgress?: (pct: number) => void;
    signal?: AbortSignal;
  }
): Promise<{ done: Record<number, string>; flagged: Set<number>; missing: number[] }> {
  const start = opts.start ?? 0;
  const end = Math.min(opts.end ?? cues.length, cues.length);
  const pos = new Map<number, number>(cues.map((c, i) => [c.id, i]));
  const key = fingerprintKey(glossary, context);
  const done: Record<number, string> = {};
  const flagged = new Set<number>();

  if (opts.existingCheckpoint) {
    if (opts.existingCheckpoint.key === key) {
      const fl = new Set(opts.existingCheckpoint.flagged_zh || []);
      for (const c of cues) {
        const hit = opts.existingCheckpoint.by_zh[c.zh];
        if (hit) {
          done[c.id] = hit;
          if (fl.has(c.zh)) flagged.add(c.id);
        }
      }
      if (Object.keys(done).length > 0) {
        opts.onLog?.(
          `  resuming: ${Object.keys(done).length} of ${cues.length} lines already translated`
        );
      }
    } else {
      opts.onLog?.("  glossary or context changed since last run; translating fresh");
    }
  }

  const persist = async () => {
    if (!opts.onSaveCheckpoint) return;
    const by_zh: Record<string, string> = {};
    const flagged_zh: string[] = [];
    for (const c of cues) {
      if (done[c.id]) {
        by_zh[c.zh] = done[c.id];
        if (flagged.has(c.id)) flagged_zh.push(c.zh);
      }
    }
    await opts.onSaveCheckpoint({ key, by_zh, flagged_zh }, done, flagged);
  };

  async function attempt(group: Cue[]) {
    const i0 = pos.get(group[0].id) ?? 0;
    const i1 = pos.get(group[group.length - 1].id) ?? i0;
    const before = cues.slice(Math.max(0, i0 - opts.overlap), i0);
    const after = cues.slice(i1 + 1, i1 + 1 + opts.overlap);
    const userMsg = buildUserMessage(group, before, after, glossary, context, done);
    const reply = await llm.complete(SYSTEM_TL, userMsg, {
      onLog: opts.onLog,
      signal: opts.signal,
    });
    const data = parseJsonReply<Record<string, unknown>>(reply, "object");
    for (const c of group) {
      const rawV = data[String(c.id)];
      if (typeof rawV !== "string") continue;
      const isFlag = FLAG_RE.test(rawV);
      const cleaned = rawV.replace(FLAG_RE, "").trim();
      if (cleaned && !mostlyChinese(cleaned)) {
        done[c.id] = cleaned;
        if (isFlag) flagged.add(c.id);
      }
    }
  }

  try {
    for (let s = start; s < end; s += opts.batch) {
      if (opts.signal?.aborted) throw new AbortError();
      const e = Math.min(s + opts.batch, end);
      let todo = cues.slice(s, e).filter((c) => !done[c.id]);
      if (todo.length === 0) {
        opts.onProgress?.(Math.round(((e - start) / Math.max(1, end - start)) * 100));
        continue;
      }
      for (const size of [opts.batch, opts.batch, 8, 1, 1]) {
        for (let k = 0; k < todo.length; k += size) {
          if (opts.signal?.aborted) throw new AbortError();
          await attempt(todo.slice(k, k + size));
        }
        todo = cues.slice(s, e).filter((c) => !done[c.id]);
        if (todo.length === 0) break;
      }
      await persist();
      opts.onLog?.(`  [${llm.name}] cues ${s + 1}-${e} / ${end}`);
      opts.onProgress?.(Math.round(((e - start) / Math.max(1, end - start)) * 100));
    }
  } finally {
    await persist();
  }

  const missing = cues.slice(start, end).filter((c) => !done[c.id]).map((c) => c.id);
  return { done, flagged, missing };
}

export async function runStepTranslate(
  project: StoredProject,
  opts: { model?: string; fresh?: boolean; batch?: number; overlap?: number },
  cb: RunCallbacks
): Promise<StoredProject> {
  if (!project.cues.length) throw new Error("No cues found. Run OCR or import a Chinese SRT first.");

  const t0 = performance.now();
  const modelName = opts.model || project.settings.model || "gemini";
  const llm = BrowserLLM.fromProfileName(modelName);
  const batch = opts.batch || llm.profile.batch || 60;
  const overlap = opts.overlap ?? 8;
  const context = project.seriesContext.trim() || project.contextMeta.trim();

  // Resume from this model's checkpoint, or carry over from another model's most recent checkpoint
  let existingCkpt = !opts.fresh ? project.translations[modelName]?.checkpoint : undefined;
  if (!opts.fresh && !existingCkpt) {
    const others = Object.values(project.translations)
      .filter((t) => t.checkpoint)
      .sort((a, b) => b.updated_at - a.updated_at);
    if (others.length > 0) {
      existingCkpt = others[0].checkpoint;
      cb.onLog(`  continuing from saved progress of profile '${others[0].model}'`);
    }
  }

  const saveCkpt = async (
    ckpt: { key: string; by_zh: Record<string, string>; flagged_zh: string[] },
    done: Record<number, string>,
    flagged: Set<number>
  ) => {
    const partialTexts: Record<number, string> = {};
    for (const c of project.cues) {
      if (done[c.id]) partialTexts[c.id] = done[c.id];
    }
    const entry: ModelTranslationData = {
      model: modelName,
      texts: partialTexts,
      flagged: Array.from(flagged),
      missing: project.cues.filter((c) => !done[c.id]).map((c) => c.id),
      checkpoint: ckpt,
      updated_at: Date.now(),
    };
    project.translations[modelName] = entry;
    await saveStoredProject(project);
    cb.onProjectUpdated?.(project);
  };

  let res = await translateSlice(llm, project.cues, project.glossary, context, {
    batch,
    overlap,
    existingCheckpoint: existingCkpt,
    onSaveCheckpoint: saveCkpt,
    onLog: cb.onLog,
    onProgress: (pct) => cb.onProgress?.(pct),
    signal: cb.signal,
  });

  // One final retry pass for skipped lines (matches daosub/commands/translate.py)
  for (let pass = 0; pass < 2 && res.missing.length > 0; pass++) {
    cb.onLog(`  ${res.missing.length} lines still untranslated; retrying...`);
    res = await translateSlice(llm, project.cues, project.glossary, context, {
      batch,
      overlap,
      existingCheckpoint: project.translations[modelName]?.checkpoint,
      onSaveCheckpoint: saveCkpt,
      onLog: cb.onLog,
      signal: cb.signal,
    });
  }

  const finalTexts: Record<number, string> = {};
  for (const c of project.cues) {
    finalTexts[c.id] = res.done[c.id] || `[untranslated] ${c.zh}`;
  }
  project.translations[modelName] = {
    model: modelName,
    texts: finalTexts,
    flagged: Array.from(res.flagged),
    missing: res.missing,
    checkpoint: project.translations[modelName]?.checkpoint,
    updated_at: Date.now(),
  };

  recordStepTime(project, "translate", (performance.now() - t0) / 1000);
  await saveStoredProject(project);
  cb.onProjectUpdated?.(project);
  cb.onLog(
    `[${stamp()}] Done in ${((performance.now() - t0) / 60000).toFixed(1)} min | ${project.cues.length} cues | ${res.flagged.size} flagged | ${res.missing.length} missing`
  );
  return project;
}

export async function runStepBakeoff(
  project: StoredProject,
  opts: { models: string[]; start: number; count: number; batch?: number; overlap?: number },
  cb: RunCallbacks
): Promise<StoredProject> {
  if (!project.cues.length) throw new Error("No cues found.");
  if (opts.models.length < 2) throw new Error("Select at least 2 models.");

  const end = Math.min(opts.start + opts.count, project.cues.length);
  const sl = project.cues.slice(opts.start, end);
  if (!sl.length) throw new Error("Empty cue slice — check start/count.");

  const context = project.seriesContext.trim() || project.contextMeta.trim();
  const results: Record<string, Record<number, string>> = {};
  const stats: BakeoffData["stats"] = [];

  for (let i = 0; i < opts.models.length; i++) {
    const name = opts.models[i];
    cb.onLog(`\n[${stamp()}] Bakeoff (${i + 1}/${opts.models.length}): running ${name}...`);
    const llm = BrowserLLM.fromProfileName(name);
    const t0 = performance.now();
    const { done, flagged, missing } = await translateSlice(
      llm,
      project.cues,
      project.glossary,
      context,
      {
        batch: opts.batch || 40,
        overlap: opts.overlap ?? 8,
        start: opts.start,
        end,
        onLog: cb.onLog,
        signal: cb.signal,
      }
    );
    results[name] = done;
    let hit = 0;
    let opp = 0;
    for (const c of sl) {
      const en = (done[c.id] || "").toLowerCase();
      for (const g of project.glossary) {
        if (g.zh && c.zh.includes(g.zh)) {
          opp++;
          if (en.includes(g.en.toLowerCase())) hit++;
        }
      }
    }
    const elapsed = Math.round((performance.now() - t0) / 1000);
    stats.push({
      model: name,
      time_s: String(elapsed),
      missing: String(missing.length),
      flagged: String(flagged.size),
      glossary_hits: opp ? `${hit}/${opp} (${Math.round((100 * hit) / opp)}%)` : "n/a",
    });
  }

  const esc = (s: string) => (s || "").replace(/\|/g, "/").replace(/\n/g, " ");
  const mdLines = [
    `# Bakeoff: cues ${sl[0].id}-${sl[sl.length - 1].id}\n`,
    "| model | time (s) | missing | flagged [?] | glossary hits |",
    "|---|---|---|---|---|",
    ...stats.map((s) => `| ${s.model} | ${s.time_s} | ${s.missing} | ${s.flagged} | ${s.glossary_hits} |`),
    "",
    "## Side by side",
    "",
    "| id | zh | " + opts.models.join(" | ") + " |",
    "|---|---|" + "---|".repeat(opts.models.length),
    ...sl.map(
      (c) =>
        `| ${c.id} | ${esc(c.zh)} | ` +
        opts.models.map((m) => esc(results[m][c.id] || "")).join(" | ") +
        " |"
    ),
  ];

  project.bakeoff = {
    title: `Bakeoff: cues ${sl[0].id}-${sl[sl.length - 1].id}`,
    models: opts.models,
    stats,
    rows: sl.map((c) => ({
      id: c.id,
      zh: c.zh,
      translations: Object.fromEntries(opts.models.map((m) => [m, results[m][c.id] || ""])),
    })),
    raw_markdown: mdLines.join("\n"),
  };

  await saveStoredProject(project);
  cb.onProjectUpdated?.(project);
  cb.onLog(`[${stamp()}] Bakeoff complete.`);
  return project;
}

export async function runFullPipeline(
  project: StoredProject,
  opts: { redoOcr?: boolean; model?: string; noAutoContext?: boolean },
  cb: RunCallbacks
): Promise<StoredProject> {
  const model = opts.model || project.settings.model || "gemini";
  project.timing.runs += 1;

  try {
    // 1. OCR
    cb.onStep?.(1, 5, "OCR Subtitles (in-browser)");
    if (opts.redoOcr || (!project.samplesData && project.cues.length === 0)) {
      cb.onLog(`[${stamp()}] STEP 1/5: reading subtitles (browser OCR)`);
      await runStepOcr(project, cb);
    } else {
      cb.onLog(`[${stamp()}] STEP 1/5: OCR already done — skipping`);
    }

    // 2. Clean
    cb.onStep?.(2, 5, "Clean Ads");
    if (project.samplesData) {
      cb.onLog(`\n[${stamp()}] STEP 2/5: cleaning ads & rebuilding cues`);
      await runStepClean(project, cb);
    } else {
      cb.onLog(`\n[${stamp()}] STEP 2/5: using imported cues — skipping sample clean`);
    }

    // 3. Series Brief
    cb.onStep?.(3, 5, "Series Brief (API)");
    if (!opts.noAutoContext && !project.seriesContext.trim()) {
      cb.onLog(`\n[${stamp()}] STEP 3/5: writing series brief (API)`);
      await runStepContext(project, { model }, cb);
    } else {
      cb.onLog(`\n[${stamp()}] STEP 3/5: series brief skipped / already exists`);
    }

    // 4. Glossary
    cb.onStep?.(4, 5, "Glossary Discovery (API)");
    if (project.glossary.length === 0) {
      cb.onLog(`\n[${stamp()}] STEP 4/5: building glossary (API)`);
      await runStepGlossary(project, { model }, cb);
    } else {
      cb.onLog(`\n[${stamp()}] STEP 4/5: glossary already exists (${project.glossary.length} terms) — skipping`);
    }

    // 5. Translate
    cb.onStep?.(5, 5, "Translating (API, auto-resumes)");
    cb.onLog(`\n[${stamp()}] STEP 5/5: translating cues with ${model}`);
    await runStepTranslate(project, { model }, cb);
    cb.onLog(`\n[${stamp()}] Pipeline complete! Open Subtitles & Export to review and download .srt.`);
  } catch (err) {
    if (err instanceof QuotaExhaustedError) {
      cb.onLog(
        `\n[quota reached] ${err.message}\nAll completed lines are saved in your browser. Resume later or switch model profile to continue from where it stopped.`
      );
    }
    throw err;
  }

  return project;
}

export async function runSmokeTest(profileName: string): Promise<SmokeTestResult> {
  const t0 = performance.now();
  try {
    const llm = BrowserLLM.fromProfileName(profileName);
    const cues: Cue[] = [
      { id: 1, start: 0, end: 2, zh: "他已经结成金丹了" },
      { id: 2, start: 2, end: 4, zh: "师兄，你的道心不稳" },
    ];
    const glossary: GlossaryEntry[] = [
      { zh: "金丹", en: "Golden Core" },
      { zh: "道心", en: "Dao heart" },
    ];
    const { done, missing } = await translateSlice(llm, cues, glossary, "", {
      batch: 10,
      overlap: 0,
    });
    const lines = cues.map((c) => ({ zh: c.zh, en: done[c.id] || "(missing)" }));
    const passed = (done[1] || "").toLowerCase().includes("golden core") && missing.length === 0;
    return {
      model: profileName,
      passed,
      elapsed_s: Math.round((performance.now() - t0) / 100) / 10,
      lines,
    };
  } catch (err) {
    return {
      model: profileName,
      passed: false,
      elapsed_s: Math.round((performance.now() - t0) / 100) / 10,
      error: err instanceof Error ? err.message : String(err),
      lines: [],
    };
  }
}

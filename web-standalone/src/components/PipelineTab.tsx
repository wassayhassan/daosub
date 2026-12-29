"use client";

import React, { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Circle,
  Clock,
  Play,
  Plus,
  RefreshCw,
  Sliders,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { SUSPECT_RE } from "@/engine/cleaning";
import { defaultOcrWorkers, formatDuration, getAttachedVideo, saveStoredProject } from "@/engine/store";
import type { JobState, ModelProfile, StoredProject } from "@/lib/types";
import { JobConsole } from "./JobConsole";

interface Props {
  project: StoredProject;
  allProjects: StoredProject[];
  profiles: ModelProfile[];
  activeJob: JobState | null;
  onRunAll: (project: StoredProject, opts: { redoOcr: boolean; model: string; noAutoContext: boolean }) => void;
  onRunStep: (project: StoredProject, step: "ocr" | "clean" | "context" | "glossary" | "translate", model: string) => void;
  onStopJob: () => void;
  onReattachVideo: (file: File) => void;
  onProjectSaved: (p: StoredProject) => void;
  onOpenSettings: () => void;
}

export function PipelineTab({
  project,
  allProjects,
  profiles,
  activeJob,
  onRunAll,
  onRunStep,
  onStopJob,
  onReattachVideo,
  onProjectSaved,
  onOpenSettings,
}: Props) {
  const s = project.settings;
  const [model, setModel] = useState(s.model || "gemini");
  const [ocrLang, setOcrLang] = useState<"chi_sim" | "chi_sim+chi_tra">(s.ocr_lang || "chi_sim");
  const [ocrWorkers, setOcrWorkers] = useState(s.ocr_workers ?? defaultOcrWorkers());
  const [baseProjId, setBaseProjId] = useState(s.base_glossary_project_id || "");
  const [sampleFps, setSampleFps] = useState(s.sample_fps ?? 2.0);
  const [textThresh, setTextThresh] = useState(s.text_thresh ?? 195);
  const [noGate, setNoGate] = useState(s.no_gate ?? false);
  const [redoOcr, setRedoOcr] = useState(false);
  const [noAutoContext, setNoAutoContext] = useState(s.no_auto_context ?? false);
  const [removes, setRemoves] = useState<string[]>(s.remove || []);
  const [newRegex, setNewRegex] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);

  const attached = getAttachedVideo(project.id);
  const selectedProfile = profiles.find((p) => p.name === model);
  const isRunning = activeJob?.status === "running";

  const transValues = Object.values(project.translations);
  const primaryTrans = project.translations[model] || transValues[0];
  const translatedCount = primaryTrans
    ? Object.values(primaryTrans.texts).filter((v) => v && !v.startsWith("[untranslated]")).length
    : 0;
  const isTranslatedComplete =
    Boolean(primaryTrans) && project.cues.length > 0 && primaryTrans.missing.length === 0;
  const isTranslatedPartial = Boolean(primaryTrans) && !isTranslatedComplete && translatedCount > 0;
  const suspectCount = project.cues.filter((c) => SUSPECT_RE.test(c.zh)).length;
  const newGlossaryCount = project.glossary.filter((g) => g.new).length;

  async function persistSettings(): Promise<StoredProject> {
    const updated: StoredProject = {
      ...project,
      settings: {
        ...project.settings,
        model,
        ocr_lang: ocrLang,
        ocr_workers: ocrWorkers,
        base_glossary_project_id: baseProjId,
        sample_fps: sampleFps,
        text_thresh: textThresh,
        no_gate: noGate,
        no_auto_context: noAutoContext,
        remove: removes,
      },
    };
    await saveStoredProject(updated);
    onProjectSaved(updated);
    return updated;
  }

  async function handleRunAllClick() {
    const updated = await persistSettings();
    onRunAll(updated, { redoOcr, model, noAutoContext });
  }

  async function handleStepClick(step: "ocr" | "clean" | "context" | "glossary" | "translate") {
    const updated = await persistSettings();
    onRunStep(updated, step, model);
  }

  function addRegex() {
    const trimmed = newRegex.trim();
    if (!trimmed || removes.includes(trimmed)) return;
    setRemoves([...removes, trimmed]);
    setNewRegex("");
  }

  const steps = [
    {
      key: "ocr" as const,
      num: "1",
      title: "Browser OCR",
      desc: "Tesseract WASM on your PC",
      done: Boolean(project.samplesData) || project.cues.length > 0,
      meta: project.cues.length ? `${project.cues.length} cues` : undefined,
      time: project.timing.steps.ocr,
      disabled: !attached,
    },
    {
      key: "clean" as const,
      num: "2",
      title: "Clean Ads",
      desc: "Learn & strip ad banners",
      done: Boolean(project.cuesRaw),
      meta: suspectCount ? `${suspectCount} suspect` : undefined,
      time: project.timing.steps.clean,
      disabled: !project.samplesData,
    },
    {
      key: "context" as const,
      num: "3",
      title: "Series Brief",
      desc: "Characters & premise (API)",
      done: Boolean(project.seriesContext.trim()),
      time: project.timing.steps.brief,
      disabled: project.cues.length === 0,
    },
    {
      key: "glossary" as const,
      num: "4",
      title: "Glossary",
      desc: "Lock cultivation terms (API)",
      done: project.glossary.length > 0,
      meta: project.glossary.length
        ? `${project.glossary.length} terms${newGlossaryCount ? ` (${newGlossaryCount} new)` : ""}`
        : undefined,
      time: project.timing.steps.glossary,
      disabled: project.cues.length === 0,
    },
    {
      key: "translate" as const,
      num: "5",
      title: "Translate",
      desc: "Glossary-locked batches (API)",
      done: isTranslatedComplete,
      partial: isTranslatedPartial,
      meta: primaryTrans
        ? `${translatedCount}/${project.cues.length} (${primaryTrans.model})`
        : undefined,
      time: project.timing.steps.translate,
      disabled: project.cues.length === 0,
    },
  ];

  const reusableProjects = allProjects.filter(
    (p) => p.id !== project.id && p.glossary.length > 0
  );

  return (
    <div className="space-y-5">
      {/* Re-attach video notice if page was reloaded */}
      {project.videoMeta && !attached && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-500/35 bg-sky-500/10 px-4 py-3 text-xs text-sky-200">
          <div>
            Your cues, glossary, and translations are saved in IndexedDB. To run OCR, crop preview,
            or synced playback again after a page reload, re-select{" "}
            <strong className="font-mono">{project.videoMeta.filename}</strong>:
          </div>
          <label className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500/20 border border-sky-400/40 px-3 py-1.5 text-xs font-semibold text-sky-100 hover:bg-sky-500/30 cursor-pointer">
            <Upload className="h-3.5 w-3.5" />
            Re-attach Video
            <input
              type="file"
              accept="video/*,.mp4,.webm,.mov,.m4v"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onReattachVideo(f);
              }}
            />
          </label>
        </div>
      )}

      {/* 5-step visual pipeline cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        {steps.map((st) => (
          <div
            key={st.key}
            className={`flex flex-col justify-between rounded-xl border p-3.5 transition ${
              st.done
                ? "border-jade-500/35 bg-jade-500/[0.06]"
                : st.partial
                  ? "border-amberink-500/40 bg-amberink-500/[0.06]"
                  : "border-obsidian-700 bg-obsidian-900"
            }`}
          >
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="font-mono text-[11px] text-zinc-500">STEP {st.num}/5</span>
                {st.done ? (
                  <CheckCircle2 className="h-4 w-4 text-jade-400" />
                ) : st.partial ? (
                  <Clock className="h-4 w-4 text-amberink-400" />
                ) : (
                  <Circle className="h-4 w-4 text-zinc-600" />
                )}
              </div>
              <div className="text-sm font-semibold text-zinc-100">{st.title}</div>
              <div className="text-[11px] text-zinc-400 mt-0.5">{st.desc}</div>
              {st.meta && (
                <div className="mt-2 inline-block rounded bg-obsidian-950/80 px-1.5 py-0.5 font-mono text-[11px] text-jade-300">
                  {st.meta}
                </div>
              )}
              {st.time !== undefined && (
                <div className="mt-1 font-mono text-[10px] text-zinc-500">
                  Time: {formatDuration(st.time)}
                </div>
              )}
            </div>

            <button
              onClick={() => handleStepClick(st.key)}
              disabled={isRunning || st.disabled}
              className="mt-3 w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-obsidian-700 bg-obsidian-850 px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 hover:border-jade-500/50 hover:text-jade-300 disabled:opacity-40 transition"
            >
              {st.done ? <RefreshCw className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              {st.done ? "Re-run" : st.partial ? "Resume" : "Run step"}
            </button>
          </div>
        ))}
      </div>

      {/* Pipeline Runner Panel */}
      <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-amberink-400" />
              End-to-End Browser Pipeline
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              OCR & ad cleaning run locally in your browser; LLM requests use your BYOK key with
              automatic checkpointing to IndexedDB.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAdvanced(!showAdvanced)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-obsidian-700 px-3 py-2 text-xs font-medium text-zinc-300 hover:bg-obsidian-800"
            >
              <Sliders className="h-3.5 w-3.5" />
              {showAdvanced ? "Hide Options" : "More Options"}
            </button>
            <button
              type="button"
              onClick={handleRunAllClick}
              disabled={isRunning || (!attached && project.cues.length === 0)}
              className="inline-flex items-center gap-2 rounded-lg bg-jade-500 px-4 py-2 text-xs font-semibold text-obsidian-950 hover:bg-jade-400 disabled:opacity-40 transition"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              {isTranslatedPartial || project.cues.length > 0
                ? "Resume Full Pipeline"
                : "Run Full Pipeline"}
            </button>
          </div>
        </div>

        {selectedProfile && !selectedProfile.ready && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-amberink-500/35 bg-amberink-500/10 px-3.5 py-2.5 text-xs text-amberink-300">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>
                Profile <strong className="font-mono">{selectedProfile.name}</strong> needs{" "}
                <strong className="font-mono">{selectedProfile.missing_env_vars.join(", ")}</strong>{" "}
                for Brief, Glossary, and Translation steps.
              </span>
            </div>
            <button
              onClick={onOpenSettings}
              className="shrink-0 rounded-md bg-amberink-500/20 border border-amberink-400/40 px-2.5 py-1 text-[11px] font-semibold text-amberink-200 hover:bg-amberink-500/30"
            >
              Add API Key
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Translation Model Profile
            </label>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-3 py-2 text-sm text-zinc-100 focus:border-jade-500 focus:outline-none"
            >
              {profiles.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name} — {p.model} {p.ready ? "✓" : "(key needed)"}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Browser OCR Language (Tesseract WASM)
            </label>
            <select
              value={ocrLang}
              onChange={(e) => setOcrLang(e.target.value as "chi_sim" | "chi_sim+chi_tra")}
              className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-3 py-2 text-sm text-zinc-100 focus:border-jade-500 focus:outline-none"
            >
              <option value="chi_sim">Simplified Chinese (chi_sim — faster)</option>
              <option value="chi_sim+chi_tra">Simplified + Traditional Chinese</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Base Glossary (reuse from another project)
            </label>
            <select
              value={baseProjId}
              onChange={(e) => setBaseProjId(e.target.value)}
              className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-3 py-2 text-sm text-zinc-100 focus:border-jade-500 focus:outline-none"
            >
              <option value="">None (discover fresh)</option>
              {reusableProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} ({p.glossary.length} terms)
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-1 text-xs text-zinc-300">
          <span className="font-mono text-[11px] text-zinc-400 bg-obsidian-950 border border-obsidian-700 rounded px-2 py-1">
            Crop Y: {project.settings.crop_y[0].toFixed(2)}–{project.settings.crop_y[1].toFixed(2)} · X:{" "}
            {project.settings.crop_x[0].toFixed(2)}–{project.settings.crop_x[1].toFixed(2)}
          </span>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={redoOcr}
              onChange={(e) => setRedoOcr(e.target.checked)}
              className="rounded border-obsidian-600 bg-obsidian-950 text-jade-500"
            />
            Redo OCR
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={noAutoContext}
              onChange={(e) => setNoAutoContext(e.target.checked)}
              className="rounded border-obsidian-600 bg-obsidian-950 text-jade-500"
            />
            Skip auto series brief
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={noGate}
              onChange={(e) => setNoGate(e.target.checked)}
              className="rounded border-obsidian-600 bg-obsidian-950 text-jade-500"
            />
            Disable pixel-change gate (slower, reads every tick)
          </label>
        </div>

        {showAdvanced && (
          <div className="border-t border-obsidian-800 pt-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">
                  Parallel OCR Workers (1–8 Web Workers)
                </label>
                <input
                  type="number"
                  min="1"
                  max="8"
                  value={ocrWorkers}
                  onChange={(e) => setOcrWorkers(Math.max(1, Math.min(8, Number(e.target.value))))}
                  className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-3 py-1.5 font-mono text-xs text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">
                  Sample FPS (2.0 recommended for browser speed)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="6"
                  value={sampleFps}
                  onChange={(e) => setSampleFps(Number(e.target.value))}
                  className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-3 py-1.5 font-mono text-xs text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">
                  Subtitle Brightness Threshold (0–255, default 195)
                </label>
                <input
                  type="number"
                  min="80"
                  max="250"
                  value={textThresh}
                  onChange={(e) => setTextThresh(Number(e.target.value))}
                  className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-3 py-1.5 font-mono text-xs text-zinc-100"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs text-zinc-400 mb-1.5">
                Extra Ad / Watermark Regex Patterns
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="e.g. 澳门新葡京|微信.*"
                  value={newRegex}
                  onChange={(e) => setNewRegex(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addRegex())}
                  className="flex-1 rounded-lg border border-obsidian-700 bg-obsidian-950 px-3 py-1.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-500"
                />
                <button
                  type="button"
                  onClick={addRegex}
                  className="inline-flex items-center gap-1 rounded-lg border border-obsidian-700 bg-obsidian-850 px-3 py-1.5 text-xs text-zinc-200 hover:bg-obsidian-800"
                >
                  <Plus className="h-3.5 w-3.5" /> Add
                </button>
              </div>
              {removes.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {removes.map((r) => (
                    <span
                      key={r}
                      className="inline-flex items-center gap-1 rounded-md bg-obsidian-950 border border-obsidian-700 px-2 py-0.5 font-mono text-[11px] text-amberink-300"
                    >
                      {r}
                      <button
                        type="button"
                        onClick={() => setRemoves(removes.filter((x) => x !== r))}
                        className="text-zinc-500 hover:text-red-400"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <JobConsole job={activeJob} onStop={onStopJob} />
    </div>
  );
}

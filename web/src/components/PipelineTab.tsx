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
  X,
} from "lucide-react";
import { api, formatDuration } from "@/lib/api";
import type {
  JobInfo,
  ModelProfile,
  ProjectSummary,
  ReusableGlossary,
  SystemInfo,
} from "@/lib/types";
import { JobConsole } from "./JobConsole";

interface Props {
  project: ProjectSummary;
  profiles: ModelProfile[];
  glossaries: ReusableGlossary[];
  system: SystemInfo | null;
  activeJob: JobInfo | null;
  onJobStarted: (job: JobInfo) => void;
  onRefreshProject: () => void;
  onOpenSettings: () => void;
}

export function PipelineTab({
  project,
  profiles,
  glossaries,
  system,
  activeJob,
  onJobStarted,
  onRefreshProject,
  onOpenSettings,
}: Props) {
  const s = project.settings;
  const [model, setModel] = useState(s.model || system?.default_model || "gemini");
  const [engine, setEngine] = useState(s.engine || system?.default_engine || "vision");
  const [baseGlossary, setBaseGlossary] = useState(s.base_glossary || "");
  const [sampleFps, setSampleFps] = useState(s.sample_fps ?? 4.0);
  const [textThresh, setTextThresh] = useState(s.text_thresh ?? 200);
  const [minGap, setMinGap] = useState(s.min_gap ?? 20.0);
  const [redoOcr, setRedoOcr] = useState(false);
  const [noRescue, setNoRescue] = useState(s.no_rescue ?? false);
  const [noAutoContext, setNoAutoContext] = useState(s.no_auto_context ?? false);
  const [noMux, setNoMux] = useState(s.no_mux ?? false);
  const [removes, setRemoves] = useState<string[]>(s.remove || []);
  const [newRegex, setNewRegex] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedProfile = profiles.find((p) => p.name === model);
  const isRunning = activeJob?.status === "running" || activeJob?.status === "queued";

  const steps = [
    {
      key: "ocr",
      num: "1",
      title: "OCR Subtitles",
      desc: "Read burned-in Chinese lines",
      done: project.steps.ocr,
      meta: project.stats.cue_count ? `${project.stats.cue_count} cues` : undefined,
      time: project.timing?.steps?.ocr,
    },
    {
      key: "clean",
      num: "2",
      title: "Clean Ads",
      desc: "Strip banners & rebuild cues",
      done: project.steps.clean,
      meta: project.stats.suspect_cues ? `${project.stats.suspect_cues} suspect` : undefined,
      time: project.timing?.steps?.clean,
    },
    {
      key: "context",
      num: "3",
      title: "Series Brief",
      desc: "Characters & premise summary",
      done: project.steps.brief,
      time: project.timing?.steps?.brief,
    },
    {
      key: "glossary",
      num: "4",
      title: "Glossary",
      desc: "Lock cultivation terms & names",
      done: project.steps.glossary,
      meta: project.stats.glossary_count
        ? `${project.stats.glossary_count} terms${project.stats.glossary_new_count ? ` (${project.stats.glossary_new_count} new)` : ""}`
        : undefined,
      time: project.timing?.steps?.glossary,
    },
    {
      key: "translate",
      num: "5",
      title: "Translate",
      desc: "Batch translate (auto-resumes)",
      done: project.steps.translate,
      partial: !project.steps.translate && project.steps.translate_partial,
      meta: project.translations[0]
        ? `${project.translations[0].translated_count}/${project.stats.cue_count || "?"} (${project.translations[0].model})`
        : undefined,
      time: project.timing?.steps?.translate,
    },
    {
      key: "mux",
      num: "6",
      title: "Mux Video",
      desc: "Attach soft English .srt",
      done: project.steps.mux,
      meta: project.steps.mux ? "final.mkv ready" : undefined,
      time: project.timing?.steps?.mux,
    },
  ];

  async function handleRunAll() {
    setError(null);
    setBusy(true);
    try {
      const res = await api.runPipeline(project.id, {
        model,
        engine,
        crop_x: project.settings.crop_x,
        crop_y: project.settings.crop_y,
        min_conf: project.settings.min_conf,
        sample_fps: sampleFps,
        text_thresh: textThresh,
        min_gap: minGap,
        redo_ocr: redoOcr,
        no_rescue: noRescue,
        no_auto_context: noAutoContext,
        no_mux: noMux,
        base_glossary: baseGlossary || undefined,
        remove: removes,
      });
      onJobStarted(res.job);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRunStep(stepKey: string) {
    setError(null);
    setBusy(true);
    try {
      const body: Record<string, unknown> = {
        model,
        engine,
        crop_x: project.settings.crop_x,
        crop_y: project.settings.crop_y,
        min_conf: project.settings.min_conf,
        sample_fps: sampleFps,
        text_thresh: textThresh,
        base_glossary: baseGlossary || undefined,
        remove: removes,
      };
      if (stepKey === "context" && project.steps.brief) {
        body.force = true;
      }
      const res = await api.runStep(project.id, stepKey, body);
      onJobStarted(res.job);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function addRegex() {
    const trimmed = newRegex.trim();
    if (!trimmed || removes.includes(trimmed)) return;
    setRemoves([...removes, trimmed]);
    setNewRegex("");
  }

  return (
    <div className="space-y-5">
      {/* 6-step visual pipeline cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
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
                <span className="font-mono text-[11px] text-zinc-500">STEP {st.num}/6</span>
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
                  Total: {formatDuration(st.time)}
                </div>
              )}
            </div>

            <button
              onClick={() => handleRunStep(st.key)}
              disabled={busy || isRunning || (!project.steps.video && (st.key === "ocr" || st.key === "mux"))}
              className="mt-3 w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-obsidian-700 bg-obsidian-850 px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 hover:border-jade-500/50 hover:text-jade-300 disabled:opacity-40 transition"
            >
              {st.done ? <RefreshCw className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              {st.done ? "Re-run" : st.partial ? "Resume" : "Run step"}
            </button>
          </div>
        ))}
      </div>

      {/* Pipeline Runner Config Panel */}
      <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-amberink-400" />
              End-to-End Pipeline Runner
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Completed steps are skipped automatically and translation resumes from checkpoints.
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
              onClick={handleRunAll}
              disabled={busy || isRunning || (!project.steps.video && !project.settings.source)}
              className="inline-flex items-center gap-2 rounded-lg bg-jade-500 px-4 py-2 text-xs font-semibold text-obsidian-950 hover:bg-jade-400 disabled:opacity-40 transition"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              {project.steps.translate_partial || project.steps.ocr
                ? "Resume Full Pipeline"
                : "Run Full Pipeline"}
            </button>
          </div>
        </div>

        {/* Missing API key alert */}
        {selectedProfile && !selectedProfile.ready && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-amberink-500/35 bg-amberink-500/10 px-3.5 py-2.5 text-xs text-amberink-300">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>
                Profile <strong className="font-mono">{selectedProfile.name}</strong> needs{" "}
                <strong className="font-mono">{selectedProfile.missing_env_vars.join(", ")}</strong>{" "}
                before LLM steps can run.
              </span>
            </div>
            <button
              onClick={onOpenSettings}
              className="shrink-0 rounded-md bg-amberink-500/20 border border-amberink-400/40 px-2.5 py-1 text-[11px] font-semibold text-amberink-200 hover:bg-amberink-500/30"
            >
              Configure Key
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
              OCR Engine
            </label>
            <select
              value={engine}
              onChange={(e) => setEngine(e.target.value)}
              className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-3 py-2 text-sm text-zinc-100 focus:border-jade-500 focus:outline-none"
            >
              <option value="vision">
                Apple Vision (macOS Neural Engine)
                {system && !system.available_engines.includes("vision") ? " — unavailable" : ""}
              </option>
              <option value="rapid">
                RapidOCR (cross-platform / Linux)
                {system && !system.available_engines.includes("rapid") ? " — not installed" : ""}
              </option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Base Glossary (carry terms across seasons)
            </label>
            <select
              value={baseGlossary}
              onChange={(e) => setBaseGlossary(e.target.value)}
              className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-3 py-2 text-sm text-zinc-100 focus:border-jade-500 focus:outline-none"
            >
              <option value="">None (discover fresh)</option>
              {glossaries
                .filter((g) => g.project_id !== project.id)
                .map((g) => (
                  <option key={g.path} value={g.path}>
                    {g.label}
                  </option>
                ))}
            </select>
          </div>
        </div>

        {/* Saved crop indicator & quick toggles */}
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
              checked={noMux}
              onChange={(e) => setNoMux(e.target.checked)}
              className="rounded border-obsidian-600 bg-obsidian-950 text-jade-500"
            />
            SRT only (skip mux)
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
              checked={noRescue}
              onChange={(e) => setNoRescue(e.target.checked)}
              className="rounded border-obsidian-600 bg-obsidian-950 text-jade-500"
            />
            Skip empty-gap rescue
          </label>
        </div>

        {showAdvanced && (
          <div className="border-t border-obsidian-800 pt-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Sample FPS (--sample-fps)</label>
                <input
                  type="number"
                  step="0.5"
                  min="1"
                  max="12"
                  value={sampleFps}
                  onChange={(e) => setSampleFps(Number(e.target.value))}
                  className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-3 py-1.5 font-mono text-xs text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Text Threshold (--text-thresh)</label>
                <input
                  type="number"
                  min="50"
                  max="255"
                  value={textThresh}
                  onChange={(e) => setTextThresh(Number(e.target.value))}
                  className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-3 py-1.5 font-mono text-xs text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Min Rescue Gap (sec)</label>
                <input
                  type="number"
                  min="5"
                  max="300"
                  value={minGap}
                  onChange={(e) => setMinGap(Number(e.target.value))}
                  className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-3 py-1.5 font-mono text-xs text-zinc-100"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs text-zinc-400 mb-1.5">
                Extra Ad / Watermark Regex Patterns (--remove)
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

        {error && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {error}
          </div>
        )}
      </div>

      {/* Live Job Console */}
      {activeJob && (
        <JobConsole
          job={activeJob}
          onJobFinished={() => {
            onRefreshProject();
          }}
        />
      )}
    </div>
  );
}

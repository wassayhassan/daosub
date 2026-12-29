"use client";

import React, { useEffect, useState } from "react";
import { BookOpen, Check, Download, Save, Sparkles } from "lucide-react";
import { saveStoredProject, triggerDownload } from "@/engine/store";
import type { ModelProfile, StoredProject } from "@/lib/types";

interface Props {
  project: StoredProject;
  profiles: ModelProfile[];
  isRunning: boolean;
  onGenerateBrief: (model: string) => void;
  onProjectSaved: (p: StoredProject) => void;
}

export function ContextTab({
  project,
  profiles,
  isRunning,
  onGenerateBrief,
  onProjectSaved,
}: Props) {
  const [seriesContext, setSeriesContext] = useState(project.seriesContext);
  const [facts, setFacts] = useState(project.facts);
  const [contextMeta, setContextMeta] = useState(project.contextMeta);
  const [dirty, setDirty] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [genModel, setGenModel] = useState(project.settings.model || "gemini");

  useEffect(() => {
    setSeriesContext(project.seriesContext);
    setFacts(project.facts);
    setContextMeta(project.contextMeta);
    setDirty(false);
  }, [project.id, project.seriesContext]);

  async function handleSave() {
    const updated: StoredProject = {
      ...project,
      seriesContext,
      facts,
      contextMeta,
    };
    await saveStoredProject(updated);
    onProjectSaved(updated);
    setDirty(false);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2000);
  }

  async function handleGenerate() {
    if (dirty) await handleSave();
    onGenerateBrief(genModel);
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <BookOpen className="h-4 w-4 text-jade-400" />
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">Series Brief & Established Facts</h3>
            <p className="text-xs text-zinc-400">
              Passed to the translator so character relationships, sects, and tone stay consistent.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={genModel}
            onChange={(e) => setGenModel(e.target.value)}
            className="rounded-lg border border-obsidian-700 bg-obsidian-950 px-2.5 py-1.5 text-xs text-zinc-100"
          >
            {profiles.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleGenerate}
            disabled={isRunning || project.cues.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amberink-500/40 bg-amberink-500/15 px-3 py-1.5 text-xs font-semibold text-amberink-300 hover:bg-amberink-500/25 disabled:opacity-40"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {seriesContext.trim() ? "Regenerate Brief" : "Generate Brief"}
          </button>
          {seriesContext.trim() && (
            <button
              type="button"
              onClick={() => triggerDownload("series_context.txt", seriesContext + "\n")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-obsidian-700 bg-obsidian-850 px-3 py-1.5 text-xs text-zinc-200 hover:border-jade-500/50"
            >
              <Download className="h-3.5 w-3.5" />
              .txt
            </button>
          )}
          <button
            type="button"
            onClick={handleSave}
            disabled={!dirty}
            className="inline-flex items-center gap-1.5 rounded-lg bg-jade-500 px-3.5 py-1.5 text-xs font-semibold text-obsidian-950 hover:bg-jade-400 disabled:opacity-40"
          >
            {savedToast ? <Check className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
            {savedToast ? "Saved" : dirty ? "Save All" : "Saved"}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 rounded-xl border border-obsidian-700 bg-obsidian-900 p-4 flex flex-col">
          <div className="flex items-center justify-between mb-2">
            <label className="text-xs font-semibold text-zinc-200">
              Series Brief (<span className="font-mono text-zinc-400">series_context.txt</span>)
            </label>
            <span className="font-mono text-[11px] text-zinc-500">
              {seriesContext.length.toLocaleString()} chars
            </span>
          </div>
          <textarea
            value={seriesContext}
            onChange={(e) => {
              setSeriesContext(e.target.value);
              setDirty(true);
            }}
            rows={18}
            placeholder="Premise, protagonist, key characters, sects, and relationships. Auto-generated from the transcript or write/edit your own here..."
            className="w-full flex-1 rounded-lg border border-obsidian-700 bg-obsidian-950 p-3 text-sm leading-relaxed text-zinc-100 placeholder:text-zinc-600 focus:border-jade-500 focus:outline-none"
          />
        </div>

        <div className="space-y-4">
          <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-4">
            <label className="block text-xs font-semibold text-zinc-200 mb-1">
              Known-True Facts (<span className="font-mono text-zinc-400">facts.txt</span>)
            </label>
            <p className="text-[11px] text-zinc-500 mb-2">
              Overrides dialogue guesses when generating the brief (e.g. protagonist identity, hidden relationships).
            </p>
            <textarea
              value={facts}
              onChange={(e) => {
                setFacts(e.target.value);
                setDirty(true);
              }}
              rows={8}
              placeholder="e.g. Han Li is the protagonist..."
              className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 p-3 text-xs leading-relaxed text-zinc-100 placeholder:text-zinc-600 focus:border-jade-500 focus:outline-none"
            />
          </div>

          <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-4">
            <label className="block text-xs font-semibold text-zinc-200 mb-1">
              Video Metadata (<span className="font-mono text-zinc-400">context.txt</span>)
            </label>
            <textarea
              value={contextMeta}
              onChange={(e) => {
                setContextMeta(e.target.value);
                setDirty(true);
              }}
              rows={6}
              className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 p-3 font-mono text-[11px] leading-relaxed text-zinc-300 focus:border-jade-500 focus:outline-none"
            />
          </div>
        </div>
      </div>
    </div>
  );
}

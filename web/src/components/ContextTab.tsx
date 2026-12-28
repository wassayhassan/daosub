"use client";

import React, { useEffect, useState } from "react";
import { BookOpen, Check, Loader2, Save, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import type { JobInfo, ModelProfile, ProjectSummary } from "@/lib/types";

interface Props {
  project: ProjectSummary;
  profiles: ModelProfile[];
  onJobStarted: (job: JobInfo) => void;
  onRefreshProject: () => void;
}

export function ContextTab({ project, profiles, onJobStarted, onRefreshProject }: Props) {
  const [seriesContext, setSeriesContext] = useState("");
  const [facts, setFacts] = useState("");
  const [videoMeta, setVideoMeta] = useState("");
  const [loading, setLoading] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [genModel, setGenModel] = useState(project.settings.model || "gemini");
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    api
      .getContext(project.id)
      .then((res) => {
        setSeriesContext(res.series_context || "");
        setFacts(res.facts || "");
        setVideoMeta(res.context || "");
        setDirty(false);
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoading(false));
  }, [project.id]);

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      await api.saveContext(project.id, {
        series_context: seriesContext,
        facts,
        context: videoMeta,
      });
      setDirty(false);
      setSavedToast(true);
      onRefreshProject();
      setTimeout(() => setSavedToast(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleGenerate() {
    setGenerating(true);
    setError(null);
    try {
      if (dirty) {
        await api.saveContext(project.id, { facts, context: videoMeta });
      }
      const res = await api.runStep(project.id, "context", {
        model: genModel,
        force: true,
        use_facts: true,
      });
      onJobStarted(res.job);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  }

  if (loading) {
    return <div className="p-8 text-center text-xs text-zinc-500">Loading series context...</div>;
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <BookOpen className="h-4 w-4 text-jade-400" />
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">Series Brief & Established Facts</h3>
            <p className="text-xs text-zinc-400">
              Passed to the translator so character relationships, sects, and plot context stay accurate.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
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
            disabled={generating || !project.steps.cues}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amberink-500/40 bg-amberink-500/15 px-3 py-1.5 text-xs font-semibold text-amberink-300 hover:bg-amberink-500/25 disabled:opacity-40"
          >
            {generating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            {seriesContext.trim() ? "Regenerate Brief" : "Generate Brief"}
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || !dirty}
            className="inline-flex items-center gap-1.5 rounded-lg bg-jade-500 px-3.5 py-1.5 text-xs font-semibold text-obsidian-950 hover:bg-jade-400 disabled:opacity-40"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : savedToast ? (
              <Check className="h-3.5 w-3.5" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            {savedToast ? "Saved" : dirty ? "Save All" : "Saved"}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}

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
              Overrides dialogue guesses when generating the series brief (e.g. who the protagonist is, hidden identities).
            </p>
            <textarea
              value={facts}
              onChange={(e) => {
                setFacts(e.target.value);
                setDirty(true);
              }}
              rows={8}
              placeholder="e.g. Han Li is the protagonist. Nangong Wan is his Dao companion..."
              className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 p-3 text-xs leading-relaxed text-zinc-100 placeholder:text-zinc-600 focus:border-jade-500 focus:outline-none"
            />
          </div>

          <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-4">
            <label className="block text-xs font-semibold text-zinc-200 mb-1">
              Video Metadata (<span className="font-mono text-zinc-400">context.txt</span>)
            </label>
            <textarea
              value={videoMeta}
              onChange={(e) => {
                setVideoMeta(e.target.value);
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

"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Download,
  Film,
  Loader2,
  Play,
  Save,
  Search,
} from "lucide-react";
import { api } from "@/lib/api";
import type { JobInfo, ProjectSummary, SubtitleCue, SubtitlesResponse } from "@/lib/types";

interface Props {
  project: ProjectSummary;
  onJobStarted: (job: JobInfo) => void;
  onRefreshProject: () => void;
}

type FilterMode = "all" | "flagged" | "untranslated" | "long";

export function SubtitlesTab({ project, onJobStarted, onRefreshProject }: Props) {
  const [data, setData] = useState<SubtitlesResponse | null>(null);
  const [selectedModel, setSelectedModel] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<FilterMode>("all");
  const [search, setSearch] = useState("");
  const [edits, setEdits] = useState<Record<number, { zh?: string; en?: string }>>({});
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [muxing, setMuxing] = useState(false);
  const [muxFormat, setMuxFormat] = useState<"mkv" | "mp4">("mkv");
  const [error, setError] = useState<string | null>(null);

  // Synced HTML5 video player state
  const videoRef = useRef<HTMLVideoElement>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [showPlayer, setShowPlayer] = useState(true);

  async function load(model?: string) {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getSubtitles(project.id, model || undefined);
      setData(res);
      setSelectedModel(res.model || "");
      setEdits({});
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [project.id]);

  const cues: SubtitleCue[] = useMemo(() => {
    if (!data) return [];
    return data.cues.map((c) => {
      const ed = edits[c.id];
      return ed ? { ...c, zh: ed.zh ?? c.zh, en: ed.en ?? c.en } : c;
    });
  }, [data, edits]);

  const activeCue = useMemo(() => {
    return cues.find((c) => currentTime >= c.start && currentTime <= c.end) || null;
  }, [cues, currentTime]);

  const filtered = useMemo(() => {
    return cues.filter((c) => {
      if (filter === "flagged" && !c.flagged) return false;
      if (filter === "untranslated" && !c.untranslated) return false;
      if (filter === "long" && !c.long) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          c.zh.toLowerCase().includes(q) ||
          c.en.toLowerCase().includes(q) ||
          String(c.id) === q
        );
      }
      return true;
    });
  }, [cues, filter, search]);

  const dirtyCount = Object.keys(edits).length;

  function setCueEdit(id: number, field: "zh" | "en", value: string) {
    setEdits((prev) => ({
      ...prev,
      [id]: { ...prev[id], [field]: value },
    }));
  }

  function seekTo(sec: number) {
    if (!videoRef.current) return;
    videoRef.current.currentTime = Math.max(0, sec);
    videoRef.current.play().catch(() => {});
  }

  async function handleSave() {
    if (dirtyCount === 0) return;
    setSaving(true);
    setError(null);
    try {
      await api.saveSubtitles(project.id, {
        model: selectedModel || undefined,
        edits: Object.entries(edits).map(([id, patch]) => ({
          id: Number(id),
          ...patch,
        })),
      });
      setSavedToast(true);
      await load(selectedModel || undefined);
      onRefreshProject();
      setTimeout(() => setSavedToast(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleMux() {
    setMuxing(true);
    setError(null);
    try {
      const res = await api.runStep(project.id, "mux", {
        model: selectedModel || project.settings.model,
        out_format: muxFormat,
      });
      onJobStarted(res.job);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setMuxing(false);
    }
  }

  if (loading) {
    return <div className="p-8 text-center text-xs text-zinc-500">Loading subtitles...</div>;
  }

  if (!data || data.cues.length === 0) {
    return (
      <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-10 text-center">
        <p className="text-sm text-zinc-300 font-medium">No subtitle cues extracted yet</p>
        <p className="text-xs text-zinc-500 mt-1">
          Run the OCR step from the Pipeline tab to generate Chinese cues and English translations.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Top Action & Export Bar */}
      <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {data.available_models.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-zinc-400">Translation track:</span>
              <select
                value={selectedModel}
                onChange={(e) => load(e.target.value)}
                className="rounded-lg border border-obsidian-700 bg-obsidian-950 px-2.5 py-1.5 text-xs text-zinc-100"
              >
                {data.available_models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex items-center gap-1.5 text-xs font-mono">
            <span className="rounded bg-obsidian-950 border border-obsidian-700 px-2 py-1 text-jade-300">
              {data.summary.translated}/{data.summary.total} translated
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedModel && project.artifacts.includes(`en.${selectedModel}.srt`) && (
            <a
              href={api.downloadUrl(project.id, `en.${selectedModel}.srt`)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-jade-500/40 bg-jade-500/10 px-3 py-1.5 text-xs font-medium text-jade-300 hover:bg-jade-500/20"
            >
              <Download className="h-3.5 w-3.5" />
              en.{selectedModel}.srt
            </a>
          )}
          {project.artifacts.includes("cues.zh.srt") && (
            <a
              href={api.downloadUrl(project.id, "cues.zh.srt")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-obsidian-700 bg-obsidian-850 px-3 py-1.5 text-xs text-zinc-300 hover:border-obsidian-600"
            >
              <Download className="h-3.5 w-3.5" />
              cues.zh.srt
            </a>
          )}
          {project.artifacts.includes("final.mkv") && (
            <a
              href={api.downloadUrl(project.id, "final.mkv")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amberink-500/40 bg-amberink-500/15 px-3 py-1.5 text-xs font-medium text-amberink-300 hover:bg-amberink-500/25"
            >
              <Download className="h-3.5 w-3.5" />
              final.mkv
            </a>
          )}

          {project.steps.video && selectedModel && (
            <div className="flex items-center rounded-lg border border-obsidian-700 bg-obsidian-950 overflow-hidden">
              <select
                value={muxFormat}
                onChange={(e) => setMuxFormat(e.target.value as "mkv" | "mp4")}
                className="bg-transparent px-2 py-1.5 text-xs text-zinc-300 focus:outline-none"
              >
                <option value="mkv">.mkv</option>
                <option value="mp4">.mp4</option>
              </select>
              <button
                type="button"
                onClick={handleMux}
                disabled={muxing}
                className="inline-flex items-center gap-1.5 border-l border-obsidian-700 bg-obsidian-850 px-2.5 py-1.5 text-xs font-medium text-zinc-100 hover:bg-obsidian-800 disabled:opacity-40"
              >
                {muxing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Film className="h-3.5 w-3.5 text-amberink-400" />
                )}
                Mux Video
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={handleSave}
            disabled={saving || dirtyCount === 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-jade-500 px-3.5 py-1.5 text-xs font-semibold text-obsidian-950 hover:bg-jade-400 disabled:opacity-40"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : savedToast ? (
              <Check className="h-3.5 w-3.5" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            {savedToast
              ? "Saved & Updated SRT"
              : dirtyCount > 0
                ? `Save ${dirtyCount} Edit${dirtyCount > 1 ? "s" : ""}`
                : "No Changes"}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}

      {/* Synced Video Preview with Live Subtitle Overlay */}
      {project.steps.video && (
        <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 overflow-hidden">
          <div className="flex items-center justify-between border-b border-obsidian-800 px-4 py-2">
            <span className="text-xs font-medium text-zinc-300">
              Video Preview with Live English Overlay (click any cue timestamp to jump)
            </span>
            <button
              type="button"
              onClick={() => setShowPlayer(!showPlayer)}
              className="text-[11px] text-zinc-400 hover:text-zinc-200"
            >
              {showPlayer ? "Collapse Player" : "Show Player"}
            </button>
          </div>
          {showPlayer && (
            <div className="relative bg-black flex justify-center">
              <video
                ref={videoRef}
                src={api.videoUrl(project.id)}
                controls
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                className="max-h-[340px] w-full object-contain"
              />
              {activeCue && (
                <div className="pointer-events-none absolute bottom-12 inset-x-4 flex flex-col items-center gap-1 text-center">
                  {activeCue.en && (
                    <div className="rounded-md bg-black/80 px-3 py-1.5 text-sm sm:text-base font-medium text-white shadow-lg max-w-2xl">
                      {activeCue.en}
                    </div>
                  )}
                  <div className="rounded bg-black/65 px-2 py-0.5 text-xs text-zinc-300">
                    {activeCue.zh}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: "all", label: `All (${data.summary.total})` },
            { id: "flagged", label: `Flagged [?] (${data.summary.flagged})` },
            { id: "untranslated", label: `Untranslated (${data.summary.untranslated})` },
            { id: "long", label: `Long >8s (${data.summary.long})` },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id as FilterMode)}
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                filter === f.id
                  ? "border-jade-500/50 bg-jade-500/15 text-jade-300"
                  : "border-obsidian-700 bg-obsidian-900 text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="relative">
          <Search className="h-3.5 w-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search cue ID, Chinese, or English..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-64 rounded-lg border border-obsidian-700 bg-obsidian-900 pl-8 pr-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500"
          />
        </div>
      </div>

      {/* Side-by-side Cues Table */}
      <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 overflow-hidden">
        <div className="max-h-[580px] overflow-y-auto">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-obsidian-850 border-b border-obsidian-700 text-[11px] uppercase tracking-wider text-zinc-400">
              <tr>
                <th className="px-3 py-2.5 w-14">#</th>
                <th className="px-3 py-2.5 w-36">Timestamp</th>
                <th className="px-3 py-2.5 w-[38%]">Chinese (OCR)</th>
                <th className="px-3 py-2.5">English ({selectedModel || "not translated"})</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-obsidian-800 text-xs">
              {filtered.slice(0, 500).map((c) => {
                const isActive = activeCue?.id === c.id;
                const isEdited = Boolean(edits[c.id]);
                return (
                  <tr
                    key={c.id}
                    className={`transition ${
                      isActive
                        ? "bg-jade-500/15"
                        : isEdited
                          ? "bg-amberink-500/[0.06]"
                          : "hover:bg-obsidian-850/60"
                    }`}
                  >
                    <td className="px-3 py-2 font-mono text-zinc-500 align-top">{c.id}</td>
                    <td className="px-3 py-2 align-top">
                      <button
                        type="button"
                        onClick={() => seekTo(c.start)}
                        className="inline-flex items-center gap-1 font-mono text-[11px] text-jade-300 hover:underline"
                        title="Seek video to this cue"
                      >
                        <Play className="h-2.5 w-2.5 fill-current" />
                        {c.start_ts.slice(0, 8)}
                      </button>
                      <div className="font-mono text-[10px] text-zinc-500">
                        {c.duration.toFixed(1)}s
                        {c.long && (
                          <span className="ml-1 text-amber-400" title="On screen >8 seconds">
                            long
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-1.5 align-top">
                      <textarea
                        rows={1}
                        value={c.zh}
                        onChange={(e) => setCueEdit(c.id, "zh", e.target.value)}
                        className="w-full resize-none rounded bg-transparent px-1.5 py-1 text-sm text-zinc-200 focus:bg-obsidian-950 focus:outline-none focus:ring-1 focus:ring-jade-500"
                      />
                    </td>
                    <td className="px-3 py-1.5 align-top">
                      <div className="flex items-start gap-1.5">
                        {(c.flagged || c.untranslated) && (
                          <AlertTriangle
                            className={`h-3.5 w-3.5 mt-1.5 shrink-0 ${
                              c.untranslated ? "text-red-400" : "text-amber-400"
                            }`}
                          />
                        )}
                        <textarea
                          rows={1}
                          value={c.en}
                          placeholder="(not translated yet)"
                          onChange={(e) => setCueEdit(c.id, "en", e.target.value)}
                          className="w-full resize-none rounded bg-transparent px-1.5 py-1 text-xs leading-relaxed text-zinc-100 placeholder:text-zinc-600 focus:bg-obsidian-950 focus:outline-none focus:ring-1 focus:ring-jade-500"
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {filtered.length > 500 && (
            <div className="border-t border-obsidian-800 px-4 py-2 text-center text-[11px] text-zinc-500">
              Showing first 500 of {filtered.length} matching cues — use search or filters to narrow down.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

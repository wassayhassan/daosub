"use client";

import React, { useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, Download, Play, Save, Search } from "lucide-react";
import { formatSrt, ts } from "@/engine/cues";
import { getAttachedVideo, saveStoredProject, triggerDownload } from "@/engine/store";
import type { StoredProject } from "@/lib/types";

interface Props {
  project: StoredProject;
  onProjectSaved: (p: StoredProject) => void;
}

type FilterMode = "all" | "flagged" | "untranslated" | "long";

export function SubtitlesTab({ project, onProjectSaved }: Props) {
  const availableModels = Object.keys(project.translations);
  const [selectedModel, setSelectedModel] = useState<string>(availableModels[0] || "");
  const activeModel =
    selectedModel && project.translations[selectedModel]
      ? selectedModel
      : availableModels[0] || "";
  const trans = activeModel ? project.translations[activeModel] : null;
  const attached = getAttachedVideo(project.id);

  const [filter, setFilter] = useState<FilterMode>("all");
  const [search, setSearch] = useState("");
  const [edits, setEdits] = useState<Record<number, { zh?: string; en?: string }>>({});
  const [savedToast, setSavedToast] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [showPlayer, setShowPlayer] = useState(true);

  const flaggedSet = useMemo(() => new Set(trans?.flagged || []), [trans]);

  const rows = useMemo(() => {
    return project.cues.map((c) => {
      const ed = edits[c.id];
      const zh = ed?.zh ?? c.zh;
      const en = ed?.en ?? (trans?.texts[c.id] || "");
      const dur = Math.round((c.end - c.start) * 1000) / 1000;
      const untranslated = en.startsWith("[untranslated]");
      const flagged = flaggedSet.has(c.id) || en.startsWith("[?]");
      const isLong = dur > 8.0;
      return { ...c, zh, en, duration: dur, untranslated, flagged, long: isLong };
    });
  }, [project.cues, trans, edits, flaggedSet]);

  const summary = useMemo(() => {
    let translated = 0;
    let flagged = 0;
    let untranslated = 0;
    let long = 0;
    for (const r of rows) {
      if (r.en && !r.untranslated) translated++;
      if (r.flagged) flagged++;
      if (r.untranslated) untranslated++;
      if (r.long) long++;
    }
    return { total: rows.length, translated, flagged, untranslated, long };
  }, [rows]);

  const activeCue = useMemo(
    () => rows.find((r) => currentTime >= r.start && currentTime <= r.end) || null,
    [rows, currentTime]
  );

  const filtered = useMemo(() => {
    return rows.filter((r) => {
      if (filter === "flagged" && !r.flagged) return false;
      if (filter === "untranslated" && !r.untranslated) return false;
      if (filter === "long" && !r.long) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          r.zh.toLowerCase().includes(q) ||
          r.en.toLowerCase().includes(q) ||
          String(r.id) === q
        );
      }
      return true;
    });
  }, [rows, filter, search]);

  const dirtyCount = Object.keys(edits).length;

  async function handleSave() {
    if (dirtyCount === 0) return;
    const updatedCues = project.cues.map((c) => {
      const ed = edits[c.id];
      return ed?.zh !== undefined ? { ...c, zh: ed.zh } : c;
    });
    const updatedTranslations = { ...project.translations };
    if (activeModel && updatedTranslations[activeModel]) {
      const nextTexts = { ...updatedTranslations[activeModel].texts };
      for (const [idStr, patch] of Object.entries(edits)) {
        if (patch.en !== undefined) nextTexts[Number(idStr)] = patch.en;
      }
      updatedTranslations[activeModel] = {
        ...updatedTranslations[activeModel],
        texts: nextTexts,
        updated_at: Date.now(),
      };
    }
    const updated: StoredProject = {
      ...project,
      cues: updatedCues,
      translations: updatedTranslations,
    };
    await saveStoredProject(updated);
    onProjectSaved(updated);
    setEdits({});
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2000);
  }

  function downloadEnglishSrt() {
    if (!activeModel || !trans) return;
    const texts: Record<number, string> = {};
    for (const r of rows) texts[r.id] = r.en;
    triggerDownload(`en.${activeModel}.srt`, formatSrt(project.cues, texts, 42));
  }

  function downloadChineseSrt() {
    triggerDownload("cues.zh.srt", formatSrt(project.cues, "zh", 0));
  }

  if (project.cues.length === 0) {
    return (
      <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-10 text-center">
        <p className="text-sm text-zinc-300 font-medium">No subtitle cues extracted yet</p>
        <p className="text-xs text-zinc-500 mt-1">
          Run Browser OCR from the Pipeline tab (or import a Chinese .srt) to view and edit cues.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {availableModels.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-zinc-400">Translation track:</span>
              <select
                value={activeModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                className="rounded-lg border border-obsidian-700 bg-obsidian-950 px-2.5 py-1.5 text-xs text-zinc-100"
              >
                {availableModels.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          )}
          <span className="rounded bg-obsidian-950 border border-obsidian-700 px-2 py-1 font-mono text-xs text-jade-300">
            {summary.translated}/{summary.total} translated
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeModel && trans && (
            <button
              type="button"
              onClick={downloadEnglishSrt}
              className="inline-flex items-center gap-1.5 rounded-lg border border-jade-500/40 bg-jade-500/10 px-3 py-1.5 text-xs font-medium text-jade-300 hover:bg-jade-500/20"
            >
              <Download className="h-3.5 w-3.5" />
              en.{activeModel}.srt
            </button>
          )}
          <button
            type="button"
            onClick={downloadChineseSrt}
            className="inline-flex items-center gap-1.5 rounded-lg border border-obsidian-700 bg-obsidian-850 px-3 py-1.5 text-xs text-zinc-300 hover:border-obsidian-600"
          >
            <Download className="h-3.5 w-3.5" />
            cues.zh.srt
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={dirtyCount === 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-jade-500 px-3.5 py-1.5 text-xs font-semibold text-obsidian-950 hover:bg-jade-400 disabled:opacity-40"
          >
            {savedToast ? <Check className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
            {savedToast
              ? "Saved"
              : dirtyCount > 0
                ? `Save ${dirtyCount} Edit${dirtyCount > 1 ? "s" : ""}`
                : "No Changes"}
          </button>
        </div>
      </div>

      {attached && (
        <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 overflow-hidden">
          <div className="flex items-center justify-between border-b border-obsidian-800 px-4 py-2">
            <span className="text-xs font-medium text-zinc-300">
              Local Video Preview with Live English Overlay (click any timestamp to jump)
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
                src={attached.url}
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

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: "all", label: `All (${summary.total})` },
            { id: "flagged", label: `Flagged [?] (${summary.flagged})` },
            { id: "untranslated", label: `Untranslated (${summary.untranslated})` },
            { id: "long", label: `Long >8s (${summary.long})` },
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

      <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 overflow-hidden">
        <div className="max-h-[580px] overflow-y-auto">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-obsidian-850 border-b border-obsidian-700 text-[11px] uppercase tracking-wider text-zinc-400">
              <tr>
                <th className="px-3 py-2.5 w-14">#</th>
                <th className="px-3 py-2.5 w-36">Timestamp</th>
                <th className="px-3 py-2.5 w-[38%]">Chinese (OCR)</th>
                <th className="px-3 py-2.5">English ({activeModel || "not translated"})</th>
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
                        onClick={() => {
                          if (!videoRef.current) return;
                          videoRef.current.currentTime = Math.max(0, c.start);
                          videoRef.current.play().catch(() => {});
                        }}
                        className="inline-flex items-center gap-1 font-mono text-[11px] text-jade-300 hover:underline"
                      >
                        <Play className="h-2.5 w-2.5 fill-current" />
                        {ts(c.start).slice(0, 8)}
                      </button>
                      <div className="font-mono text-[10px] text-zinc-500">
                        {c.duration.toFixed(1)}s
                        {c.long && <span className="ml-1 text-amber-400">long</span>}
                      </div>
                    </td>
                    <td className="px-3 py-1.5 align-top">
                      <textarea
                        rows={1}
                        value={c.zh}
                        onChange={(e) =>
                          setEdits((prev) => ({
                            ...prev,
                            [c.id]: { ...prev[c.id], zh: e.target.value },
                          }))
                        }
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
                          onChange={(e) =>
                            setEdits((prev) => ({
                              ...prev,
                              [c.id]: { ...prev[c.id], en: e.target.value },
                            }))
                          }
                          className="w-full resize-none rounded bg-transparent px-1.5 py-1 text-xs leading-relaxed text-zinc-100 placeholder:text-zinc-600 focus:bg-obsidian-950 focus:outline-none focus:ring-1 focus:ring-jade-500"
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

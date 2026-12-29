"use client";

import React, { useState } from "react";
import { FileText, Film, Loader2, Upload, X } from "lucide-react";
import { parseSrtToCues } from "@/engine/cues";
import { probeVideoElement } from "@/engine/ocr";
import {
  attachVideoFile,
  defaultProjectSettings,
  makeProjectId,
  saveStoredProject,
} from "@/engine/store";
import type { Cue, StoredProject } from "@/lib/types";

interface Props {
  open: boolean;
  onClose: () => void;
  onCreated: (project: StoredProject) => void;
}

export function NewProjectModal({ open, onClose, onCreated }: Props) {
  const [mode, setMode] = useState<"video" | "srt">("video");
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [srtFile, setSrtFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === "video") {
        if (!videoFile) throw new Error("Choose a video file from your computer");
        const id = makeProjectId(title || videoFile.name);
        const url = attachVideoFile(id, videoFile);
        const meta = await probeVideoElement(videoFile, url);
        const displayTitle = title.trim() || videoFile.name.replace(/\.[^/.]+$/, "");
        const project: StoredProject = {
          id,
          title: displayTitle,
          created_at: Date.now(),
          updated_at: Date.now(),
          settings: defaultProjectSettings(displayTitle),
          videoMeta: meta,
          samplesData: null,
          cuesRaw: null,
          cues: [],
          seriesContext: "",
          facts: "",
          contextMeta: `Video file name: ${displayTitle}\n`,
          glossary: [],
          translations: {},
          bakeoff: null,
          timing: { steps: {}, runs: 0, total_seconds: 0 },
        };
        await saveStoredProject(project);
        onCreated(project);
      } else {
        if (!srtFile) throw new Error("Choose a Chinese .srt or cues.json file");
        const text = await srtFile.text();
        let cues: Cue[] = [];
        if (srtFile.name.toLowerCase().endsWith(".json")) {
          const parsed = JSON.parse(text);
          if (!Array.isArray(parsed)) throw new Error("Expected JSON array of cues");
          cues = parsed
            .filter((c) => c && typeof c.zh === "string")
            .map((c, idx) => ({
              id: Number(c.id) || idx + 1,
              start: Number(c.start) || 0,
              end: Number(c.end) || 0,
              zh: String(c.zh),
            }));
        } else {
          cues = parseSrtToCues(text);
        }
        if (cues.length === 0) throw new Error("No subtitle cues found in file");

        const displayTitle = title.trim() || srtFile.name.replace(/\.[^/.]+$/, "");
        const id = makeProjectId(displayTitle);
        const project: StoredProject = {
          id,
          title: displayTitle,
          created_at: Date.now(),
          updated_at: Date.now(),
          settings: defaultProjectSettings(displayTitle),
          videoMeta: null,
          samplesData: null,
          cuesRaw: null,
          cues,
          seriesContext: "",
          facts: "",
          contextMeta: `Imported subtitle file: ${srtFile.name}\n`,
          glossary: [],
          translations: {},
          bakeoff: null,
          timing: { steps: {}, runs: 0, total_seconds: 0 },
        };
        await saveStoredProject(project);
        onCreated(project);
      }
      setVideoFile(null);
      setSrtFile(null);
      setTitle("");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg rounded-xl border border-obsidian-700 bg-obsidian-900 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-obsidian-700 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-zinc-100">New Subtitle Project</h2>
            <p className="text-xs text-zinc-400">
              Runs 100% in your browser — your video never leaves your computer
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-obsidian-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2 border-b border-obsidian-800 bg-obsidian-950/60 p-3">
          <button
            type="button"
            onClick={() => setMode("video")}
            className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition ${
              mode === "video"
                ? "bg-jade-500/15 text-jade-300 border border-jade-500/40"
                : "text-zinc-400 hover:bg-obsidian-800 hover:text-zinc-200 border border-transparent"
            }`}
          >
            <Film className="h-3.5 w-3.5" />
            Local Video File
          </button>
          <button
            type="button"
            onClick={() => setMode("srt")}
            className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition ${
              mode === "srt"
                ? "bg-jade-500/15 text-jade-300 border border-jade-500/40"
                : "text-zinc-400 hover:bg-obsidian-800 hover:text-zinc-200 border border-transparent"
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            Import Chinese SRT / JSON
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {mode === "video" ? (
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Video File (.mp4 / .webm / .mov — processed locally in browser)
              </label>
              <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-obsidian-700 bg-obsidian-950/60 px-4 py-8 text-center cursor-pointer hover:border-jade-500/60 transition">
                <Upload className="h-6 w-6 text-zinc-400 mb-2" />
                <span className="text-sm text-zinc-200">
                  {videoFile ? videoFile.name : "Click to select a video file"}
                </span>
                {videoFile ? (
                  <span className="text-xs text-zinc-500 mt-1">
                    {(videoFile.size / (1024 * 1024)).toFixed(1)} MB · instant local access (no upload)
                  </span>
                ) : (
                  <span className="text-[11px] text-zinc-500 mt-1">
                    H.264 MP4 and WebM give the best browser playback & OCR compatibility
                  </span>
                )}
                <input
                  type="file"
                  accept="video/*,.mp4,.webm,.mov,.m4v"
                  className="hidden"
                  onChange={(e) => setVideoFile(e.target.files?.[0] || null)}
                />
              </label>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Chinese Subtitle File (.srt or daosub cues.json)
              </label>
              <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-obsidian-700 bg-obsidian-950/60 px-4 py-8 text-center cursor-pointer hover:border-jade-500/60 transition">
                <FileText className="h-6 w-6 text-zinc-400 mb-2" />
                <span className="text-sm text-zinc-200">
                  {srtFile ? srtFile.name : "Click to select .srt or cues.json"}
                </span>
                <span className="text-[11px] text-zinc-500 mt-1">
                  Skip OCR and jump straight to Series Brief, Glossary, and Translation
                </span>
                <input
                  type="file"
                  accept=".srt,.json,text/plain,application/json"
                  className="hidden"
                  onChange={(e) => setSrtFile(e.target.files?.[0] || null)}
                />
              </label>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1">
              Project Title (optional)
            </label>
            <input
              type="text"
              placeholder="e.g. Renegade Immortal Ep 42"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-jade-500 focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-obsidian-700 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-obsidian-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-lg bg-jade-500 px-4 py-2 text-xs font-semibold text-obsidian-950 hover:bg-jade-400 disabled:opacity-50 transition"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {mode === "video" ? "Open Video" : "Import Subtitles"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

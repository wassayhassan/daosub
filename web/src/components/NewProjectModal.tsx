"use client";

import React, { useState } from "react";
import { FolderOpen, Globe, Loader2, Upload, X } from "lucide-react";
import { api } from "@/lib/api";
import type { JobInfo, ProjectSummary, SystemInfo } from "@/lib/types";

interface Props {
  open: boolean;
  system: SystemInfo | null;
  onClose: () => void;
  onCreated: (project: ProjectSummary, job?: JobInfo | null) => void;
}

export function NewProjectModal({ open, system, onClose, onCreated }: Props) {
  const [mode, setMode] = useState<"youtube" | "upload" | "local">("youtube");
  const [url, setUrl] = useState("");
  const [maxHeight, setMaxHeight] = useState(1080);
  const [cookies, setCookies] = useState("");
  const [startDownload, setStartDownload] = useState(true);

  const [file, setFile] = useState<File | null>(null);
  const [localPath, setLocalPath] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === "youtube") {
        if (!url.trim()) throw new Error("Enter a YouTube or video URL");
        const res = await api.createYoutubeProject(
          url.trim(),
          maxHeight,
          cookies.trim() || undefined,
          startDownload
        );
        onCreated(res.project, res.job);
      } else if (mode === "upload") {
        if (!file) throw new Error("Choose a video file to upload");
        const res = await api.uploadVideo(file, title);
        onCreated(res.project, null);
      } else {
        if (!localPath.trim()) throw new Error("Enter the path to a local video file");
        const res = await api.linkLocalVideo(localPath.trim(), title);
        onCreated(res.project, null);
      }
      setUrl("");
      setFile(null);
      setLocalPath("");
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
              Start from a YouTube URL, upload a video, or link a local file
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-obsidian-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2 border-b border-obsidian-800 bg-obsidian-950/60 p-3">
          <button
            type="button"
            onClick={() => setMode("youtube")}
            className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition ${
              mode === "youtube"
                ? "bg-jade-500/15 text-jade-300 border border-jade-500/40"
                : "text-zinc-400 hover:bg-obsidian-800 hover:text-zinc-200 border border-transparent"
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            YouTube / URL
          </button>
          <button
            type="button"
            onClick={() => setMode("upload")}
            className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition ${
              mode === "upload"
                ? "bg-jade-500/15 text-jade-300 border border-jade-500/40"
                : "text-zinc-400 hover:bg-obsidian-800 hover:text-zinc-200 border border-transparent"
            }`}
          >
            <Upload className="h-3.5 w-3.5" />
            Upload Video
          </button>
          <button
            type="button"
            disabled={system?.allow_local_paths === false}
            onClick={() => setMode("local")}
            className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition disabled:opacity-40 ${
              mode === "local"
                ? "bg-jade-500/15 text-jade-300 border border-jade-500/40"
                : "text-zinc-400 hover:bg-obsidian-800 hover:text-zinc-200 border border-transparent"
            }`}
          >
            <FolderOpen className="h-3.5 w-3.5" />
            Local Path
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {mode === "youtube" && (
            <>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Video URL (YouTube or any yt-dlp site)
                </label>
                <input
                  type="url"
                  required
                  placeholder="https://www.youtube.com/watch?v=..."
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-jade-500 focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1">
                    Max Resolution
                  </label>
                  <select
                    value={maxHeight}
                    onChange={(e) => setMaxHeight(Number(e.target.value))}
                    className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-3 py-2 text-sm text-zinc-200 focus:border-jade-500 focus:outline-none"
                  >
                    <option value={720}>720p</option>
                    <option value={1080}>1080p (default)</option>
                    <option value={1440}>1440p</option>
                    <option value={2160}>4K (2160p)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1">
                    Browser Cookies (optional)
                  </label>
                  <select
                    value={cookies}
                    onChange={(e) => setCookies(e.target.value)}
                    className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-3 py-2 text-sm text-zinc-200 focus:border-jade-500 focus:outline-none"
                  >
                    <option value="">None</option>
                    <option value="safari">Safari</option>
                    <option value="chrome">Chrome</option>
                    <option value="firefox">Firefox</option>
                  </select>
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={startDownload}
                  onChange={(e) => setStartDownload(e.target.checked)}
                  className="rounded border-obsidian-600 bg-obsidian-950 text-jade-500 focus:ring-jade-500"
                />
                Start downloading video immediately after fetching metadata
              </label>
            </>
          )}

          {mode === "upload" && (
            <>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Video File (.mp4, .mkv, .webm, .mov)
                </label>
                <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-obsidian-700 bg-obsidian-950/60 px-4 py-8 text-center cursor-pointer hover:border-jade-500/60 transition">
                  <Upload className="h-6 w-6 text-zinc-400 mb-2" />
                  <span className="text-sm text-zinc-200">
                    {file ? file.name : "Click to select a video file"}
                  </span>
                  {file && (
                    <span className="text-xs text-zinc-500 mt-1">
                      {(file.size / (1024 * 1024)).toFixed(1)} MB
                    </span>
                  )}
                  <input
                    type="file"
                    accept="video/*,.mkv,.mp4,.mov,.webm,.m4v,.ts"
                    className="hidden"
                    onChange={(e) => setFile(e.target.files?.[0] || null)}
                  />
                </label>
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1">
                  Display Title (optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. Renegade Immortal Ep 42"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-jade-500 focus:outline-none"
                />
              </div>
            </>
          )}

          {mode === "local" && (
            <>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Absolute Local Video Path (symlinked without copying)
                </label>
                <input
                  type="text"
                  required
                  placeholder="/Users/you/Movies/episode_01.mp4"
                  value={localPath}
                  onChange={(e) => setLocalPath(e.target.value)}
                  className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-jade-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1">
                  Display Title (optional)
                </label>
                <input
                  type="text"
                  placeholder="Defaults to filename"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-jade-500 focus:outline-none"
                />
              </div>
            </>
          )}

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
              {mode === "youtube"
                ? "Create & Fetch"
                : mode === "upload"
                  ? "Upload Video"
                  : "Link Video"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

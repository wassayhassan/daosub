"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  Crop,
  Loader2,
  Save,
  ScanText,
  SkipBack,
  SkipForward,
  Upload,
} from "lucide-react";
import { renderFrameDataUrl, runBrowserOcrPreview } from "@/engine/ocr";
import { formatDuration, getAttachedVideo, saveStoredProject } from "@/engine/store";
import type { OcrPreviewResult, StoredProject } from "@/lib/types";

interface Props {
  project: StoredProject;
  onProjectSaved: (p: StoredProject) => void;
  onReattachVideo: (file: File) => void;
}

type DragMode = "move" | "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se" | null;

export function CropPreviewTab({ project, onProjectSaved, onReattachVideo }: Props) {
  const attached = getAttachedVideo(project.id);
  const duration = project.videoMeta?.duration || 300;
  const [at, setAt] = useState(Math.min(30, Math.max(0, Math.floor(duration / 4))));
  const [frameDataUrl, setFrameDataUrl] = useState<string>("");
  const [loadingFrame, setLoadingFrame] = useState(false);

  const [cropX, setCropX] = useState<[number, number]>(project.settings.crop_x || [0, 1]);
  const [cropY, setCropY] = useState<[number, number]>(project.settings.crop_y || [0.78, 1]);
  const [ocrLang, setOcrLang] = useState<"chi_sim" | "chi_sim+chi_tra">(
    project.settings.ocr_lang || "chi_sim"
  );
  const [minConf, setMinConf] = useState(project.settings.min_conf ?? 0.35);
  const [textThresh, setTextThresh] = useState(project.settings.text_thresh ?? 195);

  const [testing, setTesting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState(false);
  const [ocrResult, setOcrResult] = useState<OcrPreviewResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    mode: DragMode;
    startX: number;
    startY: number;
    initX: [number, number];
    initY: [number, number];
  } | null>(null);

  useEffect(() => {
    setCropX(project.settings.crop_x || [0, 1]);
    setCropY(project.settings.crop_y || [0.78, 1]);
    setOcrLang(project.settings.ocr_lang || "chi_sim");
    setMinConf(project.settings.min_conf ?? 0.35);
    setTextThresh(project.settings.text_thresh ?? 195);
  }, [project.id]);

  useEffect(() => {
    if (!attached) {
      setFrameDataUrl("");
      return;
    }
    let cancelled = false;
    setLoadingFrame(true);
    setError(null);
    renderFrameDataUrl(attached.url, at)
      .then((res) => {
        if (!cancelled) setFrameDataUrl(res.dataUrl);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingFrame(false);
      });
    return () => {
      cancelled = true;
    };
  }, [attached?.url, at]);

  function startDrag(mode: DragMode, e: React.PointerEvent) {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      initX: [...cropX] as [number, number],
      initY: [...cropY] as [number, number],
    };
  }

  function onPointerMove(e: React.PointerEvent) {
    const d = dragRef.current;
    const rect = stageRef.current?.getBoundingClientRect();
    if (!d || !rect || !d.mode) return;
    const dx = (e.clientX - d.startX) / rect.width;
    const dy = (e.clientY - d.startY) / rect.height;
    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
    const round3 = (v: number) => Math.round(v * 1000) / 1000;

    let [x0, x1] = d.initX;
    let [y0, y1] = d.initY;
    const minSize = 0.04;

    if (d.mode === "move") {
      const w = x1 - x0;
      const h = y1 - y0;
      x0 = clamp(x0 + dx, 0, 1 - w);
      x1 = x0 + w;
      y0 = clamp(y0 + dy, 0, 1 - h);
      y1 = y0 + h;
    } else {
      if (d.mode.includes("w")) x0 = clamp(x0 + dx, 0, x1 - minSize);
      if (d.mode.includes("e")) x1 = clamp(x1 + dx, x0 + minSize, 1);
      if (d.mode.includes("n")) y0 = clamp(y0 + dy, 0, y1 - minSize);
      if (d.mode.includes("s")) y1 = clamp(y1 + dy, y0 + minSize, 1);
    }

    setCropX([round3(x0), round3(x1)]);
    setCropY([round3(y0), round3(y1)]);
  }

  async function handleTestOcr() {
    if (!attached) return;
    setError(null);
    setTesting(true);
    setStatusMsg("Running browser OCR...");
    try {
      const res = await runBrowserOcrPreview(attached.url, at, cropX, cropY, {
        lang: ocrLang,
        minConf,
        textThresh,
        onLog: (msg) => setStatusMsg(msg),
      });
      setOcrResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
      setStatusMsg(null);
    }
  }

  async function handleSaveCrop() {
    const updated: StoredProject = {
      ...project,
      settings: {
        ...project.settings,
        crop_x: cropX,
        crop_y: cropY,
        ocr_lang: ocrLang,
        min_conf: minConf,
        text_thresh: textThresh,
      },
    };
    await saveStoredProject(updated);
    onProjectSaved(updated);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2000);
  }

  if (!attached) {
    return (
      <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-10 text-center space-y-3">
        <Crop className="h-8 w-8 text-zinc-500 mx-auto" />
        <p className="text-sm text-zinc-300 font-medium">No video attached in this browser session</p>
        <p className="text-xs text-zinc-500 max-w-md mx-auto">
          Select a local video file to scrub frames, drag the subtitle crop box, and test browser OCR live.
        </p>
        <label className="inline-flex items-center gap-2 rounded-lg bg-jade-500 px-4 py-2 text-xs font-semibold text-obsidian-950 hover:bg-jade-400 cursor-pointer">
          <Upload className="h-3.5 w-3.5" />
          Select Video File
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
    );
  }

  const jump = (delta: number) =>
    setAt((prev) => Math.max(0, Math.min(duration, Math.round((prev + delta) * 10) / 10)));

  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
      <div className="xl:col-span-2 space-y-4">
        <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-zinc-300">
              <Crop className="h-4 w-4 text-jade-400" />
              <span className="font-semibold">Drag or resize the jade box over the subtitle strip</span>
            </div>
            <div className="flex items-center gap-1.5">
              {[
                { label: "Bottom 22%", x: [0, 1], y: [0.78, 1] },
                { label: "Bottom 16%", x: [0.05, 0.95], y: [0.84, 1] },
                { label: "Bottom 30%", x: [0, 1], y: [0.7, 1] },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setCropX(preset.x as [number, number]);
                    setCropY(preset.y as [number, number]);
                  }}
                  className="rounded-md border border-obsidian-700 bg-obsidian-950 px-2 py-1 text-[11px] text-zinc-300 hover:border-jade-500/50 hover:text-jade-300"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div
            ref={stageRef}
            onPointerMove={onPointerMove}
            onPointerUp={() => (dragRef.current = null)}
            className="relative w-full min-h-[240px] overflow-hidden rounded-lg border border-obsidian-700 bg-black select-none touch-none flex items-center justify-center"
          >
            {frameDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={frameDataUrl}
                alt={`Frame at ${at}s`}
                draggable={false}
                className="block w-full h-auto pointer-events-none"
              />
            ) : (
              <div className="text-xs text-zinc-500 flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                Decoding frame...
              </div>
            )}

            {loadingFrame && frameDataUrl && (
              <div className="absolute top-2 right-2 rounded bg-black/70 px-2 py-1 text-[10px] text-zinc-300">
                Seeking...
              </div>
            )}

            <div
              className="absolute inset-0 pointer-events-none"
              style={{
                background: "rgba(0,0,0,0.45)",
                clipPath: `polygon(
                  0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% 0%,
                  ${cropX[0] * 100}% ${cropY[0] * 100}%,
                  ${cropX[0] * 100}% ${cropY[1] * 100}%,
                  ${cropX[1] * 100}% ${cropY[1] * 100}%,
                  ${cropX[1] * 100}% ${cropY[0] * 100}%,
                  ${cropX[0] * 100}% ${cropY[0] * 100}%
                )`,
              }}
            />

            <div
              onPointerDown={(e) => startDrag("move", e)}
              style={{
                left: `${cropX[0] * 100}%`,
                top: `${cropY[0] * 100}%`,
                width: `${(cropX[1] - cropX[0]) * 100}%`,
                height: `${(cropY[1] - cropY[0]) * 100}%`,
              }}
              className="absolute border-2 border-jade-400 bg-jade-400/10 cursor-move shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
            >
              <span className="absolute -top-6 left-0 rounded bg-jade-500 px-1.5 py-0.5 font-mono text-[10px] font-bold text-obsidian-950 whitespace-nowrap">
                Y {cropY[0].toFixed(2)}–{cropY[1].toFixed(2)} · X {cropX[0].toFixed(2)}–{cropX[1].toFixed(2)}
              </span>
              <div onPointerDown={(e) => startDrag("n", e)} className="absolute -top-1.5 left-3 right-3 h-3 cursor-ns-resize" />
              <div onPointerDown={(e) => startDrag("s", e)} className="absolute -bottom-1.5 left-3 right-3 h-3 cursor-ns-resize" />
              <div onPointerDown={(e) => startDrag("w", e)} className="absolute top-3 bottom-3 -left-1.5 w-3 cursor-ew-resize" />
              <div onPointerDown={(e) => startDrag("e", e)} className="absolute top-3 bottom-3 -right-1.5 w-3 cursor-ew-resize" />
              {(["nw", "ne", "sw", "se"] as const).map((corner) => (
                <div
                  key={corner}
                  onPointerDown={(e) => startDrag(corner, e)}
                  className={`absolute h-3 w-3 rounded-sm bg-jade-400 border border-obsidian-950 ${
                    corner === "nw"
                      ? "-top-1.5 -left-1.5 cursor-nwse-resize"
                      : corner === "ne"
                        ? "-top-1.5 -right-1.5 cursor-nesw-resize"
                        : corner === "sw"
                          ? "-bottom-1.5 -left-1.5 cursor-nesw-resize"
                          : "-bottom-1.5 -right-1.5 cursor-nwse-resize"
                  }`}
                />
              ))}
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <div className="flex items-center gap-3">
              <span className="font-mono text-xs text-jade-300 w-16">{formatDuration(at)}</span>
              <input
                type="range"
                min={0}
                max={Math.max(duration, 1)}
                step={0.5}
                value={at}
                onChange={(e) => setAt(Number(e.target.value))}
                className="flex-1 accent-jade-500 cursor-pointer"
              />
              <span className="font-mono text-xs text-zinc-500 w-16 text-right">
                {formatDuration(duration)}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {[-30, -5, -1, 1, 5, 30].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => jump(d)}
                    className="inline-flex items-center gap-1 rounded-md border border-obsidian-700 bg-obsidian-950 px-2 py-1 font-mono text-[11px] text-zinc-300 hover:bg-obsidian-800"
                  >
                    {d < 0 ? <SkipBack className="h-3 w-3" /> : <SkipForward className="h-3 w-3" />}
                    {d > 0 ? `+${d}s` : `${d}s`}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <label className="text-[11px] text-zinc-400">Jump (sec):</label>
                <input
                  type="number"
                  min={0}
                  max={duration}
                  step={0.5}
                  value={at}
                  onChange={(e) => setAt(Math.max(0, Number(e.target.value)))}
                  className="w-20 rounded-md border border-obsidian-700 bg-obsidian-950 px-2 py-1 font-mono text-xs text-zinc-100"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-4 space-y-4">
          <h3 className="text-sm font-semibold text-zinc-100">Crop Coordinates & Browser OCR</h3>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Top Y (0–1)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                max="0.98"
                value={cropY[0]}
                onChange={(e) => setCropY([Number(e.target.value), cropY[1]])}
                className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100"
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Bottom Y (0–1)</label>
              <input
                type="number"
                step="0.01"
                min="0.02"
                max="1"
                value={cropY[1]}
                onChange={(e) => setCropY([cropY[0], Number(e.target.value)])}
                className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100"
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Left X (0–1)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                max="0.98"
                value={cropX[0]}
                onChange={(e) => setCropX([Number(e.target.value), cropX[1]])}
                className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100"
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Right X (0–1)</label>
              <input
                type="number"
                step="0.01"
                min="0.02"
                max="1"
                value={cropX[1]}
                onChange={(e) => setCropX([cropX[0], Number(e.target.value)])}
                className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Text Threshold</label>
              <input
                type="number"
                min="80"
                max="250"
                value={textThresh}
                onChange={(e) => setTextThresh(Number(e.target.value))}
                className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100"
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Min Confidence</label>
              <input
                type="number"
                step="0.05"
                min="0"
                max="1"
                value={minConf}
                onChange={(e) => setMinConf(Number(e.target.value))}
                className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100"
              />
            </div>
          </div>

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={handleTestOcr}
              disabled={testing}
              className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-jade-500 px-3 py-2 text-xs font-semibold text-obsidian-950 hover:bg-jade-400 disabled:opacity-50"
            >
              {testing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ScanText className="h-3.5 w-3.5" />
              )}
              Test OCR Now
            </button>
            <button
              type="button"
              onClick={handleSaveCrop}
              className="inline-flex items-center gap-1.5 rounded-lg border border-obsidian-700 bg-obsidian-850 px-3 py-2 text-xs font-medium text-zinc-200 hover:border-jade-500/50"
            >
              {savedToast ? (
                <>
                  <Check className="h-3.5 w-3.5 text-jade-400" /> Saved
                </>
              ) : (
                <>
                  <Save className="h-3.5 w-3.5" /> Save Crop
                </>
              )}
            </button>
          </div>

          {statusMsg && <div className="text-[11px] text-sky-300 font-mono">{statusMsg}</div>}
          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-300">OCR Result (Tesseract WASM)</span>
            {ocrResult && (
              <span className="font-mono text-[11px] text-zinc-400">
                {ocrResult.elapsed_ms}ms · {ocrResult.crop_px.width}×{ocrResult.crop_px.height}px
              </span>
            )}
          </div>

          {ocrResult ? (
            <>
              {ocrResult.crop_image_data_url && (
                <div className="rounded-lg border border-obsidian-700 bg-black p-1.5">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={ocrResult.crop_image_data_url}
                    alt="Cropped strip"
                    className="w-full h-auto rounded"
                  />
                </div>
              )}
              <div className="rounded-lg border border-obsidian-700 bg-obsidian-950 p-3 text-base font-medium text-jade-200 min-h-[3.25rem]">
                {ocrResult.text || (
                  <span className="text-xs text-zinc-500 font-normal">
                    (No text detected at {formatDuration(ocrResult.at)} — try adjusting Text Threshold
                    or scrubbing to a dialogue frame)
                  </span>
                )}
              </div>
            </>
          ) : (
            <p className="text-xs text-zinc-500">
              Scrub to a frame with subtitles and click <strong>Test OCR Now</strong>. First run
              downloads & caches the Chinese OCR model locally in your browser.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

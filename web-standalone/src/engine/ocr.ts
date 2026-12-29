/**
 * 100% Browser-native Video Frame Decoder + Chinese OCR Engine (Tesseract.js WASM)
 * with daosub's pixel-change gating for fast full-video subtitle scanning.
 */
import type { OcrPreviewResult, OcrSample, ProjectSettings, VideoMeta } from "@/lib/types";
import { AbortError, stamp } from "./llm";

type TesseractWorker = Awaited<ReturnType<typeof import("tesseract.js")["createWorker"]>>;

let cachedWorker: { lang: string; worker: TesseractWorker } | null = null;

async function getOcrWorker(
  lang: "chi_sim" | "chi_sim+chi_tra",
  onLog?: (line: string) => void
): Promise<TesseractWorker> {
  if (cachedWorker && cachedWorker.lang === lang) {
    return cachedWorker.worker;
  }
  if (cachedWorker) {
    try {
      await cachedWorker.worker.terminate();
    } catch {}
    cachedWorker = null;
  }
  onLog?.(
    `[${stamp()}] Loading browser Chinese OCR engine (${lang}, cached locally in IndexedDB after first load)...`
  );
  const { createWorker, PSM } = await import("tesseract.js");
  const worker = await createWorker(lang, 1, {
    logger: (m) => {
      if (m.status === "loading language traineddata" && m.progress === 0) {
        onLog?.(`  downloading ${lang} language model (cached automatically)...`);
      }
    },
  });
  await worker.setParameters({
    tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
    preserve_interword_spaces: "1",
  });
  cachedWorker = { lang, worker };
  onLog?.(`[${stamp()}] Chinese OCR engine ready.`);
  return worker;
}

export async function probeVideoElement(file: File, url: string): Promise<VideoMeta> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "metadata";
  video.src = url;

  await new Promise<void>((resolve, reject) => {
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(
        new Error(
          `Browser cannot decode "${file.name}". MP4 (H.264) and WebM work best in browsers.`
        )
      );
    };
    const cleanup = () => {
      video.removeEventListener("loadedmetadata", onLoaded);
      video.removeEventListener("error", onErr);
    };
    video.addEventListener("loadedmetadata", onLoaded);
    video.addEventListener("error", onErr);
  });

  return {
    filename: file.name,
    size_bytes: file.size,
    width: video.videoWidth || 1280,
    height: video.videoHeight || 720,
    duration: Number.isFinite(video.duration) ? Math.round(video.duration * 100) / 100 : 0,
  };
}

export async function seekVideoTo(video: HTMLVideoElement, sec: number): Promise<void> {
  const target = Math.max(0, Math.min(sec, Math.max((video.duration || 0) - 0.05, 0)));
  if (Math.abs(video.currentTime - target) < 0.005 && video.readyState >= 2) {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      resolve();
    }, 4000);
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("Video frame seek failed"));
    };
    const cleanup = () => {
      clearTimeout(timeout);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
    };
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("error", onError);
    video.currentTime = target;
  });
}

function computeCropPx(
  w: number,
  h: number,
  cropX: [number, number],
  cropY: [number, number]
) {
  const even = (v: number) => Math.floor(v / 2) * 2;
  const x0 = Math.max(0, even(w * Math.max(0, Math.min(1, cropX[0]))));
  const y0 = Math.max(0, even(h * Math.max(0, Math.min(1, cropY[0]))));
  const x1 = Math.min(w, Math.max(x0 + 2, even(w * Math.max(0, Math.min(1, cropX[1])))));
  const y1 = Math.min(h, Math.max(y0 + 2, even(h * Math.max(0, Math.min(1, cropY[1])))));
  return { x0, y0, x1, y1, width: x1 - x0, height: y1 - y0 };
}

/**
 * Compute half-resolution bright-pixel mask (matching daosub's text_thresh gate)
 * AND prepare a high-contrast inverted grayscale canvas (black text on white bg) for Tesseract.
 */
function analyzeAndPrepareCrop(
  video: HTMLVideoElement,
  cropPx: { x0: number; y0: number; width: number; height: number },
  textThresh: number,
  rawCanvas: HTMLCanvasElement,
  ocrCanvas: HTMLCanvasElement
): { mask: Uint8Array; ratio: number } {
  const cw = cropPx.width;
  const ch = cropPx.height;
  rawCanvas.width = cw;
  rawCanvas.height = ch;
  const rctx = rawCanvas.getContext("2d", { willReadFrequently: true })!;
  rctx.drawImage(video, cropPx.x0, cropPx.y0, cw, ch, 0, 0, cw, ch);
  const img = rctx.getImageData(0, 0, cw, ch);
  const data = img.data;

  // Half-res mask for fast pixel-change gating
  const mw = Math.max(1, Math.ceil(cw / 2));
  const mh = Math.max(1, Math.ceil(ch / 2));
  const mask = new Uint8Array(mw * mh);
  let brightCount = 0;
  for (let y = 0; y < mh; y++) {
    const sy = y * 2;
    for (let x = 0; x < mw; x++) {
      const sx = x * 2;
      const p = (sy * cw + sx) * 4;
      const gray = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
      if (gray > textThresh) {
        mask[y * mw + x] = 1;
        brightCount++;
      }
    }
  }
  const ratio = brightCount / mask.length;

  // Preprocess for Tesseract: upscale slightly if small, turn bright subtitle pixels into crisp dark ink on white
  const scale = ch < 120 ? 2 : 1;
  ocrCanvas.width = cw * scale;
  ocrCanvas.height = ch * scale;
  const octx = ocrCanvas.getContext("2d")!;

  const proc = rctx.createImageData(cw, ch);
  const out = proc.data;
  const softLo = Math.max(0, textThresh - 35);
  for (let i = 0; i < data.length; i += 4) {
    const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    // Invert bright subtitle text -> black text on clean white background
    let ink: number;
    if (gray >= textThresh) {
      ink = 0;
    } else if (gray <= softLo) {
      ink = 255;
    } else {
      const frac = (gray - softLo) / Math.max(1, textThresh - softLo);
      ink = Math.round(255 * (1 - frac));
    }
    out[i] = ink;
    out[i + 1] = ink;
    out[i + 2] = ink;
    out[i + 3] = 255;
  }

  const tmp = document.createElement("canvas");
  tmp.width = cw;
  tmp.height = ch;
  tmp.getContext("2d")!.putImageData(proc, 0, 0);
  octx.imageSmoothingEnabled = true;
  octx.drawImage(tmp, 0, 0, ocrCanvas.width, ocrCanvas.height);

  return { mask, ratio };
}

function masksDiffer(m1: Uint8Array, m2: Uint8Array, changeThresh: number): boolean {
  if (m1.length !== m2.length) return true;
  let union = 0;
  let diff = 0;
  for (let i = 0; i < m1.length; i++) {
    const a = m1[i];
    const b = m2[i];
    if (a | b) union++;
    if (a ^ b) diff++;
  }
  return union > 0 && diff / union > changeThresh;
}

function cleanTesseractChinese(raw: string): string {
  // Tesseract chi_sim often inserts spaces between Chinese characters; collapse CJK-to-CJK spaces while preserving row breaks.
  const lines = raw
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/([\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, "$1")
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter(Boolean);
  return lines.join(" ");
}

async function recognizeCropCanvas(
  worker: TesseractWorker,
  canvas: HTMLCanvasElement,
  minConf: number
): Promise<string> {
  const { data } = await worker.recognize(canvas);
  const minPct = minConf * 100;
  const lines = data.lines || [];
  if (lines.length > 0) {
    const kept = lines
      .filter((l) => (l.confidence ?? 100) >= minPct)
      .map((l) => l.text || "")
      .join("\n");
    return cleanTesseractChinese(kept);
  }
  if ((data.confidence ?? 0) < minPct) return "";
  return cleanTesseractChinese(data.text || "");
}

export async function renderFrameDataUrl(
  videoUrl: string,
  at: number
): Promise<{ dataUrl: string; width: number; height: number; duration: number; at: number }> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = videoUrl;
  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error("Could not load video for preview"));
  });
  await seekVideoTo(video, at);
  const w = video.videoWidth || 1280;
  const h = video.videoHeight || 720;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d")!.drawImage(video, 0, 0, w, h);
  return {
    dataUrl: canvas.toDataURL("image/jpeg", 0.85),
    width: w,
    height: h,
    duration: video.duration || 0,
    at: Math.round(video.currentTime * 100) / 100,
  };
}

export async function runBrowserOcrPreview(
  videoUrl: string,
  at: number,
  cropX: [number, number],
  cropY: [number, number],
  opts: {
    lang: "chi_sim" | "chi_sim+chi_tra";
    minConf: number;
    textThresh: number;
    onLog?: (line: string) => void;
  }
): Promise<OcrPreviewResult> {
  const t0 = performance.now();
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = videoUrl;
  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error("Could not open video in browser"));
  });
  await seekVideoTo(video, at);

  const w = video.videoWidth || 1280;
  const h = video.videoHeight || 720;
  const cropPx = computeCropPx(w, h, cropX, cropY);

  const rawCanvas = document.createElement("canvas");
  const ocrCanvas = document.createElement("canvas");
  analyzeAndPrepareCrop(video, cropPx, opts.textThresh, rawCanvas, ocrCanvas);

  const worker = await getOcrWorker(opts.lang, opts.onLog);
  const text = await recognizeCropCanvas(worker, ocrCanvas, opts.minConf);

  return {
    text,
    elapsed_ms: Math.round(performance.now() - t0),
    at: Math.round(video.currentTime * 100) / 100,
    frame_size: { width: w, height: h },
    crop_px: cropPx,
    crop_image_data_url: rawCanvas.toDataURL("image/png"),
  };
}

/**
 * Scan the entire video in-browser using pixel-change gating + Tesseract.js Chinese OCR.
 */
export async function runBrowserVideoOcr(
  videoUrl: string,
  settings: ProjectSettings,
  callbacks: {
    onLog: (line: string) => void;
    onProgress: (pct: number) => void;
    signal?: AbortSignal;
  }
): Promise<{ samples: OcrSample[]; dt: number; ocrCalls: number }> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = videoUrl;

  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error("Could not decode video in browser"));
  });

  const duration = video.duration;
  if (!duration || !Number.isFinite(duration)) {
    throw new Error("Could not determine video duration");
  }

  const w = video.videoWidth;
  const h = video.videoHeight;
  const cropPx = computeCropPx(w, h, settings.crop_x, settings.crop_y);
  const sampleFps = Math.max(0.5, Math.min(6, settings.sample_fps || 2.0));
  const dt = 1.0 / sampleFps;
  const totalSamples = Math.max(1, Math.ceil(duration / dt));
  const forceEvery = Math.max(2, Math.round(sampleFps * 0.75));

  const worker = await getOcrWorker(settings.ocr_lang || "chi_sim", callbacks.onLog);

  callbacks.onLog(
    `[${stamp()}] Scanning ${duration.toFixed(1)}s at ${sampleFps} fps (${totalSamples} ticks, crop ${cropPx.width}×${cropPx.height}px)...`
  );

  const rawCanvas = document.createElement("canvas");
  const ocrCanvas = document.createElement("canvas");
  const samples: OcrSample[] = [];
  let refMask: Uint8Array | null = null;
  let lastText = "";
  let since = 0;
  let ocrCalls = 0;
  const tStart = performance.now();

  for (let i = 0; i < totalSamples; i++) {
    if (callbacks.signal?.aborted) {
      throw new AbortError();
    }
    const t = Math.min(i * dt, Math.max(duration - 0.05, 0));
    await seekVideoTo(video, t);
    const { mask, ratio } = analyzeAndPrepareCrop(
      video,
      cropPx,
      settings.text_thresh ?? 195,
      rawCanvas,
      ocrCanvas
    );

    const empty = ratio < (settings.min_text_ratio ?? 0.002);
    let text = "";
    let cont = 0;

    if (!settings.no_gate && empty) {
      text = "";
      refMask = null;
      lastText = "";
      since = 0;
    } else if (
      !settings.no_gate &&
      refMask !== null &&
      since < forceEvery &&
      !masksDiffer(mask, refMask, settings.change_thresh ?? 0.12)
    ) {
      text = lastText;
      cont = 1;
      since += 1;
    } else {
      text = await recognizeCropCanvas(worker, ocrCanvas, settings.min_conf ?? 0.35);
      ocrCalls += 1;
      cont = refMask !== null && !masksDiffer(mask, refMask, (settings.change_thresh ?? 0.12) * 1.5) ? 1 : 0;
      refMask = mask;
      lastText = text;
      since = 1;
    }

    const rT = Math.round(t * 1000) / 1000;
    const until = Math.round(Math.min(duration, t + dt) * 1000) / 1000;
    samples.push([rT, text, rT, cont, until]);

    if (i % 10 === 0 || i === totalSamples - 1) {
      const pct = Math.round(((i + 1) / totalSamples) * 100);
      callbacks.onProgress(pct);
    }
    if ((i + 1) % 60 === 0 || i === totalSamples - 1) {
      const elapsedSec = (performance.now() - tStart) / 1000;
      const etaMin = (((elapsedSec / (i + 1)) * (totalSamples - i - 1)) / 60).toFixed(1);
      callbacks.onLog(
        `  [${stamp()}] ${i + 1}/${totalSamples} ticks (${Math.round(((i + 1) / totalSamples) * 100)}%) · ${ocrCalls} OCR calls · ETA ${etaMin} min`
      );
    }
  }

  return { samples, dt, ocrCalls };
}

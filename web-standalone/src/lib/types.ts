export interface ModelProfileConfig {
  provider: string;
  base_url: string;
  api_key_env: string;
  model: string;
  model_hint?: string;
  key_help?: string;
  temperature?: number;
  max_tokens?: number;
  batch?: number;
  parallel?: number;
  min_interval?: number;
  timeout?: number;
  reasoning_effort?: string;
  reasoning_budget?: number;
  extra_body?: Record<string, unknown>;
}

export interface ModelProfile extends ModelProfileConfig {
  name: string;
  required_env_vars: string[];
  missing_env_vars: string[];
  ready: boolean;
}

export interface EnvVarStatus {
  name: string;
  in_browser: boolean;
  key_help: string;
  is_secret: boolean;
}

export interface ProjectSettings {
  title: string;
  model: string;
  ocr_lang: "chi_sim" | "chi_sim+chi_tra";
  ocr_workers: number;
  crop_x: [number, number];
  crop_y: [number, number];
  min_conf: number;
  sample_fps: number;
  text_thresh: number;
  change_thresh: number;
  min_text_ratio: number;
  no_gate: boolean;
  no_auto_context: boolean;
  base_glossary_project_id: string;
  remove: string[];
}

export interface VideoMeta {
  filename: string;
  size_bytes: number;
  width: number;
  height: number;
  duration: number;
}

/** [time_sec, text, onset_sec, cont_int, until_sec] */
export type OcrSample = [number, string, number, number, number];

export interface SamplesData {
  dt: number;
  sim: number;
  min_votes: number;
  samples: OcrSample[];
}

export interface Cue {
  id: number;
  start: number;
  end: number;
  zh: string;
}

export interface GlossaryEntry {
  zh: string;
  en: string;
  count?: number;
  new?: boolean;
  note?: string;
  category?: string;
}

export interface TranslationCheckpoint {
  key: string;
  by_zh: Record<string, string>;
  flagged_zh: string[];
}

export interface ModelTranslationData {
  model: string;
  texts: Record<number, string>;
  flagged: number[];
  missing: number[];
  checkpoint?: TranslationCheckpoint;
  updated_at: number;
}

export interface BakeoffData {
  title: string;
  models: string[];
  stats: Array<{
    model: string;
    time_s: string;
    missing: string;
    flagged: string;
    glossary_hits: string;
  }>;
  rows: Array<{
    id: number;
    zh: string;
    translations: Record<string, string>;
  }>;
  raw_markdown: string;
}

export interface StoredProject {
  id: string;
  title: string;
  created_at: number;
  updated_at: number;
  settings: ProjectSettings;
  videoMeta: VideoMeta | null;
  samplesData: SamplesData | null;
  cuesRaw: Cue[] | null;
  cues: Cue[];
  seriesContext: string;
  facts: string;
  contextMeta: string;
  glossary: GlossaryEntry[];
  translations: Record<string, ModelTranslationData>;
  bakeoff: BakeoffData | null;
  timing: {
    steps: Record<string, number>;
    runs: number;
    total_seconds: number;
  };
}

export interface JobState {
  id: string;
  project_id: string;
  command: string;
  status: "running" | "completed" | "failed" | "cancelled";
  step_index: number;
  step_total: number;
  current_step: string;
  progress: number | null; // 0..100 when available
  logs: string[];
  error?: string;
}

export interface OcrPreviewResult {
  text: string;
  elapsed_ms: number;
  at: number;
  frame_size: { width: number; height: number };
  crop_px: { x0: number; y0: number; x1: number; y1: number; width: number; height: number };
  crop_image_data_url: string;
}

export interface SmokeTestResult {
  model: string;
  passed: boolean;
  elapsed_s: number;
  error?: string;
  lines: Array<{ zh: string; en: string }>;
}

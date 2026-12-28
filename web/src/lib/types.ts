export interface SystemInfo {
  platform: string;
  python_version: string;
  available_engines: string[];
  default_engine: string;
  has_ffmpeg: boolean;
  has_deno: boolean;
  allow_local_paths: boolean;
  work_root: string;
  models_file: string;
  default_model: string;
  active_jobs_count: number;
}

export interface EnvVarStatus {
  name: string;
  in_server_env: boolean;
  in_browser: boolean;
  key_help: string;
  is_secret: boolean;
}

export interface ModelProfile {
  name: string;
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
  required_env_vars: string[];
  missing_env_vars: string[];
  ready: boolean;
}

export interface ProjectSettings {
  source: string;
  title: string;
  model: string;
  engine: string;
  crop_x: [number, number];
  crop_y: [number, number];
  min_conf: number;
  sample_fps: number;
  text_thresh: number;
  min_gap: number;
  no_rescue: boolean;
  no_mux: boolean;
  no_auto_context: boolean;
  max_height: number;
  cookies_from_browser: string;
  base_glossary: string;
  remove: string[];
}

export interface VideoInfo {
  filename: string;
  size_bytes?: number;
  fps?: number;
  frames?: number;
  width?: number;
  height?: number;
  duration?: number;
}

export interface TranslationModelStatus {
  model: string;
  has_srt: boolean;
  has_json: boolean;
  has_partial: boolean;
  translated_count: number;
  flagged_count: number;
  untranslated_count: number;
}

export interface JobInfo {
  id: string;
  project_id: string;
  command: string;
  args: string[];
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  current_step: string | null;
  step_index: number;
  step_total: number;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
  exit_code: number | null;
  error: string | null;
  log_count: number;
  logs?: string[];
}

export interface ProjectSummary {
  id: string;
  title: string;
  updated_at: number;
  settings: ProjectSettings;
  video: VideoInfo | null;
  steps: {
    video: boolean;
    ocr: boolean;
    clean: boolean;
    cues: boolean;
    brief: boolean;
    glossary: boolean;
    translate: boolean;
    translate_partial: boolean;
    mux: boolean;
  };
  stats: {
    cue_count: number;
    long_cues: number;
    suspect_cues: number;
    glossary_count: number;
    glossary_new_count: number;
  };
  translations: TranslationModelStatus[];
  has_bakeoff: boolean;
  timing: {
    steps?: Record<string, number>;
    runs?: number;
    total_seconds?: number;
  } | null;
  artifacts: string[];
  active_job?: JobInfo | null;
  recent_jobs?: JobInfo[];
}

export interface GlossaryEntry {
  zh: string;
  en: string;
  count?: number;
  new?: boolean;
  note?: string;
}

export interface ReusableGlossary {
  label: string;
  path: string;
  project_id: string | null;
  count: number;
}

export interface ContextFiles {
  series_context: string;
  has_series_context: boolean;
  facts: string;
  context: string;
}

export interface SubtitleCue {
  id: number;
  start: number;
  end: number;
  start_ts: string;
  end_ts: string;
  duration: number;
  zh: string;
  en: string;
  flagged: boolean;
  untranslated: boolean;
  long: boolean;
}

export interface SubtitlesResponse {
  model: string | null;
  available_models: string[];
  cues: SubtitleCue[];
  summary: {
    total: number;
    translated: number;
    flagged: number;
    untranslated: number;
    long: number;
  };
}

export interface OcrPreviewResult {
  text: string;
  elapsed_ms: number;
  engine: string;
  at: number;
  frame_size: { width: number; height: number };
  crop_px: { x0: number; y0: number; x1: number; y1: number; width: number; height: number };
  crop_image_data_url: string;
}

export interface BakeoffData {
  exists: boolean;
  title?: string;
  models: string[];
  stats: Array<{
    model: string;
    time_s: string;
    missing: string;
    flagged: string;
    glossary_hits: string;
  }>;
  rows: Array<{
    id: number | string;
    zh: string;
    translations: Record<string, string>;
  }>;
  raw_markdown?: string;
}

export interface SetupTestResult {
  model: string;
  checks: Array<{
    label: string;
    ok: boolean;
    optional?: boolean;
    fix: string;
  }>;
  smoke_test: {
    passed: boolean;
    elapsed_s?: number;
    error?: string;
    lines: Array<{ zh: string; en: string }>;
  } | null;
}

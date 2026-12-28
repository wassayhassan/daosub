import type {
  BakeoffData,
  ContextFiles,
  EnvVarStatus,
  GlossaryEntry,
  JobInfo,
  ModelProfile,
  OcrPreviewResult,
  ProjectSettings,
  ProjectSummary,
  ReusableGlossary,
  SetupTestResult,
  SubtitlesResponse,
  SystemInfo,
} from "./types";

const KEYS_STORAGE_KEY = "daosub_byok_keys_v1";

export function loadStoredKeys(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(KEYS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function saveStoredKeys(keys: Record<string, string>) {
  if (typeof window === "undefined") return;
  const cleaned: Record<string, string> = {};
  for (const [k, v] of Object.entries(keys)) {
    if (v && v.trim()) cleaned[k] = v.trim();
  }
  window.localStorage.setItem(KEYS_STORAGE_KEY, JSON.stringify(cleaned));
}

function buildKeyHeaders(): Record<string, string> {
  const keys = loadStoredKeys();
  if (Object.keys(keys).length === 0) return {};
  return { "X-Daosub-Keys": JSON.stringify(keys) };
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    ...buildKeyHeaders(),
    ...(init.headers as Record<string, string> | undefined),
  };
  if (init.body && !(init.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(path, { ...init, headers, cache: "no-store" });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      msg = data.detail || data.message || msg;
    } catch {
      try {
        const text = await res.text();
        if (text) msg = text.slice(0, 300);
      } catch {}
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  // System & Profiles
  getSystem: () => apiFetch<SystemInfo>("/api/system"),
  getProfiles: () =>
    apiFetch<{ profiles: ModelProfile[]; env_vars: EnvVarStatus[] }>("/api/profiles"),
  saveProfile: (name: string, body: Record<string, unknown>) =>
    apiFetch<{ ok: boolean }>(`/api/profiles/${encodeURIComponent(name)}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  deleteProfile: (name: string) =>
    apiFetch<{ ok: boolean }>(`/api/profiles/${encodeURIComponent(name)}`, {
      method: "DELETE",
    }),
  testSetup: (model: string, skipTest = false) =>
    apiFetch<SetupTestResult>("/api/settings/test-setup", {
      method: "POST",
      body: JSON.stringify({ model, skip_test: skipTest }),
    }),
  listRemoteModels: (model: string) =>
    apiFetch<{ profile: string; models: string[] }>("/api/settings/list-models", {
      method: "POST",
      body: JSON.stringify({ model }),
    }),
  getReusableGlossaries: () =>
    apiFetch<{ glossaries: ReusableGlossary[] }>("/api/glossaries"),

  // Projects
  listProjects: () => apiFetch<{ projects: ProjectSummary[] }>("/api/projects"),
  getProject: (id: string) =>
    apiFetch<ProjectSummary>(`/api/projects/${encodeURIComponent(id)}`),
  patchProjectSettings: (id: string, patch: Partial<ProjectSettings>) =>
    apiFetch<{ settings: ProjectSettings }>(
      `/api/projects/${encodeURIComponent(id)}/settings`,
      { method: "PATCH", body: JSON.stringify(patch) }
    ),
  deleteProject: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  uploadVideo: (file: File, title?: string) => {
    const fd = new FormData();
    fd.append("file", file);
    if (title?.trim()) fd.append("title", title.trim());
    return apiFetch<{ project: ProjectSummary }>("/api/projects/upload", {
      method: "POST",
      body: fd,
    });
  },
  linkLocalVideo: (path: string, title?: string) =>
    apiFetch<{ project: ProjectSummary }>("/api/projects/link", {
      method: "POST",
      body: JSON.stringify({ path, title: title?.trim() || undefined }),
    }),
  createYoutubeProject: (
    url: string,
    maxHeight = 1080,
    cookiesFromBrowser?: string,
    startDownload = true
  ) =>
    apiFetch<{ project: ProjectSummary; job: JobInfo | null }>(
      "/api/projects/youtube",
      {
        method: "POST",
        body: JSON.stringify({
          url,
          max_height: maxHeight,
          cookies_from_browser: cookiesFromBrowser || undefined,
          start_download: startDownload,
        }),
      }
    ),

  // Preview & Video
  frameUrl: (id: string, at: number, nonce = 0) =>
    `/api/projects/${encodeURIComponent(id)}/frame?at=${encodeURIComponent(at.toFixed(2))}&_=${nonce}`,
  videoUrl: (id: string) => `/api/projects/${encodeURIComponent(id)}/video`,
  downloadUrl: (id: string, filename: string) =>
    `/api/projects/${encodeURIComponent(id)}/download/${encodeURIComponent(filename)}`,
  runOcrPreview: (
    id: string,
    body: {
      at: number;
      crop_x: [number, number];
      crop_y: [number, number];
      engine?: string;
      min_conf?: number;
    }
  ) =>
    apiFetch<OcrPreviewResult>(
      `/api/projects/${encodeURIComponent(id)}/ocr-preview`,
      { method: "POST", body: JSON.stringify(body) }
    ),

  // Editors
  getGlossary: (id: string) =>
    apiFetch<{ exists: boolean; items: GlossaryEntry[] }>(
      `/api/projects/${encodeURIComponent(id)}/glossary`
    ),
  saveGlossary: (id: string, items: GlossaryEntry[]) =>
    apiFetch<{ ok: boolean; count: number; items: GlossaryEntry[] }>(
      `/api/projects/${encodeURIComponent(id)}/glossary`,
      { method: "PUT", body: JSON.stringify({ items }) }
    ),
  getContext: (id: string) =>
    apiFetch<ContextFiles>(`/api/projects/${encodeURIComponent(id)}/context`),
  saveContext: (
    id: string,
    body: { series_context?: string; facts?: string; context?: string }
  ) =>
    apiFetch<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}/context`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  getSubtitles: (id: string, model?: string) =>
    apiFetch<SubtitlesResponse>(
      `/api/projects/${encodeURIComponent(id)}/subtitles${model ? `?model=${encodeURIComponent(model)}` : ""}`
    ),
  saveSubtitles: (
    id: string,
    body: {
      model?: string | null;
      edits: Array<{ id: number; zh?: string; en?: string }>;
      lead?: number;
    }
  ) =>
    apiFetch<{ ok: boolean; cues_changed: boolean; en_updated: boolean }>(
      `/api/projects/${encodeURIComponent(id)}/subtitles`,
      { method: "PUT", body: JSON.stringify(body) }
    ),
  getBakeoff: (id: string) =>
    apiFetch<BakeoffData>(`/api/projects/${encodeURIComponent(id)}/bakeoff`),

  // Pipeline & Jobs
  runPipeline: (id: string, body: Record<string, unknown>) =>
    apiFetch<{ job: JobInfo }>(`/api/projects/${encodeURIComponent(id)}/run`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  runStep: (id: string, step: string, body: Record<string, unknown> = {}) =>
    apiFetch<{ job: JobInfo }>(
      `/api/projects/${encodeURIComponent(id)}/steps/${encodeURIComponent(step)}`,
      { method: "POST", body: JSON.stringify(body) }
    ),
  listJobs: (projectId?: string) =>
    apiFetch<{ jobs: JobInfo[] }>(
      `/api/jobs${projectId ? `?project_id=${encodeURIComponent(projectId)}` : ""}`
    ),
  getJob: (jobId: string) =>
    apiFetch<JobInfo>(`/api/jobs/${encodeURIComponent(jobId)}`),
  cancelJob: (jobId: string) =>
    apiFetch<{ job: JobInfo }>(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, {
      method: "POST",
    }),
};

export function formatDuration(sec?: number | null): string {
  if (!sec || !Number.isFinite(sec)) return "0:00";
  const total = Math.max(0, Math.round(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

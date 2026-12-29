/**
 * IndexedDB persistence for standalone browser projects (samples, cues, glossary,
 * series context, translations, checkpoints, bakeoff) + in-memory session video Files.
 */
import type { ProjectSettings, StoredProject } from "@/lib/types";

const DB_NAME = "daosub_standalone_db_v1";
const STORE_PROJECTS = "projects";

// In-memory map of projectId -> { file, objectUrl } for active browser session
const videoFiles = new Map<string, { file: File; url: string }>();

export function attachVideoFile(projectId: string, file: File): string {
  const prev = videoFiles.get(projectId);
  if (prev) URL.revokeObjectURL(prev.url);
  const url = URL.createObjectURL(file);
  videoFiles.set(projectId, { file, url });
  return url;
}

export function getAttachedVideo(projectId: string): { file: File; url: string } | null {
  return videoFiles.get(projectId) || null;
}

export function detachVideoFile(projectId: string) {
  const prev = videoFiles.get(projectId);
  if (prev) {
    URL.revokeObjectURL(prev.url);
    videoFiles.delete(projectId);
  }
}

export function defaultOcrWorkers(): number {
  if (typeof navigator === "undefined") return 2;
  const cores = navigator.hardwareConcurrency || 4;
  return Math.min(4, Math.max(2, Math.floor(cores / 2)));
}

export function defaultProjectSettings(title: string): ProjectSettings {
  return {
    title,
    model: "gemini",
    ocr_lang: "chi_sim",
    ocr_workers: defaultOcrWorkers(),
    crop_x: [0.0, 1.0],
    crop_y: [0.78, 1.0],
    min_conf: 0.35,
    sample_fps: 2.0,
    text_thresh: 195,
    change_thresh: 0.12,
    min_text_ratio: 0.002,
    no_gate: false,
    no_auto_context: false,
    base_glossary_project_id: "",
    remove: [],
  };
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
  });
}

export async function listStoredProjects(): Promise<StoredProject[]> {
  if (typeof window === "undefined") return [];
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, "readonly");
    const req = tx.objectStore(STORE_PROJECTS).getAll();
    req.onsuccess = () => {
      const items = (req.result as StoredProject[]) || [];
      items.sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getStoredProject(id: string): Promise<StoredProject | null> {
  if (typeof window === "undefined") return null;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, "readonly");
    const req = tx.objectStore(STORE_PROJECTS).get(id);
    req.onsuccess = () => resolve((req.result as StoredProject) || null);
    req.onerror = () => reject(req.error);
  });
}

export async function saveStoredProject(project: StoredProject): Promise<StoredProject> {
  project.updated_at = Date.now();
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, "readwrite");
    tx.objectStore(STORE_PROJECTS).put(project);
    tx.oncomplete = () => resolve(project);
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteStoredProject(id: string): Promise<void> {
  detachVideoFile(id);
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, "readwrite");
    tx.objectStore(STORE_PROJECTS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function makeProjectId(name: string): string {
  const slug =
    name
      .replace(/\.[^/.]+$/, "")
      .replace(/[^\w\-]+/g, "_")
      .slice(0, 32)
      .replace(/^_+|_+$/g, "") || "video";
  const rand = Math.random().toString(36).slice(2, 7);
  return `${slug}-${rand}`;
}

export function triggerDownload(filename: string, content: string, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatDuration(sec?: number | null): string {
  if (!sec || !Number.isFinite(sec)) return "0:00";
  const total = Math.max(0, Math.round(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

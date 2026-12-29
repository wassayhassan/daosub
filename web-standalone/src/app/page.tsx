"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  BookOpen,
  BookText,
  CheckCircle2,
  Cpu,
  Crop,
  Film,
  KeyRound,
  Loader2,
  Play,
  Plus,
  Scale,
  Subtitles,
  Trash2,
} from "lucide-react";
import { AbortError } from "@/engine/llm";
import { probeVideoElement } from "@/engine/ocr";
import {
  runFullPipeline,
  runStepBakeoff,
  runStepClean,
  runStepContext,
  runStepGlossary,
  runStepOcr,
  runStepTranslate,
} from "@/engine/pipeline";
import { getHydratedProfiles } from "@/engine/profiles";
import {
  attachVideoFile,
  deleteStoredProject,
  formatDuration,
  listStoredProjects,
  saveStoredProject,
} from "@/engine/store";
import type {
  EnvVarStatus,
  GlossaryEntry,
  JobState,
  ModelProfile,
  StoredProject,
} from "@/lib/types";
import { BakeoffTab } from "@/components/BakeoffTab";
import { ContextTab } from "@/components/ContextTab";
import { CropPreviewTab } from "@/components/CropPreviewTab";
import { GlossaryTab } from "@/components/GlossaryTab";
import { NewProjectModal } from "@/components/NewProjectModal";
import { PipelineTab } from "@/components/PipelineTab";
import { SettingsView } from "@/components/SettingsView";
import { SubtitlesTab } from "@/components/SubtitlesTab";

type StudioTab = "pipeline" | "crop" | "context" | "glossary" | "subtitles" | "bakeoff";

export default function StandaloneStudioPage() {
  const [view, setView] = useState<"studio" | "settings">("studio");
  const [tab, setTab] = useState<StudioTab>("pipeline");

  const [profiles, setProfiles] = useState<ModelProfile[]>([]);
  const [envVars, setEnvVars] = useState<EnvVarStatus[]>([]);
  const [projects, setProjects] = useState<StoredProject[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const [activeJob, setActiveJob] = useState<JobState | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const refreshProfiles = useCallback(() => {
    const res = getHydratedProfiles();
    setProfiles(res.profiles);
    setEnvVars(res.envVars);
  }, []);

  const refreshProjects = useCallback(async () => {
    const list = await listStoredProjects();
    setProjects(list);
    setSelectedId((prev) => {
      if (prev && list.some((p) => p.id === prev)) return prev;
      return list[0]?.id || null;
    });
    setLoading(false);
  }, []);

  useEffect(() => {
    refreshProfiles();
    refreshProjects();
  }, [refreshProfiles, refreshProjects]);

  const currentProject = projects.find((p) => p.id === selectedId) || null;

  const updateProjectInState = useCallback((updated: StoredProject) => {
    setProjects((prev) => {
      const exists = prev.some((p) => p.id === updated.id);
      const next = exists
        ? prev.map((p) => (p.id === updated.id ? { ...updated } : p))
        : [{ ...updated }, ...prev];
      return next.sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
    });
  }, []);

  async function runManagedJob(
    project: StoredProject,
    command: string,
    stepTotal: number,
    runner: (helpers: {
      onLog: (line: string) => void;
      onStep: (idx: number, total: number, label: string) => void;
      onProgress: (pct: number | null) => void;
      onProjectUpdated: (p: StoredProject) => void;
      signal: AbortSignal;
    }) => Promise<StoredProject>
  ) {
    if (abortRef.current) return;
    const ac = new AbortController();
    abortRef.current = ac;
    setTab("pipeline");

    const jobId = Math.random().toString(36).slice(2, 10);
    setActiveJob({
      id: jobId,
      project_id: project.id,
      command,
      status: "running",
      step_index: 1,
      step_total: stepTotal,
      current_step: command,
      progress: null,
      logs: [],
    });

    const onLog = (line: string) => {
      setActiveJob((prev) =>
        prev && prev.id === jobId
          ? { ...prev, logs: [...prev.logs.slice(-1500), line] }
          : prev
      );
    };
    const onStep = (idx: number, total: number, label: string) => {
      setActiveJob((prev) =>
        prev && prev.id === jobId
          ? { ...prev, step_index: idx, step_total: total, current_step: label, progress: null }
          : prev
      );
    };
    const onProgress = (pct: number | null) => {
      setActiveJob((prev) => (prev && prev.id === jobId ? { ...prev, progress: pct } : prev));
    };

    try {
      await runner({
        onLog,
        onStep,
        onProgress,
        onProjectUpdated: updateProjectInState,
        signal: ac.signal,
      });
      setActiveJob((prev) =>
        prev && prev.id === jobId
          ? { ...prev, status: "completed", progress: 100, step_index: prev.step_total }
          : prev
      );
    } catch (err) {
      if (err instanceof AbortError || ac.signal.aborted) {
        onLog("[stopped] Cancelled by user — all completed progress is saved in your browser.");
        setActiveJob((prev) => (prev && prev.id === jobId ? { ...prev, status: "cancelled" } : prev));
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        onLog(`[error] ${msg}`);
        setActiveJob((prev) =>
          prev && prev.id === jobId ? { ...prev, status: "failed", error: msg } : prev
        );
      }
    } finally {
      abortRef.current = null;
    }
  }

  function handleStopJob() {
    abortRef.current?.abort();
  }

  async function handleReattachVideo(file: File) {
    if (!currentProject) return;
    const url = attachVideoFile(currentProject.id, file);
    const meta = await probeVideoElement(file, url);
    const updated: StoredProject = { ...currentProject, videoMeta: meta };
    await saveStoredProject(updated);
    updateProjectInState(updated);
  }

  async function handleDeleteProject(id: string) {
    if (!window.confirm("Delete this project from browser storage?")) return;
    await deleteStoredProject(id);
    await refreshProjects();
  }

  const readyCount = profiles.filter((p) => p.ready).length;
  const isRunning = activeJob?.status === "running";

  const tabs: Array<{ id: StudioTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: "pipeline", label: "Pipeline", icon: <Play className="h-3.5 w-3.5" /> },
    { id: "crop", label: "Crop Preview", icon: <Crop className="h-3.5 w-3.5" /> },
    { id: "context", label: "Series Brief", icon: <BookOpen className="h-3.5 w-3.5" /> },
    {
      id: "glossary",
      label: "Glossary",
      icon: <BookText className="h-3.5 w-3.5" />,
      badge: currentProject?.glossary.length || undefined,
    },
    {
      id: "subtitles",
      label: "Subtitles & Export",
      icon: <Subtitles className="h-3.5 w-3.5" />,
      badge: currentProject?.cues.length || undefined,
    },
    { id: "bakeoff", label: "Bakeoff", icon: <Scale className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="min-h-screen flex bg-obsidian-950 text-zinc-100">
      {/* Sidebar */}
      <aside className="w-72 shrink-0 border-r border-obsidian-800 bg-obsidian-900/90 flex flex-col">
        <div className="px-4 py-4 border-b border-obsidian-800 flex items-center gap-2.5">
          <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-jade-500/25 to-amberink-500/20 border border-jade-500/40 flex items-center justify-center font-serif text-lg font-bold text-jade-300 shadow-inner">
            道
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight text-zinc-100">daosub Studio</div>
            <div className="text-[11px] text-jade-400/90 flex items-center gap-1">
              <Cpu className="h-3 w-3" /> In-Browser · Zero Install
            </div>
          </div>
        </div>

        <div className="p-3 border-b border-obsidian-800">
          <button
            onClick={() => setModalOpen(true)}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-jade-500 px-3 py-2 text-xs font-semibold text-obsidian-950 hover:bg-jade-400 transition shadow-sm"
          >
            <Plus className="h-4 w-4" />
            New Video Project
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          <div className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Browser Projects ({projects.length})
          </div>

          {loading ? (
            <div className="p-4 text-center text-xs text-zinc-500">
              <Loader2 className="h-4 w-4 animate-spin mx-auto mb-1" />
              Loading IndexedDB...
            </div>
          ) : projects.length === 0 ? (
            <div className="rounded-lg border border-dashed border-obsidian-700 p-4 text-center text-xs text-zinc-500">
              No projects yet. Select a video file or import a Chinese SRT to start immediately.
            </div>
          ) : (
            projects.map((p) => {
              const isSelected = view === "studio" && selectedId === p.id;
              const isThisRunning = isRunning && activeJob?.project_id === p.id;
              const hasTrans = Object.values(p.translations).some(
                (t) => p.cues.length > 0 && t.missing.length === 0
              );
              return (
                <button
                  key={p.id}
                  onClick={() => {
                    setSelectedId(p.id);
                    setView("studio");
                  }}
                  className={`w-full text-left rounded-lg px-3 py-2.5 transition border ${
                    isSelected
                      ? "bg-obsidian-800 border-jade-500/40 text-zinc-100"
                      : "border-transparent hover:bg-obsidian-850 text-zinc-300"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium truncate">{p.title}</span>
                    {isThisRunning ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-jade-400 shrink-0" />
                    ) : hasTrans ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-jade-400 shrink-0" />
                    ) : null}
                  </div>
                  <div className="mt-1 flex items-center gap-2 font-mono text-[10px] text-zinc-500">
                    {p.videoMeta ? <span>{formatDuration(p.videoMeta.duration)}</span> : <span>SRT</span>}
                    {p.cues.length > 0 && <span>· {p.cues.length} cues</span>}
                  </div>
                  <div className="mt-2 grid grid-cols-5 gap-1">
                    {[
                      p.cues.length > 0,
                      Boolean(p.cuesRaw),
                      Boolean(p.seriesContext.trim()),
                      p.glossary.length > 0,
                      hasTrans,
                    ].map((done, i) => (
                      <div
                        key={i}
                        className={`h-1 rounded-full ${done ? "bg-jade-500" : "bg-obsidian-700"}`}
                      />
                    ))}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="p-3 border-t border-obsidian-800">
          <button
            onClick={() => setView("settings")}
            className={`w-full flex items-center justify-between rounded-lg px-3 py-2 text-xs font-medium transition border ${
              view === "settings"
                ? "bg-obsidian-800 border-amberink-500/40 text-amberink-300"
                : "border-transparent text-zinc-300 hover:bg-obsidian-850"
            }`}
          >
            <span className="flex items-center gap-2">
              <KeyRound className="h-3.5 w-3.5 text-amberink-400" />
              Models & API Keys
            </span>
            <span className="font-mono text-[10px] rounded bg-obsidian-950 px-1.5 py-0.5 text-zinc-400">
              {readyCount}/{profiles.length}
            </span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0 flex flex-col">
        {view === "settings" ? (
          <div className="p-6 overflow-y-auto flex-1">
            <SettingsView
              profiles={profiles}
              envVars={envVars}
              onRefreshProfiles={refreshProfiles}
            />
          </div>
        ) : !currentProject ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <div className="h-16 w-16 rounded-2xl bg-gradient-to-br from-jade-500/20 to-amberink-500/15 border border-jade-500/30 flex items-center justify-center font-serif text-3xl font-bold text-jade-300 mb-4">
              道
            </div>
            <h1 className="text-xl font-bold text-zinc-100">daosub Studio — Browser Edition</h1>
            <p className="text-sm text-zinc-400 max-w-md mt-2">
              Zero installs, zero server uploads. OCR, ad cleaning, glossary locking, and English
              subtitle generation run right on your PC the moment the page loads.
            </p>
            <div className="mt-6 flex items-center gap-3">
              <button
                onClick={() => setModalOpen(true)}
                className="inline-flex items-center gap-2 rounded-lg bg-jade-500 px-4 py-2.5 text-sm font-semibold text-obsidian-950 hover:bg-jade-400"
              >
                <Plus className="h-4 w-4" />
                Select Video File
              </button>
              <button
                onClick={() => setView("settings")}
                className="inline-flex items-center gap-2 rounded-lg border border-obsidian-700 bg-obsidian-900 px-4 py-2.5 text-sm font-medium text-zinc-200 hover:bg-obsidian-800"
              >
                <KeyRound className="h-4 w-4 text-amberink-400" />
                Add API Key
              </button>
            </div>
          </div>
        ) : (
          <>
            <header className="border-b border-obsidian-800 bg-obsidian-900/60 px-6 pt-5">
              <div className="flex flex-wrap items-start justify-between gap-4 pb-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5">
                    <h1 className="text-lg font-bold text-zinc-100 truncate">
                      {currentProject.title}
                    </h1>
                    <span className="rounded-md bg-obsidian-950 border border-obsidian-700 px-2 py-0.5 font-mono text-[11px] text-zinc-400">
                      IndexedDB · Local
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-zinc-400">
                    {currentProject.videoMeta && (
                      <span className="inline-flex items-center gap-1.5 font-mono text-[11px]">
                        <Film className="h-3.5 w-3.5 text-jade-400" />
                        {currentProject.videoMeta.width}×{currentProject.videoMeta.height} ·{" "}
                        {formatDuration(currentProject.videoMeta.duration)}
                      </span>
                    )}
                    {currentProject.timing.total_seconds > 0 && (
                      <span className="font-mono text-[11px] text-zinc-500">
                        · Total run time: {formatDuration(currentProject.timing.total_seconds)}
                      </span>
                    )}
                  </div>
                </div>

                <button
                  onClick={() => handleDeleteProject(currentProject.id)}
                  title="Delete project"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-obsidian-700 bg-obsidian-900 px-2.5 py-1.5 text-xs text-zinc-400 hover:border-red-500/40 hover:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>

              <nav className="flex items-center gap-1 overflow-x-auto -mb-px">
                {tabs.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setTab(t.id)}
                    className={`inline-flex items-center gap-2 border-b-2 px-3.5 py-2.5 text-xs font-medium whitespace-nowrap transition ${
                      tab === t.id
                        ? "border-jade-400 text-jade-300"
                        : "border-transparent text-zinc-400 hover:text-zinc-200 hover:border-obsidian-600"
                    }`}
                  >
                    {t.icon}
                    {t.label}
                    {t.badge !== undefined && (
                      <span className="rounded-full bg-obsidian-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                        {t.badge}
                      </span>
                    )}
                  </button>
                ))}
              </nav>
            </header>

            <div className="p-6 overflow-y-auto flex-1">
              {tab === "pipeline" && (
                <PipelineTab
                  project={currentProject}
                  allProjects={projects}
                  profiles={profiles}
                  activeJob={
                    activeJob && activeJob.project_id === currentProject.id ? activeJob : null
                  }
                  onRunAll={(proj, opts) =>
                    runManagedJob(proj, "run", 5, (h) =>
                      runFullPipeline({ ...proj }, opts, h)
                    )
                  }
                  onRunStep={(proj, step, model) =>
                    runManagedJob(proj, step, 1, (h) => {
                      const copy = { ...proj };
                      if (step === "ocr") return runStepOcr(copy, h);
                      if (step === "clean") return runStepClean(copy, h);
                      if (step === "context") return runStepContext(copy, { model, force: true }, h);
                      if (step === "glossary") return runStepGlossary(copy, { model }, h);
                      return runStepTranslate(copy, { model }, h);
                    })
                  }
                  onStopJob={handleStopJob}
                  onReattachVideo={handleReattachVideo}
                  onProjectSaved={updateProjectInState}
                  onOpenSettings={() => setView("settings")}
                />
              )}
              {tab === "crop" && (
                <CropPreviewTab
                  project={currentProject}
                  onProjectSaved={updateProjectInState}
                  onReattachVideo={handleReattachVideo}
                />
              )}
              {tab === "context" && (
                <ContextTab
                  project={currentProject}
                  profiles={profiles}
                  isRunning={isRunning}
                  onGenerateBrief={(model) =>
                    runManagedJob(currentProject, "context", 1, (h) =>
                      runStepContext({ ...currentProject }, { model, force: true }, h)
                    )
                  }
                  onProjectSaved={updateProjectInState}
                />
              )}
              {tab === "glossary" && (
                <GlossaryTab
                  project={currentProject}
                  allProjects={projects}
                  profiles={profiles}
                  isRunning={isRunning}
                  onDiscoverGlossary={(model, baseGlossary?: GlossaryEntry[]) =>
                    runManagedJob(currentProject, "glossary", 1, (h) =>
                      runStepGlossary({ ...currentProject }, { model, baseGlossary }, h)
                    )
                  }
                  onProjectSaved={updateProjectInState}
                />
              )}
              {tab === "subtitles" && (
                <SubtitlesTab
                  project={currentProject}
                  onProjectSaved={updateProjectInState}
                />
              )}
              {tab === "bakeoff" && (
                <BakeoffTab
                  project={currentProject}
                  profiles={profiles}
                  isRunning={isRunning}
                  onRunBakeoff={(models, start, count) =>
                    runManagedJob(currentProject, "bakeoff", 1, (h) =>
                      runStepBakeoff({ ...currentProject }, { models, start, count }, h)
                    )
                  }
                />
              )}
            </div>
          </>
        )}
      </main>

      <NewProjectModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onCreated={(proj) => {
          updateProjectInState(proj);
          setSelectedId(proj.id);
          setView("studio");
          setTab(proj.videoMeta ? "crop" : "pipeline");
        }}
      />
    </div>
  );
}

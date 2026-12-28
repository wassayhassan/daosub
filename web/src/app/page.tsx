"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  BookOpen,
  BookText,
  CheckCircle2,
  Crop,
  Film,
  KeyRound,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Scale,
  Subtitles,
  Trash2,
} from "lucide-react";
import { api, formatDuration } from "@/lib/api";
import type {
  EnvVarStatus,
  JobInfo,
  ModelProfile,
  ProjectSummary,
  ReusableGlossary,
  SystemInfo,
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

export default function DaosubStudioPage() {
  const [view, setView] = useState<"studio" | "settings">("studio");
  const [tab, setTab] = useState<StudioTab>("pipeline");

  const [system, setSystem] = useState<SystemInfo | null>(null);
  const [profiles, setProfiles] = useState<ModelProfile[]>([]);
  const [envVars, setEnvVars] = useState<EnvVarStatus[]>([]);
  const [glossaries, setGlossaries] = useState<ReusableGlossary[]>([]);

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [projectDetail, setProjectDetail] = useState<ProjectSummary | null>(null);
  const [activeJob, setActiveJob] = useState<JobInfo | null>(null);

  const [loading, setLoading] = useState(true);
  const [backendError, setBackendError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const refreshGlobal = useCallback(async () => {
    try {
      const [sys, prof, proj, gl] = await Promise.all([
        api.getSystem(),
        api.getProfiles(),
        api.listProjects(),
        api.getReusableGlossaries(),
      ]);
      setSystem(sys);
      setProfiles(prof.profiles);
      setEnvVars(prof.env_vars);
      setProjects(proj.projects);
      setGlossaries(gl.glossaries);
      setBackendError(null);
      setSelectedId((prev) => {
        if (prev && proj.projects.some((p) => p.id === prev)) return prev;
        return proj.projects[0]?.id || null;
      });
    } catch (err) {
      setBackendError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshProject = useCallback(async (id: string) => {
    try {
      const detail = await api.getProject(id);
      setProjectDetail(detail);
      if (detail.active_job) {
        setActiveJob(detail.active_job);
      } else if (detail.recent_jobs && detail.recent_jobs.length > 0) {
        setActiveJob((prev) => (prev && prev.project_id === id ? prev : detail.recent_jobs![0]));
      } else {
        setActiveJob(null);
      }
      // Also update summary in sidebar
      setProjects((prev) =>
        prev.map((p) => (p.id === id ? { ...p, ...detail } : p))
      );
    } catch (err) {
      setBackendError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    refreshGlobal();
  }, [refreshGlobal]);

  useEffect(() => {
    if (selectedId) {
      refreshProject(selectedId);
    } else {
      setProjectDetail(null);
      setActiveJob(null);
    }
  }, [selectedId, refreshProject]);

  function handleJobStarted(job: JobInfo) {
    setActiveJob(job);
    setTab("pipeline");
  }

  async function handleDeleteProject(id: string) {
    if (!window.confirm(`Delete project folder "${id}" and all its work files?`)) return;
    await api.deleteProject(id);
    if (selectedId === id) {
      setSelectedId(null);
      setProjectDetail(null);
    }
    await refreshGlobal();
  }

  const tabs: Array<{ id: StudioTab; label: string; icon: React.ReactNode; badge?: string | number }> = [
    { id: "pipeline", label: "Pipeline", icon: <Play className="h-3.5 w-3.5" /> },
    { id: "crop", label: "Crop Preview", icon: <Crop className="h-3.5 w-3.5" /> },
    { id: "context", label: "Series Brief", icon: <BookOpen className="h-3.5 w-3.5" /> },
    {
      id: "glossary",
      label: "Glossary",
      icon: <BookText className="h-3.5 w-3.5" />,
      badge: projectDetail?.stats.glossary_count || undefined,
    },
    {
      id: "subtitles",
      label: "Subtitles & Export",
      icon: <Subtitles className="h-3.5 w-3.5" />,
      badge: projectDetail?.stats.cue_count || undefined,
    },
    { id: "bakeoff", label: "Bakeoff", icon: <Scale className="h-3.5 w-3.5" /> },
  ];

  const readyProfilesCount = profiles.filter((p) => p.ready).length;

  return (
    <div className="min-h-screen flex bg-obsidian-950 text-zinc-100">
      {/* Left Studio Sidebar */}
      <aside className="w-72 shrink-0 border-r border-obsidian-800 bg-obsidian-900/90 flex flex-col">
        {/* Brand */}
        <div className="px-4 py-4 border-b border-obsidian-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-jade-500/25 to-amberink-500/20 border border-jade-500/40 flex items-center justify-center font-serif text-lg font-bold text-jade-300 shadow-inner">
              道
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight text-zinc-100">daosub Studio</div>
              <div className="text-[11px] text-zinc-500">
                {system?.default_engine === "vision" ? "Apple Vision" : "RapidOCR"} · Web
              </div>
            </div>
          </div>
          <button
            onClick={refreshGlobal}
            title="Refresh workspace"
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-obsidian-800 hover:text-zinc-200"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* New Project CTA */}
        <div className="p-3 border-b border-obsidian-800">
          <button
            onClick={() => setModalOpen(true)}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-jade-500 px-3 py-2 text-xs font-semibold text-obsidian-950 hover:bg-jade-400 transition shadow-sm"
          >
            <Plus className="h-4 w-4" />
            New Video Project
          </button>
        </div>

        {/* Projects List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          <div className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500 flex items-center justify-between">
            <span>Work Folder ({projects.length})</span>
          </div>

          {loading ? (
            <div className="p-4 text-center text-xs text-zinc-500">
              <Loader2 className="h-4 w-4 animate-spin mx-auto mb-1" />
              Connecting...
            </div>
          ) : projects.length === 0 ? (
            <div className="rounded-lg border border-dashed border-obsidian-700 p-4 text-center text-xs text-zinc-500">
              No projects yet. Click <strong>New Video Project</strong> to begin.
            </div>
          ) : (
            projects.map((p) => {
              const isSelected = view === "studio" && selectedId === p.id;
              const isJobActive =
                p.active_job &&
                (p.active_job.status === "running" || p.active_job.status === "queued");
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
                    <span className="text-xs font-medium truncate">{p.title || p.id}</span>
                    {isJobActive ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-jade-400 shrink-0" />
                    ) : p.steps.translate ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-jade-400 shrink-0" />
                    ) : null}
                  </div>
                  <div className="mt-1 flex items-center gap-2 font-mono text-[10px] text-zinc-500">
                    <span className="truncate">{p.id}</span>
                    {p.stats.cue_count > 0 && <span>· {p.stats.cue_count} cues</span>}
                  </div>
                  {/* Tiny 6-step progress strip */}
                  <div className="mt-2 grid grid-cols-6 gap-1">
                    {[
                      p.steps.ocr,
                      p.steps.clean,
                      p.steps.brief,
                      p.steps.glossary,
                      p.steps.translate,
                      p.steps.mux,
                    ].map((done, i) => (
                      <div
                        key={i}
                        className={`h-1 rounded-full ${
                          done ? "bg-jade-500" : "bg-obsidian-700"
                        }`}
                      />
                    ))}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Bottom Nav: Models & Keys */}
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
              {readyProfilesCount}/{profiles.length}
            </span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 flex flex-col">
        {backendError && (
          <div className="bg-red-500/15 border-b border-red-500/30 px-6 py-2.5 text-xs text-red-300 flex items-center justify-between">
            <span>
              Backend API unreachable: <strong>{backendError}</strong> — make sure{" "}
              <code className="font-mono">python subtrans.py web</code> is running on port 8000.
            </span>
            <button onClick={refreshGlobal} className="underline hover:text-red-200">
              Retry
            </button>
          </div>
        )}

        {view === "settings" ? (
          <div className="p-6 overflow-y-auto flex-1">
            <SettingsView
              system={system}
              profiles={profiles}
              envVars={envVars}
              onRefreshProfiles={refreshGlobal}
            />
          </div>
        ) : !projectDetail ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <div className="h-16 w-16 rounded-2xl bg-gradient-to-br from-jade-500/20 to-amberink-500/15 border border-jade-500/30 flex items-center justify-center font-serif text-3xl font-bold text-jade-300 mb-4">
              道
            </div>
            <h1 className="text-xl font-bold text-zinc-100">Welcome to daosub Studio</h1>
            <p className="text-sm text-zinc-400 max-w-md mt-2">
              Turn burned-in Chinese subtitles into glossary-locked, context-aware English{" "}
              <code className="font-mono text-zinc-200">.srt</code> tracks and soft-subbed{" "}
              <code className="font-mono text-zinc-200">.mkv</code> videos.
            </p>
            <div className="mt-6 flex items-center gap-3">
              <button
                onClick={() => setModalOpen(true)}
                className="inline-flex items-center gap-2 rounded-lg bg-jade-500 px-4 py-2.5 text-sm font-semibold text-obsidian-950 hover:bg-jade-400"
              >
                <Plus className="h-4 w-4" />
                Start First Project
              </button>
              <button
                onClick={() => setView("settings")}
                className="inline-flex items-center gap-2 rounded-lg border border-obsidian-700 bg-obsidian-900 px-4 py-2.5 text-sm font-medium text-zinc-200 hover:bg-obsidian-800"
              >
                <KeyRound className="h-4 w-4 text-amberink-400" />
                Configure API Keys
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Project Top Header */}
            <header className="border-b border-obsidian-800 bg-obsidian-900/60 px-6 pt-5">
              <div className="flex flex-wrap items-start justify-between gap-4 pb-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5">
                    <h1 className="text-lg font-bold text-zinc-100 truncate">
                      {projectDetail.title || projectDetail.id}
                    </h1>
                    <span className="rounded-md bg-obsidian-950 border border-obsidian-700 px-2 py-0.5 font-mono text-[11px] text-zinc-400">
                      work/{projectDetail.id}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-zinc-400">
                    {projectDetail.video ? (
                      <span className="inline-flex items-center gap-1.5 font-mono text-[11px]">
                        <Film className="h-3.5 w-3.5 text-jade-400" />
                        {projectDetail.video.width}×{projectDetail.video.height} ·{" "}
                        {formatDuration(projectDetail.video.duration)} ·{" "}
                        {projectDetail.video.fps} fps
                      </span>
                    ) : (
                      <span className="text-amber-400/90">Video not downloaded yet</span>
                    )}
                    {projectDetail.timing?.total_seconds ? (
                      <span className="font-mono text-[11px] text-zinc-500">
                        · Cumulative run time: {formatDuration(projectDetail.timing.total_seconds)}
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => refreshProject(projectDetail.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-obsidian-700 bg-obsidian-900 px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-obsidian-800"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Refresh
                  </button>
                  <button
                    onClick={() => handleDeleteProject(projectDetail.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-obsidian-700 bg-obsidian-900 px-2.5 py-1.5 text-xs text-zinc-400 hover:border-red-500/40 hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Tabs Bar */}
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

            {/* Active Tab Body */}
            <div className="p-6 overflow-y-auto flex-1">
              {tab === "pipeline" && (
                <PipelineTab
                  project={projectDetail}
                  profiles={profiles}
                  glossaries={glossaries}
                  system={system}
                  activeJob={activeJob}
                  onJobStarted={handleJobStarted}
                  onRefreshProject={() => {
                    refreshProject(projectDetail.id);
                    refreshGlobal();
                  }}
                  onOpenSettings={() => setView("settings")}
                />
              )}
              {tab === "crop" && (
                <CropPreviewTab
                  project={projectDetail}
                  system={system}
                  onSettingsSaved={() => refreshProject(projectDetail.id)}
                />
              )}
              {tab === "context" && (
                <ContextTab
                  project={projectDetail}
                  profiles={profiles}
                  onJobStarted={handleJobStarted}
                  onRefreshProject={() => refreshProject(projectDetail.id)}
                />
              )}
              {tab === "glossary" && (
                <GlossaryTab
                  project={projectDetail}
                  profiles={profiles}
                  glossaries={glossaries}
                  onJobStarted={handleJobStarted}
                  onRefreshProject={() => {
                    refreshProject(projectDetail.id);
                    refreshGlobal();
                  }}
                />
              )}
              {tab === "subtitles" && (
                <SubtitlesTab
                  project={projectDetail}
                  onJobStarted={handleJobStarted}
                  onRefreshProject={() => refreshProject(projectDetail.id)}
                />
              )}
              {tab === "bakeoff" && (
                <BakeoffTab
                  project={projectDetail}
                  profiles={profiles}
                  onJobStarted={handleJobStarted}
                />
              )}
            </div>
          </>
        )}
      </main>

      <NewProjectModal
        open={modalOpen}
        system={system}
        onClose={() => setModalOpen(false)}
        onCreated={(proj, job) => {
          setSelectedId(proj.id);
          setView("studio");
          if (job) {
            setActiveJob(job);
            setTab("pipeline");
          }
          refreshGlobal();
        }}
      />
    </div>
  );
}

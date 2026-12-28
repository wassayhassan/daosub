"use client";

import React, { useEffect, useState } from "react";
import { Download, Loader2, Scale } from "lucide-react";
import { api } from "@/lib/api";
import type { BakeoffData, JobInfo, ModelProfile, ProjectSummary } from "@/lib/types";

interface Props {
  project: ProjectSummary;
  profiles: ModelProfile[];
  onJobStarted: (job: JobInfo) => void;
}

export function BakeoffTab({ project, profiles, onJobStarted }: Props) {
  const [data, setData] = useState<BakeoffData | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string[]>(() =>
    profiles.filter((p) => p.ready).slice(0, 2).map((p) => p.name)
  );
  const [startIdx, setStartIdx] = useState(0);
  const [count, setCount] = useState(60);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const res = await api.getBakeoff(project.id);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [project.id, project.has_bakeoff]);

  function toggleModel(name: string) {
    setSelected((prev) =>
      prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]
    );
  }

  async function handleRunBakeoff() {
    if (selected.length < 2) {
      setError("Select at least 2 model profiles to compare.");
      return;
    }
    setRunning(true);
    setError(null);
    try {
      const res = await api.runStep(project.id, "bakeoff", {
        models: selected,
        start: startIdx,
        count,
      });
      onJobStarted(res.job);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
              <Scale className="h-4 w-4 text-amberink-400" />
              Model Bakeoff Comparison
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Translate the same subtitle slice with multiple profiles and compare quality & glossary adherence side by side.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {data?.exists && (
              <a
                href={api.downloadUrl(project.id, "bakeoff.md")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-obsidian-700 bg-obsidian-850 px-3 py-1.5 text-xs text-zinc-200 hover:border-jade-500/50"
              >
                <Download className="h-3.5 w-3.5" />
                bakeoff.md
              </a>
            )}
            <button
              type="button"
              onClick={handleRunBakeoff}
              disabled={running || !project.steps.cues || selected.length < 2}
              className="inline-flex items-center gap-1.5 rounded-lg bg-jade-500 px-3.5 py-1.5 text-xs font-semibold text-obsidian-950 hover:bg-jade-400 disabled:opacity-40"
            >
              {running ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Scale className="h-3.5 w-3.5" />
              )}
              Run Bakeoff ({selected.length} models)
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {profiles.map((p) => {
            const active = selected.includes(p.name);
            return (
              <button
                key={p.name}
                type="button"
                onClick={() => toggleModel(p.name)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  active
                    ? "border-jade-500/50 bg-jade-500/15 text-jade-300"
                    : "border-obsidian-700 bg-obsidian-950 text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {p.name}
                {!p.ready && <span className="ml-1 text-[10px] text-amber-400">(no key)</span>}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="flex items-center gap-2 text-zinc-400">
            Start cue index:
            <input
              type="number"
              min={0}
              value={startIdx}
              onChange={(e) => setStartIdx(Math.max(0, Number(e.target.value)))}
              className="w-20 rounded-md border border-obsidian-700 bg-obsidian-950 px-2 py-1 font-mono text-zinc-100"
            />
          </label>
          <label className="flex items-center gap-2 text-zinc-400">
            Cue count:
            <input
              type="number"
              min={10}
              max={300}
              value={count}
              onChange={(e) => setCount(Math.max(10, Number(e.target.value)))}
              className="w-20 rounded-md border border-obsidian-700 bg-obsidian-950 px-2 py-1 font-mono text-zinc-100"
            />
          </label>
        </div>

        {error && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {error}
          </div>
        )}
      </div>

      {loading ? (
        <div className="p-8 text-center text-xs text-zinc-500">Loading bakeoff results...</div>
      ) : !data?.exists ? (
        <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-10 text-center text-xs text-zinc-500">
          No bakeoff comparison yet. Pick 2 or more profiles above and run a slice comparison.
        </div>
      ) : (
        <div className="space-y-4">
          {/* Scoreboard */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {data.stats.map((s) => (
              <div
                key={s.model}
                className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-3.5"
              >
                <div className="font-mono text-sm font-semibold text-jade-300">{s.model}</div>
                <div className="mt-2 grid grid-cols-2 gap-y-1 text-xs">
                  <span className="text-zinc-500">Time:</span>
                  <span className="font-mono text-right text-zinc-200">{s.time_s}s</span>
                  <span className="text-zinc-500">Missing:</span>
                  <span className="font-mono text-right text-zinc-200">{s.missing}</span>
                  <span className="text-zinc-500">Flagged [?]:</span>
                  <span className="font-mono text-right text-zinc-200">{s.flagged}</span>
                  <span className="text-zinc-500">Glossary:</span>
                  <span className="font-mono text-right text-amberink-300">{s.glossary_hits}</span>
                </div>
              </div>
            ))}
          </div>

          {/* Side-by-side Matrix */}
          <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 overflow-hidden">
            <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-obsidian-850 border-b border-obsidian-700 text-[11px] uppercase tracking-wider text-zinc-400">
                  <tr>
                    <th className="px-3 py-2.5 w-12">#</th>
                    <th className="px-3 py-2.5 min-w-[200px]">Chinese</th>
                    {data.models.map((m) => (
                      <th key={m} className="px-3 py-2.5 min-w-[240px] text-jade-300">
                        {m}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-obsidian-800 text-xs">
                  {data.rows.map((r) => (
                    <tr key={String(r.id)} className="hover:bg-obsidian-850/60">
                      <td className="px-3 py-2 font-mono text-zinc-500 align-top">{r.id}</td>
                      <td className="px-3 py-2 text-zinc-200 align-top">{r.zh}</td>
                      {data.models.map((m) => (
                        <td key={m} className="px-3 py-2 text-zinc-100 align-top leading-relaxed">
                          {r.translations[m] || <span className="text-zinc-600">—</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

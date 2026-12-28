"use client";

import React, { useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, Square, Terminal, XCircle } from "lucide-react";
import { api } from "@/lib/api";
import type { JobInfo } from "@/lib/types";

interface Props {
  job: JobInfo | null;
  onJobChange?: (job: JobInfo) => void;
  onJobFinished?: (job: JobInfo) => void;
}

export function JobConsole({ job, onJobChange, onJobFinished }: Props) {
  const [liveJob, setLiveJob] = useState<JobInfo | null>(job);
  const [logs, setLogs] = useState<string[]>(job?.logs || []);
  const [autoScroll, setAutoScroll] = useState(true);
  const [stopping, setStopping] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setLiveJob(job);
    setLogs(job?.logs || []);
    setStopping(false);
  }, [job?.id]);

  useEffect(() => {
    if (!job?.id) return;
    const seen = new Set<number>();
    const es = new EventSource(`/api/jobs/${encodeURIComponent(job.id)}/events`);

    es.addEventListener("status", (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as JobInfo;
        setLiveJob(data);
        onJobChange?.(data);
      } catch {}
    });

    es.addEventListener("log", (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as {
          line: string;
          index: number;
        };
        if (seen.has(payload.index)) return;
        seen.add(payload.index);
        setLogs((prev) => {
          const next = [...prev, payload.line];
          return next.length > 2000 ? next.slice(-1500) : next;
        });
      } catch {}
    });

    es.addEventListener("done", (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as JobInfo;
        setLiveJob(data);
        onJobChange?.(data);
        onJobFinished?.(data);
      } catch {}
      es.close();
    });

    es.onerror = () => {
      // EventSource closes automatically when done or failed
    };

    return () => es.close();
  }, [job?.id]);

  useEffect(() => {
    if (autoScroll) {
      endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [logs.length, autoScroll]);

  if (!liveJob) return null;

  const isRunning = liveJob.status === "running" || liveJob.status === "queued";

  async function handleStop() {
    if (!liveJob) return;
    setStopping(true);
    try {
      const res = await api.cancelJob(liveJob.id);
      setLiveJob(res.job);
    } finally {
      setStopping(false);
    }
  }

  function colorizeLine(line: string): string {
    if (/STEP\s+\d\/\d:/i.test(line)) return "text-amberink-300 font-semibold";
    if (/WARNING|! \d+ lines/i.test(line)) return "text-amber-400";
    if (/error|failed|refused|quota|cannot|not found/i.test(line)) return "text-red-400";
    if (/reply received|wrote |PASS|Done\.|all good/i.test(line)) return "text-jade-300";
    if (/request #\d+:|still waiting/i.test(line)) return "text-sky-300";
    return "text-zinc-300";
  }

  return (
    <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-obsidian-700 bg-obsidian-850 px-4 py-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          {isRunning ? (
            <Loader2 className="h-4 w-4 animate-spin text-jade-400 shrink-0" />
          ) : liveJob.status === "completed" ? (
            <CheckCircle2 className="h-4 w-4 text-jade-400 shrink-0" />
          ) : (
            <XCircle className="h-4 w-4 text-red-400 shrink-0" />
          )}
          <Terminal className="h-3.5 w-3.5 text-zinc-500 shrink-0" />
          <span className="font-mono text-xs font-semibold text-zinc-100 uppercase">
            {liveJob.command}
          </span>
          {liveJob.step_total > 1 && (
            <span className="rounded-full bg-jade-500/15 border border-jade-500/30 px-2 py-0.5 text-[11px] font-medium text-jade-300">
              Step {liveJob.step_index}/{liveJob.step_total}
              {liveJob.current_step ? ` · ${liveJob.current_step}` : ""}
            </span>
          )}
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
              isRunning
                ? "bg-sky-500/15 text-sky-300"
                : liveJob.status === "completed"
                  ? "bg-jade-500/15 text-jade-300"
                  : liveJob.status === "cancelled"
                    ? "bg-amber-500/15 text-amber-300"
                    : "bg-red-500/15 text-red-300"
            }`}
          >
            {liveJob.status}
          </span>
        </div>

        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer">
            <input
              type="checkbox"
              checked={autoScroll}
              onChange={(e) => setAutoScroll(e.target.checked)}
              className="rounded border-obsidian-600 bg-obsidian-950 text-jade-500"
            />
            Auto-scroll
          </label>
          {isRunning && (
            <button
              onClick={handleStop}
              disabled={stopping}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/15 px-2.5 py-1 text-xs font-medium text-red-300 hover:bg-red-500/25 disabled:opacity-50"
            >
              <Square className="h-3 w-3 fill-current" />
              {stopping ? "Stopping..." : "Stop (Keep Progress)"}
            </button>
          )}
        </div>
      </div>

      <div className="h-72 overflow-y-auto bg-obsidian-950 p-3.5 font-mono text-xs leading-relaxed">
        {logs.length === 0 ? (
          <div className="text-zinc-500">Waiting for process output...</div>
        ) : (
          logs.map((line, i) => (
            <div key={i} className={`whitespace-pre-wrap break-words ${colorizeLine(line)}`}>
              {line || "\u00A0"}
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>
    </div>
  );
}

"use client";

import React, { useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, Square, Terminal, XCircle } from "lucide-react";
import type { JobState } from "@/lib/types";

interface Props {
  job: JobState | null;
  onStop: () => void;
}

export function JobConsole({ job, onStop }: Props) {
  const [autoScroll, setAutoScroll] = useState(true);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (autoScroll) {
      endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [job?.logs.length, autoScroll]);

  if (!job) return null;

  const isRunning = job.status === "running";

  function colorizeLine(line: string): string {
    if (/STEP\s+\d\/\d:/i.test(line)) return "text-amberink-300 font-semibold";
    if (/WARNING|quota reached/i.test(line)) return "text-amber-400";
    if (/error|failed|refused|cannot|not found/i.test(line)) return "text-red-400";
    if (/reply received|done:|saved|complete|ready\./i.test(line)) return "text-jade-300";
    if (/request #\d+:|downloading|Scanning/i.test(line)) return "text-sky-300";
    return "text-zinc-300";
  }

  return (
    <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-obsidian-700 bg-obsidian-850 px-4 py-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          {isRunning ? (
            <Loader2 className="h-4 w-4 animate-spin text-jade-400 shrink-0" />
          ) : job.status === "completed" ? (
            <CheckCircle2 className="h-4 w-4 text-jade-400 shrink-0" />
          ) : (
            <XCircle className="h-4 w-4 text-red-400 shrink-0" />
          )}
          <Terminal className="h-3.5 w-3.5 text-zinc-500 shrink-0" />
          <span className="font-mono text-xs font-semibold text-zinc-100 uppercase">
            {job.command}
          </span>
          {job.step_total > 1 && (
            <span className="rounded-full bg-jade-500/15 border border-jade-500/30 px-2 py-0.5 text-[11px] font-medium text-jade-300">
              Step {job.step_index}/{job.step_total} · {job.current_step}
            </span>
          )}
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
              isRunning
                ? "bg-sky-500/15 text-sky-300"
                : job.status === "completed"
                  ? "bg-jade-500/15 text-jade-300"
                  : job.status === "cancelled"
                    ? "bg-amber-500/15 text-amber-300"
                    : "bg-red-500/15 text-red-300"
            }`}
          >
            {job.status}
          </span>
          {isRunning && job.progress !== null && (
            <span className="font-mono text-[11px] text-jade-300">{job.progress}%</span>
          )}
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
              onClick={onStop}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/15 px-2.5 py-1 text-xs font-medium text-red-300 hover:bg-red-500/25"
            >
              <Square className="h-3 w-3 fill-current" />
              Stop (Keep Progress)
            </button>
          )}
        </div>
      </div>

      {isRunning && job.progress !== null && (
        <div className="h-1 w-full bg-obsidian-800">
          <div
            className="h-full bg-jade-500 transition-all duration-300"
            style={{ width: `${Math.min(100, Math.max(0, job.progress))}%` }}
          />
        </div>
      )}

      <div className="h-64 overflow-y-auto bg-obsidian-950 p-3.5 font-mono text-xs leading-relaxed">
        {job.logs.length === 0 ? (
          <div className="text-zinc-500">Starting...</div>
        ) : (
          job.logs.map((line, i) => (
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

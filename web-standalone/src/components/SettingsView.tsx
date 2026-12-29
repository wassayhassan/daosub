"use client";

import React, { useEffect, useState } from "react";
import {
  Eye,
  EyeOff,
  FlaskConical,
  KeyRound,
  List,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { BrowserLLM } from "@/engine/llm";
import { runSmokeTest } from "@/engine/pipeline";
import {
  loadRawProfiles,
  loadStoredKeys,
  resetProfilesToDefault,
  saveRawProfiles,
  saveStoredKeys,
} from "@/engine/profiles";
import type { EnvVarStatus, ModelProfile, SmokeTestResult } from "@/lib/types";

interface Props {
  profiles: ModelProfile[];
  envVars: EnvVarStatus[];
  onRefreshProfiles: () => void;
}

export function SettingsView({ profiles, envVars, onRefreshProfiles }: Props) {
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [keysSaved, setKeysSaved] = useState(false);

  const [testingProfile, setTestingProfile] = useState<string | null>(null);
  const [smokeResult, setSmokeResult] = useState<SmokeTestResult | null>(null);

  const [listingProfile, setListingProfile] = useState<string | null>(null);
  const [remoteModels, setRemoteModels] = useState<{ profile: string; models: string[] } | null>(null);

  const [editing, setEditing] = useState<ModelProfile | null>(null);
  const [isNewProfile, setIsNewProfile] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setKeys(loadStoredKeys());
  }, []);

  function handleSaveKeys(e: React.FormEvent) {
    e.preventDefault();
    saveStoredKeys(keys);
    setKeysSaved(true);
    onRefreshProfiles();
    setTimeout(() => setKeysSaved(false), 2000);
  }

  async function handleSmokeTest(profileName: string) {
    setError(null);
    setTestingProfile(profileName);
    setSmokeResult(null);
    try {
      const res = await runSmokeTest(profileName);
      setSmokeResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setTestingProfile(null);
    }
  }

  async function handleListModels(profileName: string) {
    setError(null);
    setListingProfile(profileName);
    setRemoteModels(null);
    try {
      const llm = BrowserLLM.fromProfileName(profileName);
      const ids = await llm.listModels();
      setRemoteModels({ profile: profileName, models: ids });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setListingProfile(null);
    }
  }

  function startNewProfile() {
    setIsNewProfile(true);
    setEditing({
      name: "",
      provider: "openai",
      base_url: "https://api.openai.com/v1",
      api_key_env: "OPENAI_API_KEY",
      model: "",
      temperature: 0.3,
      max_tokens: 8000,
      batch: 60,
      parallel: 1,
      min_interval: 2,
      timeout: 240,
      required_env_vars: [],
      missing_env_vars: [],
      ready: false,
    });
  }

  function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!editing || !editing.name.trim()) return;
    const raw = loadRawProfiles();
    raw[editing.name.trim()] = {
      provider: editing.provider || "openai",
      base_url: editing.base_url.trim(),
      api_key_env: editing.api_key_env.trim(),
      model: editing.model.trim(),
      model_hint: editing.model_hint,
      key_help: editing.key_help,
      temperature: editing.temperature ?? 0.3,
      max_tokens: editing.max_tokens ?? 8000,
      batch: editing.batch ?? 60,
      parallel: editing.parallel ?? 1,
      min_interval: editing.min_interval ?? 2,
      timeout: editing.timeout ?? 240,
      reasoning_effort: editing.reasoning_effort,
      extra_body: editing.extra_body,
    };
    saveRawProfiles(raw);
    setEditing(null);
    setIsNewProfile(false);
    onRefreshProfiles();
  }

  function handleDeleteProfile(name: string) {
    if (!window.confirm(`Delete profile "${name}"?`)) return;
    const raw = loadRawProfiles();
    delete raw[name];
    saveRawProfiles(raw);
    onRefreshProfiles();
  }

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-zinc-100">Models & Browser API Keys</h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Zero-install browser studio · OCR runs locally on your PC (Tesseract.js WASM) · LLM calls proxy statelessly via HTTPS.
          </p>
        </div>
        <span className="rounded-full bg-jade-500/15 border border-jade-500/35 px-3 py-1 font-mono text-xs text-jade-300">
          100% Client-Side Engine Ready
        </span>
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
          {error}
        </div>
      )}

      <form
        onSubmit={handleSaveKeys}
        className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-5 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-amberink-400" />
              API Keys & Provider Variables (Stored Only in Your Browser)
            </h3>
            <p className="text-xs text-zinc-400 mt-1 flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-jade-400 shrink-0" />
              Saved exclusively in your browser&apos;s localStorage. Never stored on any server or database.
            </p>
          </div>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg bg-jade-500 px-3.5 py-2 text-xs font-semibold text-obsidian-950 hover:bg-jade-400"
          >
            <Save className="h-3.5 w-3.5" />
            {keysSaved ? "Keys Saved!" : "Save Browser Keys"}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {envVars.map((ev) => {
            const val = keys[ev.name] || "";
            const isShown = revealed[ev.name] || !ev.is_secret;
            return (
              <div
                key={ev.name}
                className="rounded-lg border border-obsidian-800 bg-obsidian-950/70 p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-zinc-200">{ev.name}</span>
                  {ev.in_browser ? (
                    <span className="rounded bg-jade-500/15 px-1.5 py-0.5 text-[10px] font-medium text-jade-300">
                      Configured
                    </span>
                  ) : (
                    <span className="rounded bg-obsidian-800 px-1.5 py-0.5 text-[10px] text-zinc-500">
                      Not set
                    </span>
                  )}
                </div>
                <div className="flex gap-1.5">
                  <input
                    type={isShown ? "text" : "password"}
                    placeholder={`Paste ${ev.name}...`}
                    value={val}
                    onChange={(e) => setKeys({ ...keys, [ev.name]: e.target.value })}
                    className="flex-1 rounded-md border border-obsidian-700 bg-obsidian-900 px-2.5 py-1.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-jade-500 focus:outline-none"
                  />
                  {ev.is_secret && (
                    <button
                      type="button"
                      onClick={() => setRevealed({ ...revealed, [ev.name]: !revealed[ev.name] })}
                      className="rounded-md border border-obsidian-700 bg-obsidian-900 px-2 text-zinc-400 hover:text-zinc-200"
                    >
                      {isShown ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  )}
                </div>
                {ev.key_help && (
                  <p className="text-[11px] text-zinc-500 truncate" title={ev.key_help}>
                    {ev.key_help.startsWith("http") ? (
                      <a
                        href={ev.key_help}
                        target="_blank"
                        rel="noreferrer"
                        className="text-jade-400/80 hover:underline"
                      >
                        {ev.key_help}
                      </a>
                    ) : (
                      ev.key_help
                    )}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </form>

      {smokeResult && (
        <div
          className={`rounded-xl border p-4 space-y-2 text-xs ${
            smokeResult.passed
              ? "border-jade-500/35 bg-jade-500/10"
              : "border-red-500/35 bg-red-500/10"
          }`}
        >
          <div className="flex items-center justify-between font-semibold">
            <span>
              Smoke Test ({smokeResult.model}): {smokeResult.passed ? "PASSED" : "FAILED"} ({smokeResult.elapsed_s}s)
            </span>
            <button onClick={() => setSmokeResult(null)} className="text-zinc-400 hover:text-zinc-200">
              Dismiss
            </button>
          </div>
          {smokeResult.error && <div className="font-mono text-red-300">{smokeResult.error}</div>}
          {smokeResult.lines.map((l, i) => (
            <div key={i} className="font-mono text-[11px] text-zinc-200">
              {l.zh} <span className="text-zinc-500">→</span>{" "}
              <span className="text-jade-200">{l.en}</span>
            </div>
          ))}
        </div>
      )}

      {remoteModels && (
        <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold text-zinc-100">
              Models available for <span className="font-mono text-jade-300">{remoteModels.profile}</span>{" "}
              ({remoteModels.models.length})
            </h4>
            <button onClick={() => setRemoteModels(null)} className="text-xs text-zinc-400">
              Close
            </button>
          </div>
          <div className="max-h-56 overflow-y-auto rounded-lg border border-obsidian-800 bg-obsidian-950 p-3 flex flex-wrap gap-1.5">
            {remoteModels.models.map((id) => (
              <span
                key={id}
                className="rounded bg-obsidian-900 border border-obsidian-700 px-2 py-0.5 font-mono text-[11px] text-zinc-200"
              >
                {id}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-zinc-100">Model Profiles</h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (window.confirm("Reset all model profiles to defaults?")) {
                  resetProfilesToDefault();
                  onRefreshProfiles();
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-obsidian-700 bg-obsidian-900 px-3 py-1.5 text-xs text-zinc-400 hover:text-zinc-200"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset Defaults
            </button>
            <button
              type="button"
              onClick={startNewProfile}
              className="inline-flex items-center gap-1.5 rounded-lg border border-obsidian-700 bg-obsidian-850 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-jade-500/50"
            >
              <Plus className="h-3.5 w-3.5" /> Add Profile
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {profiles.map((p) => (
            <div
              key={p.name}
              className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-4 flex flex-col justify-between gap-3"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-semibold text-zinc-100">{p.name}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      p.ready ? "bg-jade-500/15 text-jade-300" : "bg-amber-500/15 text-amber-300"
                    }`}
                  >
                    {p.ready ? "Ready" : `Needs ${p.missing_env_vars.join(", ")}`}
                  </span>
                </div>
                <div className="font-mono text-xs text-jade-300 truncate">{p.model}</div>
                <div className="font-mono text-[11px] text-zinc-500 truncate">{p.base_url}</div>
                <div className="flex flex-wrap gap-2 pt-1 font-mono text-[10px] text-zinc-400">
                  <span>batch: {p.batch ?? 60}</span>
                  <span>·</span>
                  <span>interval: {p.min_interval ?? 0}s</span>
                  <span>·</span>
                  <span>temp: {p.temperature ?? 0.3}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-obsidian-800">
                <button
                  type="button"
                  onClick={() => handleSmokeTest(p.name)}
                  disabled={testingProfile === p.name || !p.ready}
                  className="inline-flex items-center gap-1 rounded-md border border-jade-500/35 bg-jade-500/10 px-2 py-1 text-[11px] font-medium text-jade-300 hover:bg-jade-500/20 disabled:opacity-40"
                >
                  {testingProfile === p.name ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <FlaskConical className="h-3 w-3" />
                  )}
                  Smoke Test
                </button>
                <button
                  type="button"
                  onClick={() => handleListModels(p.name)}
                  disabled={listingProfile === p.name || !p.ready}
                  className="inline-flex items-center gap-1 rounded-md border border-obsidian-700 bg-obsidian-850 px-2 py-1 text-[11px] text-zinc-300 hover:text-zinc-100 disabled:opacity-40"
                >
                  {listingProfile === p.name ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <List className="h-3 w-3" />
                  )}
                  Models
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsNewProfile(false);
                    setEditing(p);
                  }}
                  className="rounded-md border border-obsidian-700 bg-obsidian-850 px-2 py-1 text-[11px] text-zinc-300 ml-auto"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteProfile(p.name)}
                  className="rounded-md p-1 text-zinc-500 hover:bg-red-500/15 hover:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <form
            onSubmit={handleSaveProfile}
            className="w-full max-w-lg rounded-xl border border-obsidian-700 bg-obsidian-900 p-5 space-y-3 shadow-2xl"
          >
            <h3 className="text-sm font-semibold text-zinc-100">
              {isNewProfile ? "New Model Profile" : `Edit Profile: ${editing.name}`}
            </h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-zinc-400 mb-1">Profile Name</label>
                <input
                  required
                  disabled={!isNewProfile}
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-2.5 py-1.5 font-mono text-zinc-100 disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-zinc-400 mb-1">Model ID</label>
                <input
                  required
                  value={editing.model}
                  onChange={(e) => setEditing({ ...editing, model: e.target.value })}
                  className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-2.5 py-1.5 font-mono text-zinc-100"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-zinc-400 mb-1">OpenAI-Compatible Base URL (https://)</label>
                <input
                  required
                  value={editing.base_url}
                  onChange={(e) => setEditing({ ...editing, base_url: e.target.value })}
                  className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-2.5 py-1.5 font-mono text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-zinc-400 mb-1">API Key Variable Name</label>
                <input
                  required
                  value={editing.api_key_env}
                  onChange={(e) => setEditing({ ...editing, api_key_env: e.target.value })}
                  className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-2.5 py-1.5 font-mono text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-zinc-400 mb-1">Reasoning Effort (optional)</label>
                <input
                  value={editing.reasoning_effort || ""}
                  onChange={(e) =>
                    setEditing({ ...editing, reasoning_effort: e.target.value || undefined })
                  }
                  placeholder="none / low / medium"
                  className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-2.5 py-1.5 font-mono text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-zinc-400 mb-1">Batch Size</label>
                <input
                  type="number"
                  value={editing.batch ?? 60}
                  onChange={(e) => setEditing({ ...editing, batch: Number(e.target.value) })}
                  className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-2.5 py-1.5 font-mono text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-zinc-400 mb-1">Min Interval (sec)</label>
                <input
                  type="number"
                  step="0.5"
                  value={editing.min_interval ?? 2}
                  onChange={(e) => setEditing({ ...editing, min_interval: Number(e.target.value) })}
                  className="w-full rounded-lg border border-obsidian-700 bg-obsidian-950 px-2.5 py-1.5 font-mono text-zinc-100"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-3">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-lg border border-obsidian-700 px-3 py-1.5 text-xs text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-jade-500 px-4 py-1.5 text-xs font-semibold text-obsidian-950 hover:bg-jade-400"
              >
                Save Profile
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

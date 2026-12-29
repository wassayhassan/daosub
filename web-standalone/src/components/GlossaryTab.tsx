"use client";

import React, { useEffect, useState } from "react";
import {
  Check,
  CheckCheck,
  Download,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { saveStoredProject, triggerDownload } from "@/engine/store";
import type { GlossaryEntry, ModelProfile, StoredProject } from "@/lib/types";

interface Props {
  project: StoredProject;
  allProjects: StoredProject[];
  profiles: ModelProfile[];
  isRunning: boolean;
  onDiscoverGlossary: (model: string, baseGlossary?: GlossaryEntry[]) => void;
  onProjectSaved: (p: StoredProject) => void;
}

export function GlossaryTab({
  project,
  allProjects,
  profiles,
  isRunning,
  onDiscoverGlossary,
  onProjectSaved,
}: Props) {
  const [items, setItems] = useState<GlossaryEntry[]>(project.glossary);
  const [dirty, setDirty] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [search, setSearch] = useState("");
  const [onlyNew, setOnlyNew] = useState(false);
  const [newZh, setNewZh] = useState("");
  const [newEn, setNewEn] = useState("");
  const [newNote, setNewNote] = useState("");
  const [genModel, setGenModel] = useState(project.settings.model || "gemini");
  const [baseProjId, setBaseProjId] = useState(project.settings.base_glossary_project_id || "");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setItems(project.glossary);
    setDirty(false);
  }, [project.id, project.glossary]);

  const newCount = items.filter((i) => i.new).length;
  const filtered = items
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => {
      if (onlyNew && !item.new) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        item.zh.toLowerCase().includes(q) ||
        item.en.toLowerCase().includes(q) ||
        (item.note || "").toLowerCase().includes(q)
      );
    });

  function updateField(idx: number, field: keyof GlossaryEntry, value: string | boolean) {
    setItems((prev) => prev.map((row, i) => (i === idx ? { ...row, [field]: value } : row)));
    setDirty(true);
  }

  function removeRow(idx: number) {
    setItems((prev) => prev.filter((_, i) => i !== idx));
    setDirty(true);
  }

  function addRow(e: React.FormEvent) {
    e.preventDefault();
    if (!newZh.trim() || !newEn.trim()) return;
    setItems((prev) => [
      { zh: newZh.trim(), en: newEn.trim(), note: newNote.trim() || undefined },
      ...prev,
    ]);
    setNewZh("");
    setNewEn("");
    setNewNote("");
    setDirty(true);
  }

  async function handleImportJson(file: File) {
    setError(null);
    try {
      const parsed = JSON.parse(await file.text());
      if (!Array.isArray(parsed)) throw new Error("Expected a JSON array of {zh, en} objects");
      const valid: GlossaryEntry[] = parsed
        .filter((g) => g && typeof g.zh === "string" && typeof g.en === "string")
        .map((g) => ({
          zh: g.zh.trim(),
          en: g.en.trim(),
          count: typeof g.count === "number" ? g.count : undefined,
          note: typeof g.note === "string" ? g.note : undefined,
        }));
      const seen = new Set(valid.map((g) => g.zh));
      const merged = [...valid, ...items.filter((g) => !seen.has(g.zh))];
      setItems(merged);
      setDirty(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleSave() {
    const seen = new Set<string>();
    const cleaned: GlossaryEntry[] = [];
    for (const g of items) {
      const zh = g.zh.trim();
      const en = g.en.trim();
      if (!zh || !en || seen.has(zh)) continue;
      seen.add(zh);
      cleaned.push({ ...g, zh, en });
    }
    const updated: StoredProject = { ...project, glossary: cleaned };
    await saveStoredProject(updated);
    onProjectSaved(updated);
    setItems(cleaned);
    setDirty(false);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2000);
  }

  function handleDiscover() {
    const baseProj = allProjects.find((p) => p.id === baseProjId);
    onDiscoverGlossary(genModel, baseProj?.glossary || (items.length ? items : undefined));
  }

  const reusable = allProjects.filter((p) => p.id !== project.id && p.glossary.length > 0);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-4 flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">Model for Discovery</label>
            <select
              value={genModel}
              onChange={(e) => setGenModel(e.target.value)}
              className="rounded-lg border border-obsidian-700 bg-obsidian-950 px-2.5 py-1.5 text-xs text-zinc-100"
            >
              {profiles.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name} ({p.model})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">Base Glossary</label>
            <select
              value={baseProjId}
              onChange={(e) => setBaseProjId(e.target.value)}
              className="rounded-lg border border-obsidian-700 bg-obsidian-950 px-2.5 py-1.5 text-xs text-zinc-100"
            >
              <option value="">Current table / fresh</option>
              {reusable.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} ({p.glossary.length} terms)
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={handleDiscover}
            disabled={isRunning || project.cues.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amberink-500/40 bg-amberink-500/15 px-3 py-1.5 text-xs font-semibold text-amberink-300 hover:bg-amberink-500/25 disabled:opacity-40"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Discover Terms with LLM
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 rounded-lg border border-obsidian-700 bg-obsidian-850 px-3 py-1.5 text-xs text-zinc-200 hover:border-jade-500/50 cursor-pointer">
            <Upload className="h-3.5 w-3.5" />
            Import JSON
            <input
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleImportJson(f);
              }}
            />
          </label>
          {items.length > 0 && (
            <button
              type="button"
              onClick={() =>
                triggerDownload(
                  "glossary.json",
                  JSON.stringify(items, null, 2),
                  "application/json;charset=utf-8"
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-obsidian-700 bg-obsidian-850 px-3 py-1.5 text-xs text-zinc-200 hover:border-jade-500/50"
            >
              <Download className="h-3.5 w-3.5" />
              glossary.json
            </button>
          )}
          <button
            type="button"
            onClick={handleSave}
            disabled={!dirty}
            className="inline-flex items-center gap-1.5 rounded-lg bg-jade-500 px-3.5 py-1.5 text-xs font-semibold text-obsidian-950 hover:bg-jade-400 disabled:opacity-40"
          >
            {savedToast ? <Check className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
            {savedToast ? "Saved" : dirty ? "Save Changes" : "Saved"}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}

      <form
        onSubmit={addRow}
        className="rounded-xl border border-obsidian-700 bg-obsidian-900 p-3 flex flex-wrap items-center gap-2"
      >
        <input
          type="text"
          placeholder="Chinese term (e.g. 金丹)"
          value={newZh}
          onChange={(e) => setNewZh(e.target.value)}
          className="w-44 rounded-lg border border-obsidian-700 bg-obsidian-950 px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500"
        />
        <input
          type="text"
          placeholder="English rendering (e.g. Golden Core)"
          value={newEn}
          onChange={(e) => setNewEn(e.target.value)}
          className="flex-1 min-w-[180px] rounded-lg border border-obsidian-700 bg-obsidian-950 px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500"
        />
        <input
          type="text"
          placeholder="Optional note"
          value={newNote}
          onChange={(e) => setNewNote(e.target.value)}
          className="w-56 rounded-lg border border-obsidian-700 bg-obsidian-950 px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500"
        />
        <button
          type="submit"
          className="inline-flex items-center gap-1 rounded-lg bg-obsidian-800 border border-obsidian-600 px-3 py-1.5 text-xs font-medium text-zinc-100 hover:border-jade-500/50"
        >
          <Plus className="h-3.5 w-3.5" /> Add Term
        </button>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Filter Chinese, English, or note..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-64 rounded-lg border border-obsidian-700 bg-obsidian-900 pl-8 pr-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500"
            />
          </div>
          <button
            type="button"
            onClick={() => setOnlyNew(!onlyNew)}
            className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              onlyNew
                ? "border-amberink-500/50 bg-amberink-500/15 text-amberink-300"
                : "border-obsidian-700 bg-obsidian-900 text-zinc-400 hover:text-zinc-200"
            }`}
          >
            New Only ({newCount})
          </button>
        </div>

        <div className="flex items-center gap-3 text-xs text-zinc-400">
          <span>
            Showing {filtered.length} of {items.length} terms
          </span>
          {newCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setItems((prev) => prev.map(({ new: _n, ...rest }) => rest));
                setDirty(true);
              }}
              className="inline-flex items-center gap-1 text-jade-300 hover:text-jade-200"
            >
              <CheckCheck className="h-3.5 w-3.5" /> Mark all reviewed
            </button>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-obsidian-700 bg-obsidian-900 overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center text-xs text-zinc-500">
            {items.length === 0
              ? "No glossary yet. Add terms above, import an earlier season's glossary.json, or click 'Discover Terms with LLM'."
              : "No terms match your filter."}
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-obsidian-850 border-b border-obsidian-700 text-[11px] uppercase tracking-wider text-zinc-400">
                <tr>
                  <th className="px-3 py-2.5 w-44">Chinese</th>
                  <th className="px-3 py-2.5">English Rendering</th>
                  <th className="px-3 py-2.5 w-60">Note</th>
                  <th className="px-3 py-2.5 w-20 text-right">Hits</th>
                  <th className="px-3 py-2.5 w-24">Status</th>
                  <th className="px-3 py-2.5 w-12"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-obsidian-800 text-xs">
                {filtered.map(({ item, idx }) => (
                  <tr key={`${idx}-${item.zh}`} className="hover:bg-obsidian-850/60">
                    <td className="px-3 py-1.5">
                      <input
                        value={item.zh}
                        onChange={(e) => updateField(idx, "zh", e.target.value)}
                        className="w-full rounded bg-transparent px-1.5 py-1 text-sm text-zinc-100 focus:bg-obsidian-950 focus:outline-none focus:ring-1 focus:ring-jade-500"
                      />
                    </td>
                    <td className="px-3 py-1.5">
                      <input
                        value={item.en}
                        onChange={(e) => updateField(idx, "en", e.target.value)}
                        className="w-full rounded bg-transparent px-1.5 py-1 text-xs font-medium text-jade-200 focus:bg-obsidian-950 focus:outline-none focus:ring-1 focus:ring-jade-500"
                      />
                    </td>
                    <td className="px-3 py-1.5">
                      <input
                        value={item.note || ""}
                        placeholder="—"
                        onChange={(e) => updateField(idx, "note", e.target.value)}
                        className="w-full rounded bg-transparent px-1.5 py-1 text-xs text-zinc-400 placeholder:text-zinc-600 focus:bg-obsidian-950 focus:text-zinc-200 focus:outline-none focus:ring-1 focus:ring-jade-500"
                      />
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono text-zinc-400">
                      {item.count ?? "—"}
                    </td>
                    <td className="px-3 py-1.5">
                      {item.new ? (
                        <button
                          type="button"
                          onClick={() => updateField(idx, "new", false)}
                          className="rounded-full bg-amberink-500/15 border border-amberink-500/40 px-2 py-0.5 text-[10px] font-semibold text-amberink-300"
                        >
                          NEW
                        </button>
                      ) : (
                        <span className="text-[10px] text-zinc-500">Locked</span>
                      )}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      <button
                        type="button"
                        onClick={() => removeRow(idx)}
                        className="rounded p-1 text-zinc-500 hover:bg-red-500/15 hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

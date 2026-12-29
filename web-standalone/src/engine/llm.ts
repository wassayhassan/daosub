/**
 * Browser-side OpenAI-compatible LLM client that routes requests through the stateless
 * Next.js /api/llm/* CORS proxy using the user's browser-stored BYOK keys.
 * Faithful port of daosub/llm/client.py pacing, retries, and error classification.
 */
import type { ModelProfileConfig } from "@/lib/types";
import { expandBaseUrl, extractUrlEnvVars, loadRawProfiles, loadStoredKeys } from "./profiles";

export class QuotaExhaustedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuotaExhaustedError";
  }
}

export class AbortError extends Error {
  constructor() {
    super("Stopped by user");
    this.name = "AbortError";
  }
}

export function stamp(): string {
  const d = new Date();
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}

async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) throw new AbortError();
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new AbortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export class BrowserLLM {
  readonly name: string;
  profile: ModelProfileConfig;
  readonly baseUrl: string;
  readonly apiKey: string;
  private nextAllowedAt = 0;
  private reqCount = 0;
  totalIn = 0;
  totalOut = 0;

  constructor(name: string, profile: ModelProfileConfig, keys: Record<string, string>) {
    this.name = name;
    this.profile = { ...profile };
    const keyEnv = profile.api_key_env || "";
    const key = keyEnv ? keys[keyEnv] || "" : "none";
    if (!key) {
      throw new Error(
        `Missing API key ${keyEnv} for profile '${name}'. Add it in Models & API Keys.`
      );
    }
    const expanded = expandBaseUrl(profile.base_url || "", keys);
    if (expanded.includes("${") || /\$\w+/.test(expanded)) {
      const missing = extractUrlEnvVars(expanded);
      throw new Error(
        `Missing required variable(s) for '${name}' base_url: ${missing.join(", ")}. Add them in Models & API Keys.`
      );
    }
    this.baseUrl = expanded;
    this.apiKey = key;
  }

  static fromProfileName(name: string): BrowserLLM {
    const profiles = loadRawProfiles();
    const prof = profiles[name];
    if (!prof) {
      throw new Error(`Model profile '${name}' not found.`);
    }
    return new BrowserLLM(name, prof, loadStoredKeys());
  }

  private async throttle(onLog?: (line: string) => void, signal?: AbortSignal) {
    const gapMs = Math.max(0, Number(this.profile.min_interval || 0) * 1000);
    if (gapMs <= 0) return;
    const now = Date.now();
    const wait = this.nextAllowedAt - now;
    this.nextAllowedAt = Math.max(now, this.nextAllowedAt) + gapMs;
    if (wait > 5000) {
      onLog?.(`[${stamp()}] [${this.name}] spacing requests: waiting ${Math.round(wait / 1000)}s`);
    }
    if (wait > 0) await sleep(wait, signal);
  }

  async complete(
    system: string,
    user: string,
    opts?: {
      maxTokens?: number;
      onLog?: (line: string) => void;
      signal?: AbortSignal;
    }
  ): Promise<string> {
    const onLog = opts?.onLog;
    const signal = opts?.signal;
    let attempt = 0;
    let limited = 0;
    let serverErrors = 0;
    let lastError = "Unknown API error";
    let dropEffort = false;

    while (attempt < 7 && limited < 10) {
      if (signal?.aborted) throw new AbortError();
      await this.throttle(onLog, signal);

      const maxTokens =
        (opts?.maxTokens || this.profile.max_tokens || 8000) +
        Number(this.profile.reasoning_budget || 0);

      const payload: Record<string, unknown> = {
        model: this.profile.model,
        max_tokens: maxTokens,
        temperature: this.profile.temperature ?? 0.3,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        ...(this.profile.extra_body || {}),
      };
      if (this.profile.reasoning_effort && !dropEffort) {
        payload.reasoning_effort = this.profile.reasoning_effort;
      }

      this.reqCount += 1;
      const reqId = this.reqCount;
      const t0 = Date.now();
      onLog?.(
        `[${stamp()}] [${this.name}] request #${reqId}: sent ${user.length.toLocaleString()} chars, waiting for reply...`
      );

      let res: Response;
      try {
        res = await fetch("/api/llm/complete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            base_url: this.baseUrl,
            api_key: this.apiKey,
            payload,
            timeout_ms: (this.profile.timeout || 240) * 1000,
          }),
          signal,
        });
      } catch (err) {
        if (signal?.aborted) throw new AbortError();
        lastError = err instanceof Error ? err.message : String(err);
        const waitSec = Math.min(90, 5 * 2 ** attempt);
        attempt += 1;
        onLog?.(`  [${this.name}] network error: ${lastError} — retry ${attempt}/7 in ${waitSec}s`);
        await sleep(waitSec * 1000, signal);
        continue;
      }

      const rawText = await res.text();
      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = JSON.parse(rawText);
      } catch {}

      if (res.ok && parsed) {
        const usage = parsed.usage as { prompt_tokens?: number; completion_tokens?: number } | undefined;
        if (usage) {
          this.totalIn += usage.prompt_tokens || 0;
          this.totalOut += usage.completion_tokens || 0;
        }
        const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
        onLog?.(
          `[${stamp()}] [${this.name}] request #${reqId}: reply received in ${elapsed}s` +
            (usage ? ` (${usage.prompt_tokens ?? "?"} in / ${usage.completion_tokens ?? "?"} out tokens)` : "")
        );
        const choices = parsed.choices as Array<{ message?: { content?: string } }> | undefined;
        return choices?.[0]?.message?.content || "";
      }

      const errMsg = extractErrorMessage(parsed, rawText);
      lastError = errMsg;
      const status = res.status;

      if (status === 402) {
        throw new QuotaExhaustedError(`No credit left (402): ${errMsg}`);
      }
      if (status === 403 && /quota|FreeTierOnly|free tier|exhaust|insufficient/i.test(errMsg)) {
        throw new QuotaExhaustedError(errMsg);
      }
      if (status === 401 || status === 403) {
        throw new Error(
          `[${this.name}] API refused key (${status}): ${errMsg}. Check ${this.profile.api_key_env}.`
        );
      }
      if (status === 404) {
        throw new Error(
          `[${this.name}] model '${this.profile.model}' not found (404): ${errMsg}. Use 'Models' in Settings to see valid IDs.`
        );
      }
      if (status === 429) {
        if (/PerDay|per day|daily/i.test(errMsg)) {
          throw new QuotaExhaustedError(errMsg);
        }
        limited += 1;
        const retryHdr = Number(res.headers.get("x-retry-after"));
        const waitSec =
          Number.isFinite(retryHdr) && retryHdr > 0
            ? Math.min(retryHdr, 90)
            : Math.min(90, 10 * 2 ** (limited - 1));
        onLog?.(`  [${this.name}] rate limit (429); waiting ${Math.round(waitSec)}s...`);
        await sleep((waitSec + 1) * 1000, signal);
        continue;
      }
      if (status === 400) {
        onLog?.(`  [${this.name}] request rejected (400): ${errMsg.slice(0, 260)}`);
        return "";
      }

      const waitSec = Math.min(90, 5 * 2 ** attempt);
      attempt += 1;
      onLog?.(
        `  [${this.name}] API error (${status}): ${errMsg.slice(0, 200)} — retry ${attempt}/7 in ${waitSec}s`
      );
      if (status >= 500) {
        serverErrors += 1;
        if (serverErrors === 2 && this.profile.reasoning_effort && !dropEffort) {
          onLog?.(`  [${this.name}] retrying without reasoning_effort setting`);
          dropEffort = true;
        }
      }
      await sleep(waitSec * 1000, signal);
    }

    throw new Error(`[${this.name}] API kept failing: ${lastError}. Saved progress is preserved.`);
  }

  async listModels(): Promise<string[]> {
    const res = await fetch("/api/llm/models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ base_url: this.baseUrl, api_key: this.apiKey }),
    });
    const text = await res.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {}
    if (!res.ok) {
      throw new Error(extractErrorMessage(parsed, text));
    }
    const items = Array.isArray(parsed?.data)
      ? (parsed.data as Array<{ id?: string }>)
      : [];
    return items
      .map((m) => m.id || "")
      .filter(Boolean)
      .sort();
  }
}

function extractErrorMessage(parsed: Record<string, unknown> | null, fallback: string): string {
  if (parsed) {
    const err = parsed.error as Record<string, unknown> | string | undefined;
    if (typeof err === "string") return err;
    if (err && typeof err === "object" && typeof err.message === "string") return err.message;
    if (typeof parsed.message === "string") return parsed.message;
  }
  return fallback.replace(/\s+/g, " ").slice(0, 300) || "Unknown error";
}

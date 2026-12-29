import { NextRequest } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 300;

function validateBaseUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return null;
    const host = u.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host === "::1" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host.startsWith("169.254.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith(".local") ||
      host.endsWith(".internal")
    ) {
      return null;
    }
    return raw.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  let body: {
    base_url?: string;
    api_key?: string;
    payload?: Record<string, unknown>;
    timeout_ms?: number;
  };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const baseUrl = validateBaseUrl(body.base_url || "");
  if (!baseUrl) {
    return Response.json(
      { error: "Invalid base_url (must be a public https:// endpoint)" },
      { status: 400 }
    );
  }
  const apiKey = (body.api_key || "").trim();
  if (!apiKey) {
    return Response.json({ error: "Missing API key" }, { status: 400 });
  }

  const controller = new AbortController();
  const timeoutMs = Math.min(Math.max(Number(body.timeout_ms) || 180000, 5000), 295000);
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const upstream = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body.payload || {}),
      signal: controller.signal,
    });

    const text = await upstream.text();
    const retryAfter = upstream.headers.get("retry-after");
    const outHeaders: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (retryAfter) outHeaders["X-Retry-After"] = retryAfter;

    return new Response(text, {
      status: upstream.status,
      headers: outHeaders,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return Response.json(
      { error: { message: `Upstream request failed: ${msg}` } },
      { status: 502 }
    );
  } finally {
    clearTimeout(timer);
  }
}

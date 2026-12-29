import { NextRequest } from "next/server";

export const runtime = "nodejs";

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
  let body: { base_url?: string; api_key?: string };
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

  try {
    const upstream = await fetch(`${baseUrl}/models`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    });
    const text = await upstream.text();
    return new Response(text, {
      status: upstream.status,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return Response.json(
      { error: { message: `Could not reach provider: ${msg}` } },
      { status: 502 }
    );
  }
}

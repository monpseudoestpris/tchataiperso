import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

const runtimeConfig: NodeJS.ProcessEnv = process["env"];
const BACKEND_URL = (runtimeConfig.BACKEND_URL ?? "http://127.0.0.1:8001").replace(/\/$/, "");

const SAFE_SESSION_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_JSON_BODY_BYTES = 1024 * 1024;
const HOP_BY_HOP_HEADERS = new Set([
  "host",
  "connection",
  "content-length",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "x-forwarded-for",
  "x-real-ip",
]);

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> },
): Promise<Response> {
  const { sessionId } = await params;
  if (!SAFE_SESSION_ID_RE.test(sessionId)) {
    return Response.json({ detail: "Identifiant de discussion invalide." }, { status: 400 });
  }

  const targetUrl = `${BACKEND_URL}/api/flashback/chats/${encodeURIComponent(sessionId)}/messages`;
  const forwardHeaders = new Headers();
  request.headers.forEach((value, headerName) => {
    if (!HOP_BY_HOP_HEADERS.has(headerName.toLowerCase())) {
      forwardHeaders.set(headerName, value);
    }
  });

  const upstreamRes = await fetch(targetUrl, {
    method: "GET",
    headers: forwardHeaders,
    cache: "no-store",
    signal: request.signal,
  });

  const bodyText = await upstreamRes.text();
  return new Response(bodyText, {
    status: upstreamRes.status,
    statusText: upstreamRes.statusText,
    headers: {
      "Content-Type": upstreamRes.headers.get("content-type") ?? "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> },
): Promise<Response> {
  const { sessionId } = await params;
  if (!SAFE_SESSION_ID_RE.test(sessionId)) {
    return Response.json({ detail: "Identifiant de discussion invalide." }, { status: 400 });
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_JSON_BODY_BYTES) {
    return Response.json({ detail: "Corps de requête trop volumineux." }, { status: 413 });
  }

  const targetUrl = `${BACKEND_URL}/api/flashback/chats/${encodeURIComponent(sessionId)}/messages`;

  const forwardHeaders = new Headers();
  request.headers.forEach((value, key) => {
    if (!HOP_BY_HOP_HEADERS.has(key.toLowerCase())) {
      forwardHeaders.set(key, value);
    }
  });
  forwardHeaders.set("Accept", "text/event-stream");

  const body = await request.text();
  if (body.length > MAX_JSON_BODY_BYTES) {
    return Response.json({ detail: "Corps de requête trop volumineux." }, { status: 413 });
  }

  const upstreamRes = await fetch(targetUrl, {
    method: "POST",
    headers: forwardHeaders,
    body,
    cache: "no-store",
    signal: request.signal,
  });

  if (!upstreamRes.ok || !upstreamRes.body) {
    const errorBody = await upstreamRes.text();
    return new Response(errorBody, {
      status: upstreamRes.status,
      statusText: upstreamRes.statusText,
      headers: {
        "Content-Type": upstreamRes.headers.get("content-type") ?? "application/json",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const responseHeaders = new Headers();
  responseHeaders.set("Content-Type", "text/event-stream; charset=utf-8");
  responseHeaders.set("Cache-Control", "no-cache, no-transform");
  responseHeaders.set("Connection", "keep-alive");
  responseHeaders.set("X-Accel-Buffering", "no");
  responseHeaders.set("X-Content-Type-Options", "nosniff");

  const setCookies =
    typeof upstreamRes.headers.getSetCookie === "function"
      ? upstreamRes.headers.getSetCookie()
      : [];
  if (setCookies.length > 0) {
    for (const cookie of setCookies) {
      responseHeaders.append("Set-Cookie", cookie);
    }
  } else {
    const setCookie = upstreamRes.headers.get("set-cookie");
    if (setCookie) {
      responseHeaders.set("Set-Cookie", setCookie);
    }
  }

  return new Response(upstreamRes.body, {
    status: upstreamRes.status,
    headers: responseHeaders,
  });
}

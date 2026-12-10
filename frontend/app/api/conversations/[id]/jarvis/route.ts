import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

const BACKEND_URL = (process.env.BACKEND_URL ?? "http://127.0.0.1:8001").replace(/\/$/, "");

const SAFE_CONV_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
// Plafond audio backend = 15 Mo (MAX_STT_AUDIO_BYTES) + 1 Mo de marge d'enveloppe multipart/form-data
const MAX_AUDIO_MULTIPART_BYTES = 16 * 1024 * 1024;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!SAFE_CONV_ID_RE.test(id)) {
    return Response.json({ detail: "Identifiant de conversation invalide." }, { status: 400 });
  }
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_AUDIO_MULTIPART_BYTES) {
    return Response.json({ detail: "Fichier audio trop volumineux (limite 15 Mo)." }, { status: 413 });
  }
  const targetUrl = `${BACKEND_URL}/api/conversations/${encodeURIComponent(id)}/jarvis`;

  const forwardHeaders = new Headers();
  request.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (
      lower !== "host" &&
      lower !== "connection" &&
      lower !== "content-length" &&
      lower !== "x-forwarded-for" &&
      lower !== "x-real-ip"
    ) {
      forwardHeaders.set(key, value);
    }
  });

  forwardHeaders.set("Accept", "text/event-stream");

  // Préserver intégralement les octets binaires du flux multipart/form-data (audio WebM/Ogg/MP4)
  const rawBody = await request.arrayBuffer();
  if (rawBody.byteLength > MAX_AUDIO_MULTIPART_BYTES) {
    return Response.json({ detail: "Fichier audio trop volumineux (limite 15 Mo)." }, { status: 413 });
  }

  const upstreamRes = await fetch(targetUrl, {
    method: "POST",
    headers: forwardHeaders,
    body: rawBody,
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

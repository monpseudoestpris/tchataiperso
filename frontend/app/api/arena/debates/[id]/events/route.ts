import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

const ENV_MAP = process["env"];
const BACKEND_URL = (ENV_MAP.BACKEND_URL ?? "http://127.0.0.1:8001").replace(/\/$/, "");
const SAFE_DEBATE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!SAFE_DEBATE_ID_RE.test(id)) {
    return Response.json({ detail: "Identifiant de débat invalide." }, { status: 400 });
  }

  const targetUrl = `${BACKEND_URL}/api/arena/debates/${encodeURIComponent(id)}/events`;
  const forwardHeaders = new Headers();
  request.headers.forEach((value, headerName) => {
    const lower = headerName.toLowerCase();
    if (
      lower !== "host" &&
      lower !== "connection" &&
      lower !== "content-length" &&
      lower !== "x-forwarded-for" &&
      lower !== "x-real-ip"
    ) {
      forwardHeaders.set(headerName, value);
    }
  });
  forwardHeaders.set("Accept", "text/event-stream");

  const upstreamRes = await fetch(targetUrl, {
    method: "GET",
    headers: forwardHeaders,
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

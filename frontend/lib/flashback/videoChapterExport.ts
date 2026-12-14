/**
 * Export HTML autonome d'une vidéo YouTube chapitrée : lecteur intégré, chapitres et
 * transcript dont chaque horodatage fait sauter la vidéo au bon moment.
 * Tout texte issu du transcript ou du modèle est échappé (aucune injection HTML possible).
 */

export interface VideoChapterDto {
  start_seconds: number;
  label: string;
  title: string;
  summary: string;
}

export interface VideoTranscriptLineDto {
  seconds: number;
  label: string;
  text: string;
}

export interface VideoChaptersResponse {
  doc_id: string;
  title: string;
  model_used: string | null;
  used_fallback: boolean;
  chapters: VideoChapterDto[];
  transcript: VideoTranscriptLineDto[];
}

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeSeconds(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function watchUrl(videoId: string, seconds: number): string {
  return `https://www.youtube.com/watch?v=${videoId}&t=${safeSeconds(seconds)}s`;
}

function seekLink(videoId: string, seconds: number, label: string, className: string): string {
  const s = safeSeconds(seconds);
  return `<a class="${className}" href="${escapeHtml(watchUrl(videoId, s))}" data-seek="${s}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
}

export function buildVideoChaptersHtml(params: {
  videoId: string;
  title: string;
  chapters: readonly VideoChapterDto[];
  transcript: readonly VideoTranscriptLineDto[];
}): string {
  const { videoId, title, chapters, transcript } = params;
  if (!YOUTUBE_ID_RE.test(videoId)) {
    throw new Error("Identifiant de vidéo YouTube invalide.");
  }
  const chapterItems = chapters
    .map(
      (c) => `
      <li class="chapter">
        ${seekLink(videoId, c.start_seconds, c.label, "stamp")}
        <div><strong>${escapeHtml(c.title)}</strong>${c.summary ? `<p>${escapeHtml(c.summary)}</p>` : ""}</div>
      </li>`,
    )
    .join("");
  const transcriptItems = transcript
    .map((ln) => `<p class="line">${seekLink(videoId, ln.seconds, ln.label, "stamp small")} ${escapeHtml(ln.text)}</p>`)
    .join("\n");

  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} — chapitres</title>
<style>
  :root { color-scheme: light; --ink:#1f1534; --muted:#5e5275; --accent:#6d28d9; --bg:#fff8f1; --panel:#ffffff; --line:rgba(109,40,217,.14); }
  * { box-sizing: border-box; }
  body { margin:0; font:16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; color:var(--ink); background:var(--bg); }
  main { max-width:1180px; margin:0 auto; padding:24px; display:grid; gap:24px; grid-template-columns:minmax(0,1.6fr) minmax(0,1fr); align-items:start; }
  h1 { grid-column:1/-1; margin:0; font-size:1.6rem; letter-spacing:-.02em; text-wrap:balance; }
  .player { position:sticky; top:16px; }
  .frame { position:relative; aspect-ratio:16/9; border-radius:18px; overflow:hidden; background:#000; box-shadow:0 14px 32px -14px rgba(59,15,128,.4); }
  .frame iframe { position:absolute; inset:0; width:100%; height:100%; border:0; }
  .hint { color:var(--muted); font-size:.85rem; margin:.6rem 0 0; }
  section { background:var(--panel); border:1px solid var(--line); border-radius:18px; padding:18px; }
  h2 { margin:0 0 .6rem; font-size:1.05rem; }
  ol { list-style:none; margin:0; padding:0; display:grid; gap:10px; }
  .chapter { display:grid; grid-template-columns:auto 1fr; gap:12px; align-items:start; }
  .chapter p { margin:.15rem 0 0; color:var(--muted); font-size:.9rem; }
  .stamp { display:inline-block; font-variant-numeric:tabular-nums; font-weight:700; color:var(--accent); background:rgba(109,40,217,.09); border-radius:999px; padding:.15rem .6rem; text-decoration:none; }
  .stamp:hover, .stamp:focus-visible { background:var(--accent); color:#fff; outline:none; }
  .stamp.small { font-size:.8rem; padding:.05rem .45rem; }
  .transcript { margin-top:24px; max-height:60vh; overflow:auto; }
  .line { margin:.35rem 0; }
  @media (max-width: 860px) { main { grid-template-columns:1fr; } .player { position:static; } }
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(title)}</h1>
  <div class="player">
    <div class="frame">
      <iframe id="player" src="https://www.youtube-nocookie.com/embed/${videoId}?enablejsapi=1&rel=0" title="${escapeHtml(title)}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>
    </div>
    <p class="hint">Clique sur un horodatage pour aller à ce moment de la vidéo. Si le lecteur ne se charge pas, le lien ouvre YouTube au bon moment.</p>
  </div>
  <div>
    <section aria-label="Chapitres">
      <h2>Chapitres</h2>
      <ol>${chapterItems}</ol>
    </section>
    <section class="transcript" aria-label="Transcript">
      <h2>Transcript</h2>
      ${transcriptItems}
    </section>
  </div>
</main>
<script>
(function () {
  var frame = document.getElementById("player");
  function send(func, args) {
    if (frame && frame.contentWindow) {
      frame.contentWindow.postMessage(JSON.stringify({ event: "command", func: func, args: args || [] }), "*");
    }
  }
  document.addEventListener("click", function (ev) {
    var link = ev.target && ev.target.closest ? ev.target.closest("a[data-seek]") : null;
    if (!link || ev.ctrlKey || ev.metaKey || ev.shiftKey) { return; }
    ev.preventDefault();
    var s = parseInt(link.getAttribute("data-seek"), 10) || 0;
    send("seekTo", [s, true]);
    send("playVideo");
    frame.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
})();
</script>
</body>
</html>
`;
}

export async function fetchVideoChapters(docId: string, signal?: AbortSignal): Promise<VideoChaptersResponse> {
  const resp = await fetch(`/api/flashback/video/documents/${encodeURIComponent(docId)}/chapters`, {
    method: "POST",
    signal,
  });
  if (!resp.ok) {
    const body = (await resp.json().catch(() => ({}))) as { detail?: string };
    throw new Error(body.detail || "Impossible de chapitrer cette vidéo pour le moment. Réessaie dans un instant.");
  }
  return (await resp.json()) as VideoChaptersResponse;
}

export function slugifyFilename(title: string): string {
  const base = title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .toLowerCase();
  return `${base || "video"}-chapitres.html`;
}

/**
 * Utilitaires canoniques de sécurité URL, d'échappement HTML et d'allowlist d'iframes (ADR-0006).
 * Centralise la défense contre les schémas `javascript:` / `data:` / `vbscript:` et le DOM XSS.
 */

const YOUTUBE_ID_RE =
  /^(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?:[?&/#]|$)/i;

const VIMEO_EMBED_RE = /^https:\/\/player\.vimeo\.com\/video\/(\d{4,15})(?:[?&#]|$)/i;

const SAFE_INTERNAL_PREFIXES = [
  "/api/docs/",
  "/api/attachments/",
  "/api/images/",
  "/api/sounds/",
  "/api/conversations/",
  "/api/deep-search/",
  "/api/learn/",
  "/p/",
  "/studio/",
  "#vdoc-page:",
  "#vdoc-asset:",
  "clair-finance://",
  "clair-studio://",
];

export function escapeHtmlText(raw: string | null | undefined): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function stripInlineScripts(html: string | null | undefined): string {
  return String(html ?? "").replace(/<script\b[\s\S]*?(?:<\/script>|$)/gi, "");
}

/**
 * Reconstruit une URL d'intégration vidéo strictement issue d'un lecteur tiers autorisé
 * (`youtube-nocookie.com/embed/...` ou `player.vimeo.com/video/...`). Retourne `null` sinon.
 */
export function sanitizeSafeVideoEmbedUrl(
  rawEmbedUrl?: string | null,
  rawVideoUrl?: string | null,
): string | null {
  for (const candidate of [rawEmbedUrl, rawVideoUrl]) {
    const clean = (candidate ?? "").trim();
    if (!clean || /[\u0000-\u001f]/.test(clean)) continue;

    const ytMatch = clean.match(YOUTUBE_ID_RE);
    if (ytMatch?.[1]) {
      return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(ytMatch[1])}`;
    }

    const vimeoMatch = clean.match(VIMEO_EMBED_RE);
    if (vimeoMatch?.[1]) {
      return `https://player.vimeo.com/video/${vimeoMatch[1]}`;
    }
  }
  return null;
}

export function isSafeExternalHttpUrl(rawUrl?: string | null): boolean {
  const clean = (rawUrl ?? "").trim();
  if (!clean || /[\u0000-\u0020]/.test(clean)) return false;
  try {
    const parsed = new URL(clean);
    return parsed.protocol === "https:" || parsed.protocol === "http:" || parsed.protocol === "mailto:";
  } catch {
    return false;
  }
}

export function safeExternalHref(rawUrl?: string | null): string | undefined {
  const clean = (rawUrl ?? "").trim();
  if (!clean) return undefined;
  if (SAFE_INTERNAL_PREFIXES.some((prefix) => clean.startsWith(prefix))) {
    return clean;
  }
  if (clean.startsWith("#") && !/^#\s*javascript:/i.test(clean)) {
    return clean;
  }
  return isSafeExternalHttpUrl(clean) ? clean : undefined;
}

/**
 * Filtre d'URL sécurisé pour `<ReactMarkdown urlTransform={safeChatUrlTransform}>`.
 * Autorise les protocoles web sûrs (`http:`, `https:`, `mailto:`) ainsi que les schémas internes monClair,
 * tout en bloquant `javascript:`, `data:`, `vbscript:` et `file:`.
 */
export function safeChatUrlTransform(rawUrl: string): string {
  const clean = (rawUrl ?? "").trim();
  if (!clean) return "";
  const safe = safeExternalHref(clean);
  return safe ?? "";
}

export function safeHostname(rawUrl?: string | null): string {
  const clean = (rawUrl ?? "").trim();
  if (!clean) return "source";
  try {
    return new URL(clean).hostname.replace(/^www\./i, "") || "source";
  } catch {
    return "source";
  }
}

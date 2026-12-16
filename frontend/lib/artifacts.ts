/**
 * Protocole natif `<clair-artifact>` & runtime d'inspection Click-to-Edit (`ADR-0006`).
 *
 * Unifie le pattern Artifact à travers le Tchat principal, CodeCanvas, Mes Composants
 * et monClair Pages sans aucune dépendance externe.
 */

export type ArtifactKind = "html" | "svg" | "markdown" | "code";

export interface ParsedArtifact {
  id: string;
  kind: ArtifactKind;
  title: string;
  language: string;
  content: string;
  streaming: boolean;
  filePath: string;
}

export interface ArtifactVersionEntry {
  versionNumber: number;
  messageId: string;
  artifact: ParsedArtifact;
}

export interface PickedArtifactElement {
  selector: string;
  tag: string;
  textPreview: string;
  htmlSnippet: string;
}

const ATTR_RE = /([a-zA-Z_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function parseTagAttrs(attrStr: string): Record<string, string> {
  const out: Record<string, string> = {};
  ATTR_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ATTR_RE.exec(attrStr)) !== null) {
    out[m[1].toLowerCase()] = (m[2] ?? m[3] ?? "").trim();
  }
  return out;
}

function normalizeArtifactSlug(value: string, fallback = "artifact"): string {
  const clean = value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return clean || fallback;
}

function unwrapInnerCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const m = /^(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n\1\s*$/.exec(trimmed);
  if (m) return m[2];
  // Pendant le streaming, le fence ouvrant peut ne pas être encore refermé
  const mOpen = /^(`{3,}|~{3,})[^\n]*\n([\s\S]*)$/.exec(trimmed);
  if (mOpen) return mOpen[2];
  return trimmed;
}

function resolveArtifactFilePath(
  id: string,
  kind: ArtifactKind,
  language: string,
  index: number,
): string {
  const suffix = index === 0 ? "" : `-${index + 1}`;
  if (kind === "html") return index === 0 ? "index.html" : `${id}${suffix}.html`;
  if (kind === "svg") return index === 0 ? "index.html" : `${id}${suffix}.html`;
  if (kind === "markdown") return `${id}${suffix}.md`;
  const extMap: Record<string, string> = {
    python: "py",
    py: "py",
    typescript: "ts",
    ts: "ts",
    tsx: "tsx",
    javascript: "js",
    js: "js",
    css: "css",
    json: "json",
    sql: "sql",
  };
  const ext = extMap[language.toLowerCase()] || "txt";
  return `${id}${suffix}.${ext}`;
}

export function wrapSvgAsPreviewHtml(svgContent: string, title: string): string {
  const safeTitle = title.replace(/[<>&"]/g, "");
  return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      background: #faf9f6;
      color: #1c1917;
      font-family: system-ui, -apple-system, sans-serif;
    }
    @media (prefers-color-scheme: dark) {
      body { background: #141311; color: #f5f3ef; }
    }
    .svg-stage {
      width: 100%;
      max-width: 960px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .svg-stage svg {
      max-width: 100%;
      height: auto;
      display: block;
    }
  </style>
</head>
<body>
  <div class="svg-stage">${svgContent}</div>
</body>
</html>`;
}

/**
 * Extrait les blocs `<clair-artifact ...>...</clair-artifact>` d'un message (y compris en plein streaming)
 * et retourne un `strippedMarkdown` épuré du code brut pour garder la bulle de tchat propre.
 */
export function parseMessageArtifacts(
  markdown: string,
  isStreaming = false,
): { artifacts: ParsedArtifact[]; strippedMarkdown: string } {
  if (!markdown || !markdown.includes("<clair-artifact")) {
    return { artifacts: [], strippedMarkdown: markdown };
  }

  const artifacts: ParsedArtifact[] = [];
  let cursor = 0;
  const keptChunks: string[] = [];
  const openTagRe = /<clair-artifact\b([^>]*)>/gi;
  let openMatch: RegExpExecArray | null;

  while ((openMatch = openTagRe.exec(markdown)) !== null) {
    const startIdx = openMatch.index;
    const contentStart = startIdx + openMatch[0].length;
    keptChunks.push(markdown.slice(cursor, startIdx));

    const attrs = parseTagAttrs(openMatch[1] || "");
    const rawType = (attrs.type || attrs.kind || "html").toLowerCase();
    const kind: ArtifactKind =
      rawType === "svg" || rawType === "markdown" || rawType === "code" ? rawType : "html";
    const title = attrs.title || "Artifact interactif";
    const id = normalizeArtifactSlug(attrs.id || title, `artifact-${artifacts.length + 1}`);
    const language = attrs.language || (kind === "markdown" ? "markdown" : kind === "svg" ? "svg" : "html");

    const closeIdx = markdown.indexOf("</clair-artifact>", contentStart);
    if (closeIdx !== -1) {
      const inner = unwrapInnerCodeFence(markdown.slice(contentStart, closeIdx));
      const finalContent =
        kind === "svg" && !inner.toLowerCase().includes("<!doctype") && !inner.toLowerCase().includes("<html")
          ? wrapSvgAsPreviewHtml(inner, title)
          : inner;
      artifacts.push({
        id,
        kind,
        title,
        language,
        content: finalContent,
        streaming: false,
        filePath: resolveArtifactFilePath(id, kind, language, artifacts.length),
      });
      cursor = closeIdx + "</clair-artifact>".length;
      openTagRe.lastIndex = cursor;
    } else {
      const inner = unwrapInnerCodeFence(markdown.slice(contentStart));
      const finalContent =
        kind === "svg" && inner.includes("</svg>")
          ? wrapSvgAsPreviewHtml(inner, title)
          : inner;
      artifacts.push({
        id,
        kind,
        title,
        language,
        content: finalContent,
        streaming: isStreaming,
        filePath: resolveArtifactFilePath(id, kind, language, artifacts.length),
      });
      cursor = markdown.length;
      break;
    }
  }

  if (cursor < markdown.length) {
    keptChunks.push(markdown.slice(cursor));
  }

  const strippedMarkdown = keptChunks
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { artifacts, strippedMarkdown };
}

/**
 * Construit l'historique `v1 -> v2 -> v3` par identifiant d'artifact à travers la conversation.
 */
export function collectConversationArtifactVersions(
  messages: { id: string; role: string; content: string }[],
  streamingMessageId?: string | null,
): Map<string, ArtifactVersionEntry[]> {
  const byId = new Map<string, ArtifactVersionEntry[]>();
  for (const msg of messages) {
    if (msg.role !== "assistant" || !msg.content.includes("<clair-artifact")) continue;
    const { artifacts } = parseMessageArtifacts(msg.content, streamingMessageId === msg.id);
    for (const art of artifacts) {
      const list = byId.get(art.id) ?? [];
      list.push({
        versionNumber: list.length + 1,
        messageId: msg.id,
        artifact: art,
      });
      byId.set(art.id, list);
    }
  }
  return byId;
}

const INSPECTOR_MARKER = "data-clair-artifact-inspector";

/**
 * Script autonome d'inspection visuelle Click-to-Edit injecté dans l'iframe sandboxée (`ADR-0006`).
 * N'utilise jamais `window.parent.document` (origine opaque `null`) : communique exclusivement par `postMessage`.
 */
export function buildArtifactInspectorScript(): string {
  return `<script ${INSPECTOR_MARKER}="1">(function(){
  if (window.__clairArtifactInspectorReady) return;
  window.__clairArtifactInspectorReady = true;
  var active = false;
  var hoverBox = null;

  function ensureBox() {
    if (hoverBox) return hoverBox;
    hoverBox = document.createElement("div");
    hoverBox.setAttribute("data-clair-inspector-overlay", "1");
    hoverBox.style.cssText = "position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #4f46e5;background:rgba(79,70,229,0.10);border-radius:6px;display:none;transition:transform 80ms ease-out;";
    document.documentElement.appendChild(hoverBox);
    return hoverBox;
  }

  function describeEl(el) {
    var tag = (el.tagName || "div").toLowerCase();
    var idPart = el.id ? "#" + el.id : "";
    var cls = (typeof el.className === "string" ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2) : []);
    var clsPart = cls.length ? "." + cls.join(".") : "";
    return tag + idPart + clsPart;
  }

  document.addEventListener("mousemove", function(ev) {
    if (!active) return;
    var t = ev.target;
    if (!t || !t.getBoundingClientRect || t === document.body || t === document.documentElement) return;
    var r = t.getBoundingClientRect();
    var box = ensureBox();
    box.style.display = "block";
    box.style.left = r.left + "px";
    box.style.top = r.top + "px";
    box.style.width = Math.max(4, r.width) + "px";
    box.style.height = Math.max(4, r.height) + "px";
  }, true);

  document.addEventListener("click", function(ev) {
    if (!active) return;
    var t = ev.target;
    if (!t || t === document.body || t === document.documentElement) return;
    ev.preventDefault();
    ev.stopPropagation();
    active = false;
    if (hoverBox) hoverBox.style.display = "none";
    document.documentElement.style.cursor = "";
    var txt = String(t.innerText || t.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 120);
    var html = String(t.outerHTML || "").slice(0, 1400);
    window.parent.postMessage({
      type: "CLAIR_ARTIFACT_PICK",
      payload: {
        selector: describeEl(t),
        tag: String(t.tagName || "div").toLowerCase(),
        textPreview: txt,
        htmlSnippet: html
      }
    }, "*");
  }, true);

  window.addEventListener("message", function(ev) {
    var d = ev && ev.data;
    if (!d || d.type !== "CLAIR_INSPECTOR_TOGGLE") return;
    active = Boolean(d.active);
    document.documentElement.style.cursor = active ? "crosshair" : "";
    if (!active && hoverBox) hoverBox.style.display = "none";
  });
})();</script>`;
}

export function injectArtifactInspectorHtml(html: string): string {
  if (!html || html.includes(INSPECTOR_MARKER)) return html;
  const script = buildArtifactInspectorScript();
  const bodyClose = /<\/body\s*>/i.exec(html);
  if (bodyClose && bodyClose.index !== undefined) {
    return html.slice(0, bodyClose.index) + script + "\n" + html.slice(bodyClose.index);
  }
  return html + "\n" + script;
}

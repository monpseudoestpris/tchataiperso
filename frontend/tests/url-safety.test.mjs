import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function loadTsModule(relPath) {
  const tsCode = fs.readFileSync(path.join(rootDir, relPath), "utf8");
  const { outputText } = ts.transpileModule(tsCode, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  vm.runInNewContext(outputText, {
    module: mod,
    exports: mod.exports,
    URL,
    encodeURIComponent,
  });
  return mod.exports;
}

const {
  escapeHtmlText,
  safeChatUrlTransform,
  safeExternalHref,
  safeHostname,
  sanitizeSafeVideoEmbedUrl,
  stripInlineScripts,
} = loadTsModule("lib/url-safety.ts");

test("sanitizeSafeVideoEmbedUrl autorise YouTube/Vimeo et bloque javascript:/data:/hôtes arbitraires", () => {
  assert.equal(
    sanitizeSafeVideoEmbedUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
  );
  assert.equal(
    sanitizeSafeVideoEmbedUrl("https://player.vimeo.com/video/12345678"),
    "https://player.vimeo.com/video/12345678",
  );
  assert.equal(sanitizeSafeVideoEmbedUrl("javascript:alert(1)", "data:text/html,<h1>x</h1>"), null);
  assert.equal(sanitizeSafeVideoEmbedUrl("https://evil.example/embed/dQw4w9WgXcQ"), null);
});

test("safeChatUrlTransform conserve les schémas internes monClair et bloque javascript:/data:", () => {
  assert.equal(safeChatUrlTransform("https://example.org/doc"), "https://example.org/doc");
  assert.equal(safeChatUrlTransform("clair-finance://ticker/AAPL.US"), "clair-finance://ticker/AAPL.US");
  assert.equal(safeChatUrlTransform("clair-studio://notes"), "clair-studio://notes");
  assert.equal(safeChatUrlTransform("#vdoc-page:mon-doc:4"), "#vdoc-page:mon-doc:4");
  assert.equal(safeChatUrlTransform("javascript:alert(document.domain)"), "");
  assert.equal(safeChatUrlTransform("data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=="), "");
  assert.equal(safeExternalHref("vbscript:msgbox(1)"), undefined);
});

test("escapeHtmlText, stripInlineScripts et safeHostname protègent contre le DOM XSS et les URL malformées", () => {
  const escaped = escapeHtmlText("Chimie</title><script>alert(1)</script>");
  assert.ok(!escaped.includes("<script>"));
  assert.ok(escaped.includes("&lt;script&gt;"));
  assert.equal(stripInlineScripts("<style>body{}</style><script>evil()</script>"), "<style>body{}</style>");
  assert.equal(safeHostname("not-a-valid-url"), "source");
  assert.equal(safeHostname("https://www.lemonde.fr/economie"), "lemonde.fr");
});

test("BlogEditorialReader, BlogModal, CourseActivitiesPanel, ChatApp et next.config.ts appliquent les gardes T3", () => {
  const readerSrc = fs.readFileSync(path.join(rootDir, "components/blog-editorial-reader.tsx"), "utf8");
  const modalSrc = fs.readFileSync(path.join(rootDir, "components/blog-modal.tsx"), "utf8");
  const bristolSrc = fs.readFileSync(path.join(rootDir, "components/course-activities-panel.tsx"), "utf8");
  const chatSrc = fs.readFileSync(path.join(rootDir, "components/chat-app.tsx"), "utf8");
  const nextCfg = fs.readFileSync(path.join(rootDir, "next.config.ts"), "utf8");

  assert.ok(readerSrc.includes("sanitizeSafeVideoEmbedUrl"));
  assert.ok(modalSrc.includes("sanitizeSafeVideoEmbedUrl"));
  assert.ok(bristolSrc.includes('iframe.setAttribute("sandbox", "allow-same-origin allow-modals")'));
  assert.ok(chatSrc.includes("urlTransform={safeChatUrlTransform}"));
  assert.ok(!chatSrc.includes("urlTransform={url => url}"));
  assert.ok(nextCfg.includes("X-Content-Type-Options"));
  assert.ok(nextCfg.includes("frame-ancestors 'self'"));
});

import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const FRONTEND_ROOT = path.resolve(import.meta.dirname, "..");
const nodeRequire = createRequire(import.meta.url);

function readRel(relPath) {
  return fs.readFileSync(path.join(FRONTEND_ROOT, relPath), "utf8");
}

function loadTsModule(relPath, cache = new Map()) {
  const resolved = path.isAbsolute(relPath) ? relPath : path.join(FRONTEND_ROOT, relPath);
  if (cache.has(resolved)) return cache.get(resolved).exports;
  const source = fs.readFileSync(resolved, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  });
  const mod = { exports: {} };
  cache.set(resolved, mod);
  const localRequire = (specifier) => {
    if (specifier.startsWith(".")) {
      const base = path.resolve(path.dirname(resolved), specifier);
      const candidate = fs.existsSync(`${base}.ts`)
        ? `${base}.ts`
        : fs.existsSync(`${base}.tsx`)
          ? `${base}.tsx`
          : base;
      return loadTsModule(candidate, cache);
    }
    return nodeRequire(specifier);
  };
  vm.runInThisContext(
    `(function(module, exports, require) {\n${transpiled.outputText}\n})`,
    { filename: resolved },
  )(mod, mod.exports, localRequire);
  return mod.exports;
}

test("offline-mode store toggles explicitly, hydrates from server, and api() injects X-Clair-Offline: 1", async () => {
  const storageMap = new Map();
  const prevWindow = globalThis.window;
  const prevFetch = globalThis.fetch;

  const capturedRequests = [];
  globalThis.window = {
    localStorage: {
      getItem: (slot) => (storageMap.has(slot) ? storageMap.get(slot) : null),
      setItem: (slot, val) => storageMap.set(slot, String(val)),
      removeItem: (slot) => storageMap.delete(slot),
    },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  globalThis.fetch = async (url, init = {}) => {
    capturedRequests.push({ url: String(url), headers: init.headers ?? {}, method: init.method ?? "GET" });
    if (String(url).includes("/api/system/offline-mode")) {
      const parsed = init.body ? JSON.parse(String(init.body)) : { offline: false };
      return new Response(JSON.stringify({ offline: Boolean(parsed.offline) }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    const cache = new Map();
    const offlineMod = loadTsModule("lib/offline-mode.ts", cache);
    const apiClientMod = loadTsModule("lib/api-client.ts", cache);

    assert.equal(offlineMod.readOfflineMode(), false);

    await apiClientMod.api("/finance/screener");
    assert.equal(new Headers(capturedRequests.at(-1).headers).get("X-Clair-Offline"), null);

    await offlineMod.setOfflineMode(true);
    assert.equal(offlineMod.readOfflineMode(), true);
    assert.equal(storageMap.get(offlineMod.OFFLINE_MODE_STORAGE_SLOT), "1");

    await apiClientMod.api("/finance/screener");
    assert.equal(new Headers(capturedRequests.at(-1).headers).get("X-Clair-Offline"), "1");

    offlineMod.hydrateOfflineModeFromServer(false);
    assert.equal(offlineMod.readOfflineMode(), false);
    assert.equal(storageMap.get(offlineMod.OFFLINE_MODE_STORAGE_SLOT), "0");
  } finally {
    globalThis.window = prevWindow;
    globalThis.fetch = prevFetch;
  }
});

test("zero automatic navigator.onLine probing and zero blocking Google Fonts in layout or design-tokens", () => {
  const offlineStoreSrc = readRel("lib/offline-mode-store.ts");
  const offlineSrc = readRel("lib/offline-mode.ts");
  const toggleSrc = readRel("components/offline-mode-toggle.tsx");
  assert.doesNotMatch(offlineStoreSrc, /navigator\.onLine/, "offline-mode-store.ts must be 100% user-controlled");
  assert.doesNotMatch(offlineSrc, /navigator\.onLine/, "offline-mode.ts must be 100% user-controlled");
  assert.doesNotMatch(toggleSrc, /navigator\.onLine/, "offline-mode-toggle.tsx must not probe navigator.onLine");

  const tokensCss = readRel("app/design-tokens.css");
  assert.doesNotMatch(tokensCss, /fonts\.googleapis\.com/, "design-tokens.css must not block render on Google Fonts");

  const bookReaderCss = readRel("components/visual-doc-book-reader.module.css");
  assert.doesNotMatch(bookReaderCss, /fonts\.googleapis\.com/, "visual-doc-book-reader.module.css must not block render on Google Fonts");

  const layoutSrc = readRel("app/layout.tsx");
  assert.doesNotMatch(layoutSrc, /fonts\.googleapis\.com/, "layout.tsx must not preconnect unconditionally to Google Fonts");
  assert.match(layoutSrc, /<OnlineFontsLoader\s*\/>/, "layout.tsx must mount conditional OnlineFontsLoader");

  const brainKatex = readRel("lib/brain-html-katex.ts");
  assert.match(brainKatex, /readOfflineMode\(\)\s*\?\s*KATEX_FALLBACK_STYLE/, "brain-html-katex.ts must skip external CDN stylesheet when offline");
});

test("global shells & all Studios expose OfflineModeToggle and DeepSearch skips auto-planning offline", () => {
  const chatApp = readRel("components/chat-app.tsx");
  assert.match(chatApp, /<OfflineModeToggle\s+variant="topbar"\s*\/>/);
  assert.match(chatApp, /hydrateOfflineModeFromServer\(/);

  const standaloneShell = readRel("components/studio-standalone-shell.tsx");
  assert.match(standaloneShell, /<OfflineModeToggle\s+variant="topbar"\s*\/>/);
  assert.match(standaloneShell, /<OfflineModeToggle\s+variant="icon"\s*\/>/);

  const toolsModal = readRel("components/tools-modal.tsx");
  assert.match(toolsModal, /<OfflineModeToggle\s+variant="compact"\s*\/>/);

  const palette = readRel("components/spatial-command-palette.tsx");
  assert.match(palette, /system:toggle-offline/);

  const deepSearch = readRel("components/deep-search-modal.tsx");
  assert.match(deepSearch, /if\s*\(!isOpen\s*\|\|\s*activeTab\s*!==\s*"plan"\s*\|\|\s*!isGoogleModel\s*\|\|\s*isOffline\)\s*return;/);

  const studioModals = [
    "components/brain-studio.tsx",
    "components/language-studio.tsx",
    "components/code-studio.tsx",
    "components/visual-doc-modal.tsx",
    "components/web-page-modal.tsx",
    "components/dynamic-components-modal.tsx",
    "components/presentation-studio-modal.tsx",
    "components/image-studio-modal.tsx",
    "components/sound-studio-modal.tsx",
    "components/video-library-modal.tsx",
    "components/blog-modal.tsx",
    "components/arena-studio-modal.tsx",
    "components/deep-search-modal.tsx",
    "components/hermes-agent-modal.tsx",
  ];
  for (const rel of studioModals) {
    const src = readRel(rel);
    assert.match(src, /<OfflineModeToggle\s+variant="compact"\s*\/>/, `${rel} must mount OfflineModeToggle`);
  }
});

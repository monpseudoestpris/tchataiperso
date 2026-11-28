import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import vm from "node:vm";

const FRONTEND_ROOT = path.resolve(import.meta.dirname, "..");

const source = ts.transpileModule(
  readFileSync(path.join(FRONTEND_ROOT, "lib/model-catalog-diff.ts"), "utf8"),
  {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  },
).outputText;

const mod = {};
vm.runInThisContext(`(function(exports, require) { ${source}\n})`)(mod, () => ({
  useEffect: () => {},
  useMemo: (fn) => fn(),
  useState: (init) => [typeof init === "function" ? init() : init, () => {}],
  useSyncExternalStore: (_sub, getSnap) => getSnap(),
}));

const originals = { window: global.window, CustomEvent: global.CustomEvent, Event: global.Event };
after(() => {
  for (const [key, value] of Object.entries(originals)) {
    if (value === undefined) delete global[key];
    else global[key] = value;
  }
});

let storageValues;
beforeEach(() => {
  storageValues = new Map();
  global.window = new EventTarget();
  window.localStorage = {
    getItem: (key) => storageValues.get(key) ?? null,
    setItem: (key, value) => storageValues.set(key, String(value)),
    removeItem: (key) => storageValues.delete(key),
  };
  global.Event = class Event {
    constructor(type) {
      this.type = type;
    }
  };
  global.CustomEvent = class CustomEvent extends global.Event {
    constructor(type, params = {}) {
      super(type);
      this.detail = params.detail;
    }
  };
});

test("syncModelCatalogOnLoad initializes baseline without marking existing models as new", () => {
  const initial = [
    { id: "openai/gpt-6-astra", created: 1_760_000_000 },
    { id: "google/gemini-3.8-flash", created: 1_760_100_000 },
  ];
  const snap = mod.syncModelCatalogOnLoad(initial, "llm", 1_760_200_000_000);
  assert.deepEqual(snap.knownIds, ["openai/gpt-6-astra", "google/gemini-3.8-flash"]);
  assert.deepEqual(snap.newIds, []);
  assert.equal(snap.detectedAt, null);
});

test("syncModelCatalogOnLoad detects models added between two sessions", () => {
  const day1 = [{ id: "openai/gpt-6-astra" }];
  mod.syncModelCatalogOnLoad(day1, "llm", 1_760_000_000_000);

  const day2 = [
    { id: "openai/gpt-6-astra" },
    { id: "anthropic/claude-4.5-opus" },
  ];
  const snap = mod.syncModelCatalogOnLoad(day2, "llm", 1_760_010_000_000);
  assert.deepEqual(snap.newIds, ["anthropic/claude-4.5-opus"]);
  assert.deepEqual(snap.knownIds, ["openai/gpt-6-astra", "anthropic/claude-4.5-opus"]);
});

test("beginCatalogRefresh + completeCatalogRefresh capture newly added models and names", () => {
  const before = [
    { id: "model-a", name: "Model A" },
    { id: "model-b", name: "Model B" },
  ];
  mod.syncModelCatalogOnLoad(before, "llm", 1_760_000_000_000);
  mod.beginCatalogRefresh(before, "llm");
  assert.equal(mod.hasPendingCatalogRefresh("llm"), true);

  const afterList = [
    { id: "model-a", name: "Model A", created: 1_759_000_000 },
    { id: "model-b", name: "Model B", created: 1_759_500_000 },
    { id: "model-c-new", name: "Qwen 4 Max", created: 1_760_000_100 },
  ];
  const outcome = mod.completeCatalogRefresh(afterList, "llm", 1_760_000_200_000);

  assert.equal(mod.hasPendingCatalogRefresh("llm"), false);
  assert.equal(outcome.status, "found_new");
  assert.deepEqual(outcome.addedNowIds, ["model-c-new"]);
  assert.deepEqual(outcome.addedNowNames, ["Qwen 4 Max"]);
  assert.deepEqual(mod.getLastRefreshOutcome("llm")?.addedNowIds, ["model-c-new"]);
});

test("reconcileCatalogAfterRefresh preserves session-new models when clicking refresh right after startup", () => {
  mod.syncModelCatalogOnLoad([{ id: "model-a" }], "llm", 1_760_000_000_000);
  const startupModels = [{ id: "model-a" }, { id: "model-b-added-today", name: "Gemini 4 Flash" }];
  mod.syncModelCatalogOnLoad(startupModels, "llm", 1_760_003_600_000);

  const outcome = mod.reconcileCatalogAfterRefresh(
    startupModels.map((m) => m.id),
    startupModels,
    "llm",
    1_760_003_610_000,
  );

  assert.equal(outcome.status, "found_session_new");
  assert.deepEqual(outcome.addedNowIds, []);
  assert.deepEqual(outcome.activeNewIds, ["model-b-added-today"]);
  assert.deepEqual(outcome.activeNewNames, ["Gemini 4 Flash"]);
});

test("getRecentModelIds and formatModelReleaseDate identify recent OpenRouter releases", () => {
  const nowSec = 1_764_300_000;
  const models = [
    { id: "old-model", created: nowSec - 45 * 86_400 },
    { id: "three-days-ago", created: nowSec - 3 * 86_400 },
    { id: "today-model", created: nowSec - 1_200 },
  ];
  const recent = mod.getRecentModelIds(models, nowSec * 1000);
  assert.deepEqual(recent, ["today-model", "three-days-ago"]);
  assert.equal(mod.formatModelReleaseDate(nowSec - 1_200, nowSec * 1000), "Aujourd'hui");
  assert.equal(mod.formatModelReleaseDate(nowSec - 86_400, nowSec * 1000), "Hier");
  assert.equal(mod.formatModelReleaseDate(nowSec - 3 * 86_400, nowSec * 1000), "il y a 3 j");
});

test("all 3 model selection modals and standalone shell wire catalog refresh & new model views", () => {
  for (const rel of [
    "components/model-modal.tsx",
    "components/image-model-modal.tsx",
    "components/model-picker-modal.tsx",
  ]) {
    const src = readFileSync(path.join(FRONTEND_ROOT, rel), "utf8");
    assert.match(src, /useModelCatalogTracker/, `${rel} must use useModelCatalogTracker`);
    assert.match(src, /beginCatalogRefresh/, `${rel} must call beginCatalogRefresh on refresh`);
    assert.match(src, /Nouveau/, `${rel} must render New model badges/status`);
  }

  const shellSrc = readFileSync(path.join(FRONTEND_ROOT, "components/studio-standalone-shell.tsx"), "utf8");
  assert.match(shellSrc, /\/models\?refresh=true/, "StudioStandaloneShell must bypass cache with ?refresh=true");
  assert.match(shellSrc, /\/images\/models\?force_refresh=true/, "StudioStandaloneShell must bypass image cache with ?force_refresh=true");
});

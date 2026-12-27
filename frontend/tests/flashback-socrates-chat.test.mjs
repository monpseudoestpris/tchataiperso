import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import ts from "typescript";

const frontendRoot = path.resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.url);

function loadChatStreamsStoreModule() {
  const fullPath = path.join(frontendRoot, "lib/flashback/chatStreamsStore.ts");
  const source = fs.readFileSync(fullPath, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const moduleObj = { exports: {} };
  const sandbox = {
    module: moduleObj,
    exports: moduleObj.exports,
    require: (id) => {
      if (id === "react") {
        return { useSyncExternalStore: () => null };
      }
      return require(id);
    },
    fetch: globalThis.fetch,
    TextDecoder: globalThis.TextDecoder,
    console,
    Date,
    Math,
    Set,
    Map,
  };
  vm.runInNewContext(transpiled, sandbox, { filename: fullPath });
  return moduleObj.exports;
}

test("ChatStreamsStore.ensureSocratesOpener ouvre une session, persiste les quick_replies et reste idempotent", async () => {
  const { ChatStreamsStore } = loadChatStreamsStoreModule();
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, method: init?.method ?? "GET" });
    if (url === "/api/flashback/chats" && init?.method === "POST") {
      return {
        ok: true,
        status: 201,
        json: async () => ({
          id: "sess-soc-1",
          theme_id: "theme-1",
          persona: "socrates",
          title: "Session socrates",
          allow_off_course: false,
        }),
      };
    }
    if (url === "/api/flashback/chats/sess-soc-1/opener" && init?.method === "POST") {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          created: true,
          message: {
            id: "msg-1",
            role: "assistant",
            content_markdown: "Un gland de 10 g devient un chêne de 5 tonnes. D'où vient sa masse ?",
            verified_anchors: [],
            quick_replies: ["De la terre", "De l'eau", "De l'air", "Franchement, aucune idée 🤷"],
            is_absent_from_course: false,
            includes_off_course_supplement: false,
            model_id: "demo/socrates-opener",
          },
          socrates_progress: {
            current_turn: 1,
            max_turns: 4,
            stage_label: "L'énigme",
            bridge_ready: false,
          },
        }),
      };
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const store = new ChatStreamsStore(fakeFetch);
  await store.ensureSocratesOpener("theme-1", 5);
  await store.ensureSocratesOpener("theme-1", 5);

  assert.equal(calls.length, 2);
  const ch = store.getChannel("theme-1", "socrates");
  assert.equal(ch.opening, false);
  assert.equal(ch.messages.length, 1);
  assert.deepEqual(ch.messages[0].quick_replies, [
    "De la terre",
    "De l'eau",
    "De l'air",
    "Franchement, aucune idée 🤷",
  ]);
  assert.equal(ch.socratesProgress.current_turn, 1);
  assert.equal(ch.socratesProgress.bridge_ready, false);
});

test("ChatPersonasPanel câble l'ordre Socrate en tête, quick replies, progression 4 temps et pont vers le cours", () => {
  const panelSrc = fs.readFileSync(
    path.join(frontendRoot, "components/flashback/ChatPersonasPanel.tsx"),
    "utf8",
  );
  const shellSrc = fs.readFileSync(
    path.join(frontendRoot, "components/flashback/StudioShell.tsx"),
    "utf8",
  );

  const socIdx = panelSrc.indexOf('id: "socrates"');
  const profIdx = panelSrc.indexOf('id: "professor"');
  assert.ok(socIdx !== -1 && profIdx !== -1 && socIdx < profIdx, "Socrate doit être en 1re position");
  assert.match(panelSrc, /ensurePersonaOpener/);
  assert.match(panelSrc, /quick_replies/);
  assert.match(panelSrc, /bridge_ready/);
  assert.match(panelSrc, /Ouvrir le cours/);
  assert.match(panelSrc, /Continuer avec Le Professeur/);
  assert.match(shellSrc, /onOpenCourse=\{\(\) => setActiveModule\("courses"\)\}/);
});

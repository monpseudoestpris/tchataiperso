import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function loadTsModule(relPath, extraGlobals = {}) {
  const filePath = path.resolve(rootDir, relPath);
  const source = fs.readFileSync(filePath, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  const context = {
    module: mod,
    exports: mod.exports,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    JSON,
    ...extraGlobals,
  };
  vm.runInNewContext(transpiled.outputText, context);
  return mod.exports;
}

test("studio-standalone-registry resolves canonical slugs, aliases and query URLs cleanly", () => {
  const reg = loadTsModule("lib/studio-standalone-registry.ts");

  assert.equal(reg.STANDALONE_STUDIO_SPECS.length, 21);
  assert.equal(reg.resolveStandaloneStudio("deco")?.slug, "interior");
  assert.equal(reg.resolveStandaloneStudio("interieur")?.slug, "interior");
  assert.equal(reg.resolveStandaloneStudio("lecteur")?.slug, "doc-reader");
  assert.equal(reg.resolveStandaloneStudio("pdf")?.slug, "doc-reader");
  assert.equal(reg.resolveStandaloneStudio("ecriture")?.slug, "writing");
  assert.equal(reg.resolveStandaloneStudio("atelier")?.slug, "writing");
  assert.equal(reg.resolveStandaloneStudio("livre")?.slug, "books");
  assert.equal(reg.resolveStandaloneStudio("lecture")?.slug, "books");
  assert.equal(reg.resolveStandaloneStudio("peinture")?.slug, "miniature-paint");
  assert.equal(reg.resolveStandaloneStudio("figurine")?.slug, "miniature-paint");
  assert.equal(reg.resolveStandaloneStudio("arene")?.slug, "arena");
  assert.equal(reg.resolveStandaloneStudio("study")?.slug, "learn");
  assert.equal(reg.resolveStandaloneStudio("langues")?.slug, "language");
  assert.equal(reg.resolveStandaloneStudio("coder")?.slug, "code");
  assert.equal(reg.resolveStandaloneStudio("cerveau")?.slug, "notes");
  assert.equal(reg.resolveStandaloneStudio("finance")?.slug, "finance");
  assert.equal(reg.resolveStandaloneStudio("SCREENER")?.slug, "finance");
  assert.equal(reg.resolveStandaloneStudio("youtube")?.slug, "videos");
  assert.equal(reg.resolveStandaloneStudio("livret")?.slug, "visual-docs");
  assert.equal(reg.resolveStandaloneStudio("unknown-studio"), null);

  assert.equal(
    reg.buildStandaloneStudioHref("finance", { symbol: "AI.PA", tab: "screener", q: "  " }),
    "/studio/finance?symbol=AI.PA&tab=screener",
  );

  assert.equal(
    reg.buildStandaloneHrefFromToolAction({
      studio: "finance",
      title: "Ouvrir Screener",
      query: "MC.PA",
      tab: "fundamentals",
    }),
    "/studio/finance?symbol=MC.PA&tab=fundamentals",
  );

  // Tchat interne non détachable (ex. toolbox / memories) renvoie null
  assert.equal(
    reg.buildStandaloneHrefFromToolAction({
      studio: "toolbox",
      title: "Boîte à outils",
    }),
    null,
  );
});

test("cross-tab-bridge delivers to single active Chat tab and falls back to handoff storage when none open", async () => {
  class MockBroadcastHub {
    constructor() {
      this.channels = new Map();
    }
    createClass() {
      const { channels } = this;
      return class FakeBroadcastChannel {
        constructor(name) {
          this.name = name;
          this.onmessage = null;
          this.closed = false;
          if (!channels.has(name)) channels.set(name, new Set());
          channels.get(name).add(this);
        }
        postMessage(data) {
          if (this.closed) return;
          const peers = Array.from(channels.get(this.name) ?? []);
          const cloned = JSON.parse(JSON.stringify(data));
          for (const peer of peers) {
            if (peer !== this && !peer.closed && typeof peer.onmessage === "function") {
              setTimeout(() => {
                if (!peer.closed && typeof peer.onmessage === "function") {
                  peer.onmessage({ data: cloned });
                }
              }, 2);
            }
          }
        }
        close() {
          this.closed = true;
          channels.get(this.name)?.delete(this);
        }
      };
    }
  }

  const hub = new MockBroadcastHub();
  const BroadcastChannelMock = hub.createClass();
  const storageMap = new Map();
  let openedUrls = [];

  const makeWindow = () => ({
    localStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: (k) => storageMap.delete(k),
    },
    open: (url) => {
      openedUrls.push(url);
      return {};
    },
  });

  let counter = 0;
  const cryptoGen = () => ({
    randomUUID: () => `uuid_${++counter}`,
  });

  // Onglet 1 (Tchat principal visible) + Onglet 2 (Tchat secondaire masqué) + Onglet 3 (Studio Finance)
  const chatTab1 = loadTsModule("lib/cross-tab-bridge.ts", {
    window: makeWindow(),
    BroadcastChannel: BroadcastChannelMock,
    crypto: cryptoGen(),
  });
  const chatTab2 = loadTsModule("lib/cross-tab-bridge.ts", {
    window: makeWindow(),
    BroadcastChannel: BroadcastChannelMock,
    crypto: cryptoGen(),
  });
  const financeTab = loadTsModule("lib/cross-tab-bridge.ts", {
    window: makeWindow(),
    BroadcastChannel: BroadcastChannelMock,
    crypto: cryptoGen(),
  });

  const tab1Received = [];
  const tab2Received = [];

  const id1 = chatTab1.getTabInstanceId();
  const id2 = chatTab2.getTabInstanceId();

  const unsub1 = chatTab1.subscribeCrossTabMessages((msg, reply) => {
    if (msg.type === "ping_chat") {
      reply({ type: "ack_chat", requestId: msg.requestId, responderId: id1, isVisible: true });
    } else if (msg.type === "chat_command" && msg.targetResponderId === id1) {
      tab1Received.push(msg.payload);
      reply({ type: "ack_command", requestId: msg.requestId, responderId: id1 });
    }
  });

  const unsub2 = chatTab2.subscribeCrossTabMessages((msg, reply) => {
    if (msg.type === "ping_chat") {
      reply({ type: "ack_chat", requestId: msg.requestId, responderId: id2, isVisible: false });
    } else if (msg.type === "chat_command" && msg.targetResponderId === id2) {
      tab2Received.push(msg.payload);
      reply({ type: "ack_command", requestId: msg.requestId, responderId: id2 });
    }
  });

  // 1) Avec 2 onglets Tchat ouverts, seul l'onglet visible (Tab 1) reçoit la commande !
  const liveRes = await financeTab.dispatchToChatTab(
    { kind: "insert_draft", text: "Analyse AI.PA", sourceLabel: "Finance" },
    { pingTimeoutMs: 60 },
  );
  assert.deepEqual({ ...liveRes }, { deliveredToLiveTab: true, openedNewChatTab: false });
  assert.equal(tab1Received.length, 1);
  assert.equal(tab1Received[0].text, "Analyse AI.PA");
  assert.equal(tab2Received.length, 0);
  assert.equal(openedUrls.length, 0);

  // 2) Fermeture des onglets Tchat -> repli automatique vers localStorage + window.open("/?handoff=1")
  unsub1();
  unsub2();

  const fallbackRes = await financeTab.dispatchToChatTab(
    { kind: "insert_draft", text: "Brouillon orphelin", sourceLabel: "Screener" },
    { pingTimeoutMs: 35 },
  );
  assert.deepEqual({ ...fallbackRes }, { deliveredToLiveTab: false, openedNewChatTab: true });
  assert.deepEqual([...openedUrls], ["/?handoff=1"]);

  // Consommation unique par le nouvel onglet Tchat
  const consumed = chatTab1.consumePendingChatHandoff();
  assert.equal(consumed?.kind, "insert_draft");
  assert.equal(consumed?.text, "Brouillon orphelin");
  assert.equal(chatTab1.consumePendingChatHandoff(), null);
});

test("Standalone Studio shell and multi-tab UI triggers obey modern-ui, a11y and DOM nesting invariants", () => {
  const shellSrc = fs.readFileSync(path.join(rootDir, "components/studio-standalone-shell.tsx"), "utf8");
  const shellCss = fs.readFileSync(path.join(rootDir, "components/studio-standalone-shell.module.css"), "utf8");
  const toolsSrc = fs.readFileSync(path.join(rootDir, "components/tools-modal.tsx"), "utf8");
  const toolsCss = fs.readFileSync(path.join(rootDir, "components/tools-modal.module.css"), "utf8");
  const cardSrc = fs.readFileSync(path.join(rootDir, "components/chat-tool-action-card.tsx"), "utf8");
  const regSrc = fs.readFileSync(path.join(rootDir, "lib/studio-standalone-registry.ts"), "utf8");
  const bridgeSrc = fs.readFileSync(path.join(rootDir, "lib/cross-tab-bridge.ts"), "utf8");

  // 1. Zéro `: any` sur tous les nouveaux modules et composants touchés
  for (const src of [shellSrc, toolsSrc, cardSrc, regSrc, bridgeSrc]) {
    assert.doesNotMatch(src, /:\s*any\b/);
  }

  // 2. Zéro `transition: all`, zéro couleur hex brute dans le nouveau module CSS, support reduced-motion
  assert.doesNotMatch(shellCss, /transition\s*:\s*all/i);
  assert.doesNotMatch(toolsCss, /transition\s*:\s*all/i);
  assert.doesNotMatch(shellCss, /#[0-9a-fA-F]{3,8}\b/);
  assert.match(shellCss, /prefers-reduced-motion:\s*reduce/);
  assert.match(toolsCss, /prefers-reduced-motion:\s*reduce/);

  // 3. Sécurité DOM & contrat API : /auth/session (jamais /auth/me), LanHttpsSwitchButton, rel="noopener noreferrer", 0 <a> dans <button>
  assert.match(shellSrc, /"\/auth\/session"/);
  assert.doesNotMatch(shellSrc, /"\/auth\/me"/);
  assert.match(shellSrc, /<LanHttpsSwitchButton/);
  assert.match(toolsSrc, /target="_blank"/);
  assert.match(toolsSrc, /rel="noopener noreferrer"/);
  assert.doesNotMatch(toolsSrc, /<button[^>]*>[\s\S]*?<a\s[\s\S]*?<\/button>/);
});

test("VisualDoc standalone chat/voice handoff stashes compact summary and navigates current tab to /?handoff=1", () => {
  const shellSrc = fs.readFileSync(path.join(rootDir, "components/studio-standalone-shell.tsx"), "utf8");
  const modalSrc = fs.readFileSync(path.join(rootDir, "components/visual-doc-modal.tsx"), "utf8");
  const chatSrc = fs.readFileSync(path.join(rootDir, "components/chat-app.tsx"), "utf8");

  assert.match(modalSrc, /function toCompactVisualDocSummary/);
  assert.match(modalSrc, /toCompactVisualDocSummary\(activeDetail\)/);
  assert.match(shellSrc, /stashPendingChatHandoff\(payload\)/);
  assert.match(shellSrc, /router\.push\("\/\?handoff=1"\)/);
  assert.match(shellSrc, /navigateToChatWithPayload\(\{\s*kind:\s*"start_chat_with_visual_doc"/);
  assert.match(chatSrc, /if \(payload\.kind === "start_chat_with_visual_doc"\) \{\s*conversationIdRef\.current = null;/);
  // Vocal Plein Écran depuis un Document Illustré ouvre le mode dédié (ChatFocusDiscussionModal), jamais Jarvis/Einstein
  assert.match(chatSrc, /if \(payload\.openVoiceFullscreen\) \{\s*setFocusDiscussionOpen\(true\);/);
  const focusSrc = fs.readFileSync(path.join(rootDir, "components/chat-focus-discussion-modal.tsx"), "utf8");
  assert.match(focusSrc, /activeVisualDocs\?: VisualDocSummary\[\]/);
  assert.match(focusSrc, /linkifyPageCitations\(/);
  assert.match(focusSrc, /parsePageCitationHref\(/);
});


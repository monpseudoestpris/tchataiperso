import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

test("ChatStudioDispatcher covers all monClair studios, slash commands and clair-studio:// protocol", () => {
  const dispatcherSrc = fs.readFileSync(
    path.join(rootDir, "lib", "chat-studio-dispatcher.ts"),
    "utf8",
  );
  const cardSrc = fs.readFileSync(
    path.join(rootDir, "components", "chat-tool-action-card.tsx"),
    "utf8",
  );
  const cardCss = fs.readFileSync(
    path.join(rootDir, "components", "chat-tool-action-card.module.css"),
    "utf8",
  );
  const chatAppSrc = fs.readFileSync(
    path.join(rootDir, "components", "chat-app.tsx"),
    "utf8",
  );
  const apiSrc = fs.readFileSync(
    path.join(rootDir, "lib", "api.ts"),
    "utf8",
  );

  // 1. Couverture exhaustive des Studios & commandes `/`
  const expectedStudios = [
    "presentations",
    "pages",
    "components",
    "finance",
    "videos",
    "sound",
    "images",
    "visual_docs",
    "deep_search",
    "learn",
    "study",
    "canvas",
    "blogs",
    "multi_agent",
    "hermes",
    "topics",
    "memories",
    "skills",
    "voice_fullscreen",
    "toolbox",
  ];
  for (const studio of expectedStudios) {
    assert.match(dispatcherSrc, new RegExp(`"${studio}"`));
    assert.match(chatAppSrc, new RegExp(`case "${studio}":`));
  }

  for (const cmd of [
    "presentation",
    "pages",
    "app",
    "finance",
    "screener",
    "youtube",
    "musique",
    "son",
    "image",
    "svg",
    "livret",
    "deepsearch",
    "cours",
    "reviser",
    "canvas",
    "blog",
    "conseil",
    "hermes",
    "espace",
    "vocal",
    "outils",
  ]) {
    assert.match(dispatcherSrc, new RegExp(`command:\\s*"${cmd}"`));
  }

  // 2. Câblage SSE `tool_action` + cartes persistantes `clair_studio` + liens `clair-studio://`
  assert.match(apiSrc, /type:\s*"tool_action"/);
  assert.match(chatAppSrc, /event\.type\s*===\s*"tool_action"/);
  assert.match(chatAppSrc, /<ChatToolActionCards/);
  assert.match(chatAppSrc, /<SlashCommandMenu/);
  assert.match(dispatcherSrc, /clair-studio:\/\//);

  // 3. Invariants modern-ui : 0 `transition: all`, 0 hex brut dans le module CSS, reduced-motion et 0 `: any`
  assert.doesNotMatch(cardCss, /transition\s*:\s*all/i);
  assert.doesNotMatch(cardCss, /#[0-9a-fA-F]{3,8}\b/);
  assert.match(cardCss, /prefers-reduced-motion:\s*reduce/);
  assert.doesNotMatch(dispatcherSrc, /:\s*any\b/);
  assert.doesNotMatch(cardSrc, /:\s*any\b/);
});

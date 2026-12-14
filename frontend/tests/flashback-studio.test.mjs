import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

test("Flashback themes CSS is strictly scoped to .flashbackStudioRoot with Auto (clAIr) default and zero global selectors", () => {
  const css = fs.readFileSync(path.join(root, "app", "flashback-themes.css"), "utf8");
  const themesTs = fs.readFileSync(path.join(root, "lib", "flashback", "themes.ts"), "utf8");
  const layoutTsx = fs.readFileSync(path.join(root, "app", "layout.tsx"), "utf8");

  assert.match(css, /\.flashbackStudioRoot/);
  assert.match(css, /\.flashbackStudioRoot\[data-fb-theme="auto"\]/);
  assert.match(css, /\.flashbackStudioRoot\[data-fb-theme="obsidian-gold"\]/);
  assert.doesNotMatch(css, /(?:^|\n)\s*(?:html|body|:root|\*)\s*\{/);

  assert.match(themesTs, /export const DEFAULT_THEME_ID:\s*ThemeId\s*=\s*"auto"/);
  assert.match(themesTs, /name:\s*"Auto \(clAIr\)"/);

  assert.match(layoutTsx, /Fredoka-Variable-latin\.woff2/);
  assert.match(layoutTsx, /Caveat-Variable-latin\.woff2/);
  assert.match(layoutTsx, /PatrickHand-Regular-latin\.woff2/);
  assert.match(layoutTsx, /import "\.\/flashback-themes\.css"/);
});

test("Flashback IndexedDB offline stores and outboxes are isolated by user_id and disposed on switch", () => {
  const storeTs = fs.readFileSync(path.join(root, "lib", "flashback", "localFirstStore.ts"), "utf8");
  const audioTs = fs.readFileSync(path.join(root, "lib", "flashback", "audioChunkOutbox.ts"), "utf8");
  const shellTsx = fs.readFileSync(path.join(root, "components", "flashback", "StudioShell.tsx"), "utf8");

  assert.match(storeTs, /const IDB_PREFIX = "clair_fb_ws_v2"/);
  assert.match(storeTs, /export function buildWorkspaceIdbName\(userId\?:\s*string \| null\)/);
  assert.match(storeTs, /async dispose\(\):\s*Promise<void>/);

  assert.match(audioTs, /const AUDIO_IDB_PREFIX = "clair_fb_audio_v2"/);
  assert.match(audioTs, /export function buildAudioIdbName\(userId\?:\s*string \| null\)/);
  assert.match(audioTs, /async dispose\(\):\s*Promise<void>/);

  assert.match(shellTsx, /new LocalFirstWorkspaceEngine\(\{\s*userId:\s*user\.id\s*\}\)/);
  assert.match(shellTsx, /backgroundJobsStore\.resetForUserSwitch\(\)/);
  assert.match(shellTsx, /chatStreamsStore\.resetForUserSwitch\(\)/);
  assert.doesNotMatch(shellTsx, /document\.documentElement\.setAttribute\("data-theme"/);
});

test("Flashback clAIr Bridges, Presentation Studio bridge, and SSE tutor route handler are wired", () => {
  const bridgesApi = fs.readFileSync(path.join(root, "lib", "flashback", "bridgesApi.ts"), "utf8");
  const bridgesModal = fs.readFileSync(
    path.join(root, "components", "flashback", "ClairBridgesModal.tsx"),
    "utf8",
  );
  const studioPanel = fs.readFileSync(
    path.join(root, "components", "flashback", "StudioAndMasteryPanel.tsx"),
    "utf8",
  );
  const sseRoute = fs.readFileSync(
    path.join(root, "app", "api", "flashback", "chats", "[sessionId]", "messages", "route.ts"),
    "utf8",
  );

  assert.match(bridgesApi, /\/api\/flashback\/bridges\/from-conversation/);
  assert.match(bridgesApi, /\/api\/flashback\/bridges\/from-visual-doc/);
  assert.match(bridgesApi, /\/api\/flashback\/bridges\/from-brain/);
  assert.match(bridgesApi, /\/api\/flashback\/bridges\/to-brain/);
  assert.match(bridgesApi, /\/share-family/);
  assert.match(bridgesApi, /\/export-to-clair-presentations/);
  assert.match(bridgesApi, /\/api\/flashback\/backup-zip\/restore/);

  assert.match(bridgesModal, /Ponts Écosystème clAIr & Sauvegarde/);
  assert.match(studioPanel, /Ouvrir dans Studio Présentations/);
  assert.match(sseRoute, /X-Accel-Buffering.*no/);
});

test("RecitationLab 10x10 is integrated inside WorkshopsPanel with VoiceRecorderButton, TTS, and 1-click FSRS card creation", () => {
  const reciteTsx = fs.readFileSync(
    path.join(root, "components", "flashback", "RecitationLab.tsx"),
    "utf8",
  );
  const workshopsTsx = fs.readFileSync(
    path.join(root, "components", "flashback", "WorkshopsPanel.tsx"),
    "utf8",
  );

  assert.match(reciteTsx, /VoiceRecorderButton/);
  assert.match(reciteTsx, /synthesizeSpeech/);
  assert.match(reciteTsx, /createFlashcardFromRecitationSession/);
  assert.match(workshopsTsx, /Réciter 10×10/);
  assert.match(workshopsTsx, /<RecitationLab/);
});

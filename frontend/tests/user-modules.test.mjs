import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, "..");

function readSrc(relPath) {
  return fs.readFileSync(path.join(FRONTEND_DIR, relPath), "utf8");
}

test("user-modules.ts définit exactement les 16 modules alignés sur le registre backend", () => {
  const src = readSrc("lib/user-modules.ts");
  const backendSrc = fs.readFileSync(
    path.resolve(FRONTEND_DIR, "..", "backend/app/user_modules.py"),
    "utf8",
  );

  const frontendIds = [...src.matchAll(/id:\s*"([a-z-]+)",\s*\n\s*title:/g)].map((m) => m[1]);
  const backendBlock = backendSrc.match(/USER_MODULE_IDS:\s*tuple\[str,\s*\.\.\.\]\s*=\s*\(([\s\S]*?)\)/);
  assert.ok(backendBlock, "USER_MODULE_IDS introuvable dans backend/app/user_modules.py");
  const backendIds = [...backendBlock[1].matchAll(/"([a-z-]+)"/g)].map((m) => m[1]);

  assert.equal(frontendIds.length, 16, "16 modules attendus côté frontend");
  assert.deepEqual(frontendIds, backendIds, "Les listes frontend et backend doivent être strictement identiques");
});

test("SettingsModal intègre SettingsModulesSection et envoie disabled_modules", () => {
  const settingsSrc = readSrc("components/settings-modal.tsx");
  assert.match(settingsSrc, /<SettingsModulesSection/);
  assert.match(settingsSrc, /disabled_modules:\s*disabledModules/);

  const sectionSrc = readSrc("components/settings-modules-section.tsx");
  assert.match(sectionSrc, /type="checkbox"/);
  assert.match(sectionSrc, /Tout activer/);
  assert.match(sectionSrc, /Tout désactiver/);
});

test("ToolsModal, ChatApp, WelcomeStage, CommandPalette et StudioStandaloneShell respectent disabledModules", () => {
  const toolsSrc = readSrc("components/tools-modal.tsx");
  assert.match(toolsSrc, /disabledModules\s*=\s*\[\]/);
  assert.match(toolsSrc, /\.filter\(isCardVisible\)/);
  assert.match(toolsSrc, /\.filter\(\(grp\)\s*=>\s*grp\.cards\.length\s*>\s*0\)/);
  assert.match(toolsSrc, /isModuleEnabled\(disabledModules,\s*"components"\)/);

  const chatAppSrc = readSrc("components/chat-app.tsx");
  assert.match(chatAppSrc, /\{financeModuleEnabled\s*&&\s*\(\s*<EarningsTodayAlertModal/);
  assert.match(chatAppSrc, /disabledModules=\{userDisabledModules\}/);

  const welcomeSrc = readSrc("components/spatial-welcome-stage.tsx");
  assert.match(welcomeSrc, /isModuleEnabled\(disabledModules,\s*"finance"\)/);

  const paletteSrc = readSrc("components/spatial-command-palette.tsx");
  assert.match(paletteSrc, /isModuleEnabled\(disabledList,\s*"finance"\)/);

  const shellSrc = readSrc("components/studio-standalone-shell.tsx");
  assert.match(shellSrc, /Module désactivé/);
  assert.match(shellSrc, /Réactiver ce module/);
});

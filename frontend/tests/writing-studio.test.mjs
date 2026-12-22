import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");

test("Studio Création Littéraire enregistré dans user-modules, standalone-registry et slash commands", () => {
  const userModules = fs.readFileSync(path.join(ROOT, "lib/user-modules.ts"), "utf8");
  assert.match(userModules, /id:\s*"writing"/);

  const registry = fs.readFileSync(path.join(ROOT, "lib/studio-standalone-registry.ts"), "utf8");
  assert.match(registry, /slug:\s*"writing"/);
  assert.match(registry, /"ecriture"/);

  const dispatcher = fs.readFileSync(path.join(ROOT, "lib/chat-studio-dispatcher.ts"), "utf8");
  assert.match(dispatcher, /command:\s*"ecriture"/);
  assert.match(dispatcher, /command:\s*"atelier"/);
  assert.match(dispatcher, /command:\s*"roman"/);
});

test("Composants Writing Studio (TipTap, 3 modes, lexique, 10 écrivains, Banana 3) présents et câblés", () => {
  for (const rel of [
    "lib/writing-api.ts",
    "lib/writing-local-fs.ts",
    "components/writing-editor.tsx",
    "components/writing-sidebar.tsx",
    "components/writing-review-panel.tsx",
    "components/writing-writers-panel.tsx",
    "components/writing-lexicon-panel.tsx",
    "components/writing-workshop-panel.tsx",
    "components/writing-auto-story-panel.tsx",
    "components/writing-studio-modal.tsx",
    "components/writing-studio.module.css",
  ]) {
    assert.equal(fs.existsSync(path.join(ROOT, rel)), true, `Fichier manquant : ${rel}`);
  }

  const standaloneShell = fs.readFileSync(path.join(ROOT, "components/studio-standalone-shell.tsx"), "utf8");
  assert.match(standaloneShell, /WritingStudioModal/);
  assert.match(standaloneShell, /spec\.slug === "writing"/);

  const modalSrc = fs.readFileSync(path.join(ROOT, "components/writing-studio-modal.tsx"), "utf8");
  assert.match(modalSrc, /styles\.standaloneWrapper/);
});

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function loadArtifactsModule() {
  const source = ts.transpileModule(
    fs.readFileSync(path.join(rootDir, "lib", "artifacts.ts"), "utf8"),
    { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS } },
  ).outputText;
  const mod = { exports: {} };
  vm.runInThisContext(`(function(exports, require, module) { ${source}\n})`)(
    mod.exports,
    () => ({}),
    mod,
  );
  return mod.exports;
}

test("Unified Artifact Pattern (<clair-artifact>, v1..vN versioning, Click-to-Edit ADR-0006 & modern-ui invariants)", () => {
  const {
    parseMessageArtifacts,
    collectConversationArtifactVersions,
    injectArtifactInspectorHtml,
  } = loadArtifactsModule();

  // 1. Streaming partial <clair-artifact> strips raw code from chat prose
  const partialMsg =
    'Voici votre simulateur interactif :\n\n<clair-artifact id="sim-immo" type="html" title="Simulateur Prêt">\n<!doctype html><html><body><h1>En cours';
  const parsedPartial = parseMessageArtifacts(partialMsg, true);
  assert.equal(parsedPartial.artifacts.length, 1);
  assert.equal(parsedPartial.artifacts[0].id, "sim-immo");
  assert.equal(parsedPartial.artifacts[0].streaming, true);
  assert.doesNotMatch(parsedPartial.strippedMarkdown, /<!doctype html>/i);
  assert.match(parsedPartial.strippedMarkdown, /Voici votre simulateur/);

  // 2. Closed <clair-artifact> + v1 -> v2 versioning across messages
  const msg1 =
    'Version initiale.\n<clair-artifact id="sim-immo" type="html" title="Simulateur Prêt"><html><body>v1</body></html></clair-artifact>';
  const msg2 =
    'Mise à jour avec inflation.\n<clair-artifact id="sim-immo" type="html" title="Simulateur Prêt"><html><body>v2</body></html></clair-artifact>';
  const versionsMap = collectConversationArtifactVersions([
    { id: "m1", role: "assistant", content: msg1 },
    { id: "u1", role: "user", content: "Ajoute l'inflation" },
    { id: "m2", role: "assistant", content: msg2 },
  ]);
  const entries = versionsMap.get("sim-immo");
  assert.ok(entries);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].versionNumber, 1);
  assert.equal(entries[1].versionNumber, 2);
  assert.match(entries[1].artifact.content, /v2/);

  // 3. Idempotent inspector injection & postMessage protocol
  const once = injectArtifactInspectorHtml("<!doctype html><html><body><div>Hi</div></body></html>");
  const twice = injectArtifactInspectorHtml(once);
  assert.equal(once, twice);
  assert.match(once, /CLAIR_ARTIFACT_PICK/);
  assert.match(once, /CLAIR_INSPECTOR_TOGGLE/);

  // 4. ADR-0006 & modern-ui invariants across all new Artifact components
  const cardSrc = fs.readFileSync(
    path.join(rootDir, "components", "artifact-inline-card.tsx"),
    "utf8",
  );
  const toolbarSrc = fs.readFileSync(
    path.join(rootDir, "components", "artifact-toolbar.tsx"),
    "utf8",
  );
  const compFrameSrc = fs.readFileSync(
    path.join(rootDir, "components", "dynamic-component-artifact-frame.tsx"),
    "utf8",
  );
  const cardCss = fs.readFileSync(
    path.join(rootDir, "components", "artifact-inline-card.module.css"),
    "utf8",
  );
  const webPageSrc = fs.readFileSync(
    path.join(rootDir, "components", "web-page-modal.tsx"),
    "utf8",
  );

  for (const src of [cardSrc, toolbarSrc, compFrameSrc]) {
    assert.doesNotMatch(src, /:\s*any\b/);
    assert.doesNotMatch(src, /allow-same-origin/);
  }
  assert.match(compFrameSrc, /ev\.source !== iframeWin/);
  assert.match(webPageSrc, /CLAIR_ARTIFACT_PICK/);
  assert.doesNotMatch(cardCss, /transition\s*:\s*all/i);
  assert.doesNotMatch(cardCss, /#[0-9a-fA-F]{3,8}\b/);
  assert.match(cardCss, /prefers-reduced-motion:\s*reduce/);
  assert.match(cardCss, /tabular-nums/);

  // 5. Anti-flicker during streaming: never mutate iframe srcDoc on every token chunk
  const codeCanvasSrc = fs.readFileSync(
    path.join(rootDir, "components", "code-canvas.tsx"),
    "utf8",
  );
  assert.match(codeCanvasSrc, /isStreamingFiles\s*\?\s*null\s*:\s*buildCanvasPreviewHtml/);
  assert.match(codeCanvasSrc, /isStreamingFiles\s*\?\s*"code"/);
  assert.match(codeCanvasSrc, /committedPreviewHtml/);
  const onChunkBlock = compFrameSrc.match(/onChunk:[\s\S]*?(?=onDone:)/)?.[0] ?? "";
  assert.ok(onChunkBlock.length > 0);
  assert.doesNotMatch(onChunkBlock, /setStreamedHtml\(/);
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const FRONTEND_ROOT = path.resolve(import.meta.dirname, "..");

const STUDIO_MODALS_WITH_SHARED_FULLSCREEN = [
  "components/tools-modal.tsx",
  "components/finance-modal.tsx",
  "components/course-studio-modal.tsx",
  "components/visual-doc-modal.tsx",
  "components/presentation-studio-modal.tsx",
  "components/video-library-modal.tsx",
  "components/hermes-agent-modal.tsx",
  "components/image-studio-modal.tsx",
  "components/sound-studio-modal.tsx",
  "components/blog-modal.tsx",
  "components/deep-search-modal.tsx",
  "components/multi-agent-modal.tsx",
];

const STUDIO_MODALS_WITH_NATIVE_FULLSCREEN = [
  "components/dynamic-components-modal.tsx",
  "components/web-page-modal.tsx",
  "components/code-canvas.tsx",
];

test("every studio modal exposes both fullscreen toggle and close X button", () => {
  for (const rel of STUDIO_MODALS_WITH_SHARED_FULLSCREEN) {
    const src = fs.readFileSync(path.join(FRONTEND_ROOT, rel), "utf8");
    assert.match(src, /useStudioFullscreen/, `${rel} must use useStudioFullscreen`);
    assert.match(src, /<StudioFullscreenButton/, `${rel} must render StudioFullscreenButton`);
    assert.match(src, /data-studio-backdrop-fullscreen=/, `${rel} must bind backdrop fullscreen attr`);
    assert.match(src, /data-studio-modal-fullscreen=/, `${rel} must bind modal fullscreen attr`);
    assert.match(src, /<X\s+size=/, `${rel} must render a close X icon`);
  }

  for (const rel of STUDIO_MODALS_WITH_NATIVE_FULLSCREEN) {
    const src = fs.readFileSync(path.join(FRONTEND_ROOT, rel), "utf8");
    assert.match(src, /Maximize2/, `${rel} must render Maximize2`);
    assert.match(src, /Minimize2/, `${rel} must render Minimize2`);
    assert.match(src, /<X\s+size=/, `${rel} must render a close X icon`);
  }
});

test("StudioStandaloneShell wires real exit X and fullscreen controls instead of noop", () => {
  const shellSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, "components/studio-standalone-shell.tsx"),
    "utf8",
  );
  assert.doesNotMatch(shellSrc, /onClose=\{noop\}/, "no studio in standalone shell should use noop onClose");
  assert.match(shellSrc, /exitStandaloneStudio/, "must define real exitStandaloneStudio");
  assert.match(shellSrc, /<Maximize2\s+size=/, "standalone shell must provide fullscreen toggle");
  assert.match(shellSrc, /<Minimize2\s+size=/, "standalone shell must provide restore from fullscreen");
  assert.match(shellSrc, /<X\s+size=/, "standalone shell must provide X exit button");
});

test("ToolsModal normalizes card footers with button-level arrow and no absolute overlap", () => {
  const toolsSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "components/tools-modal.tsx"), "utf8");
  const toolsCss = fs.readFileSync(path.join(FRONTEND_ROOT, "components/tools-modal.module.css"), "utf8");

  assert.match(toolsSrc, /styles\.toolCardFooter/, "ToolsModal cards must use normalized toolCardFooter");
  assert.match(toolsSrc, /styles\.toolPrimaryBtn/, "ToolsModal cards must use normalized toolPrimaryBtn");
  assert.match(toolsSrc, /styles\.toolPrimaryArrow/, "ToolsModal cards must align arrow inside primary button");
  assert.doesNotMatch(toolsCss, /padding-right:\s*78px/, "legacy overlapping padding-right hack must be removed");
  assert.doesNotMatch(toolsCss, /\.newTabLink\s*\{[^}]*position:\s*absolute/s, "newTabLink must not float absolutely");
  assert.match(toolsSrc, /onOpenBrain/, "Deuxième Cerveau should support in-app modal opening");
  assert.match(toolsSrc, /onOpenCode/, "Studio Code should support in-app modal opening");
  assert.match(toolsSrc, /onOpenLanguage/, "Studio Langues should support in-app modal opening");
});

test("studio-modal-controls obeys modern-ui CSS and safety invariants", () => {
  const tsx = fs.readFileSync(path.join(FRONTEND_ROOT, "components/studio-modal-controls.tsx"), "utf8");
  const css = fs.readFileSync(path.join(FRONTEND_ROOT, "components/studio-modal-controls.module.css"), "utf8");
  const modalsCss = fs.readFileSync(path.join(FRONTEND_ROOT, "app/editorial-modals.css"), "utf8");

  assert.doesNotMatch(tsx, /:\s*any\b/);
  assert.doesNotMatch(css, /transition\s*:\s*all/i);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(modalsCss, /\[data-studio-backdrop-fullscreen="true"\]/);
  assert.match(modalsCss, /\[data-studio-modal-fullscreen="true"\]/);
});

test("GoogleQuickModelsBar sits in the composer with popover model grid and Low/Mid/High reasoning controls", () => {
  const barSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "components/google-quick-models-bar.tsx"), "utf8");
  const barCss = fs.readFileSync(path.join(FRONTEND_ROOT, "components/google-quick-models-bar.module.css"), "utf8");
  const chatSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "components/chat-app.tsx"), "utf8");

  assert.match(barSrc, /label:\s*"Low"/);
  assert.match(barSrc, /label:\s*"Mid"/);
  assert.match(barSrc, /label:\s*"High"/);
  assert.match(barSrc, /getReasoningCapabilities/);
  assert.match(barCss, /bottom:\s*calc\(100% \+ 10px\)/);
  assert.doesNotMatch(barCss, /transition\s*:\s*all/i);
  assert.match(barCss, /prefers-reduced-motion:\s*reduce/);
  assert.match(chatSrc, /composer-tools[\s\S]*?<GoogleQuickModelsBar/);
  assert.doesNotMatch(chatSrc, /<div className="topbar-left">[\s\S]*?<GoogleQuickModelsBar[\s\S]*?<div className="topbar-right">/);
});

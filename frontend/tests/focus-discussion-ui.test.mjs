import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const FRONTEND_ROOT = path.resolve(import.meta.dirname, "..");

function readRel(relPath) {
  return fs.readFileSync(path.join(FRONTEND_ROOT, relPath), "utf8");
}

test("FocusMicReactor renders a custom SVG microphone with Jarvis-inspired orbital rings and equalizer bars", () => {
  const src = readRel("components/focus-mic-reactor.tsx");
  assert.match(src, /viewBox="0 0 240 240"/);
  assert.match(src, /outerOrbit/);
  assert.match(src, /innerOrbit/);
  assert.match(src, /radarSweep/);
  assert.match(src, /micGlyph/);
  assert.match(src, /--audio-level/);
});

test("ChatFocusDiscussionModal CSS bans transition: all and honors prefers-reduced-motion", () => {
  const css = readRel("components/chat-focus-discussion-modal.module.css");
  assert.doesNotMatch(css, /transition\s*:\s*all\b/i);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /--focus-font-size/);
});

test("ChatFocusDiscussionModal wires FocusMicReactor, transcribeAudio, safe links, and chat-app.tsx triggers", () => {
  const modal = readRel("components/chat-focus-discussion-modal.tsx");
  assert.match(modal, /<FocusMicReactor\b/);
  assert.match(modal, /transcribeAudio\(/);
  assert.match(modal, /safeChatUrlTransform/);
  assert.match(modal, /rel="noopener noreferrer"/);
  assert.match(modal, /createAnalyser/);

  const chatApp = readRel("components/chat-app.tsx");
  assert.match(chatApp, /<ChatFocusDiscussionModal\b/);
  assert.match(chatApp, /setFocusDiscussionOpen\(true\)/);
});

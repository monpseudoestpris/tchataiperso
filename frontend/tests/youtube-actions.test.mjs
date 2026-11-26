import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcPath = path.resolve(__dirname, "../lib/youtube-actions.ts");
const src = fs.readFileSync(srcPath, "utf8");

test("youtube-actions exposes canonical 6 actions, timestamp helpers and URL helpers", () => {
  for (const action of [
    "summarize",
    "summarize_and_analyze",
    "analyze",
    "key_points",
    "study",
    "translate_fr",
  ]) {
    assert.ok(src.includes(`id: "${action}"`), `missing canonical action ${action}`);
  }
  assert.ok(src.includes("export function isYoutubeUrl("));
  assert.ok(src.includes("export function buildYoutubeActionPrompt("));
  assert.ok(src.includes("export function getUrlSubmitLabel("));
  assert.ok(src.includes("export function parseTimestampToSeconds("));
  assert.ok(src.includes("export function injectTimestampLinks("));
  assert.ok(src.includes("du début à la toute fin"));

  // Vérifie la logique de parsing des repères temporels
  const parseMatch = src.match(/export function parseTimestampToSeconds[\s\S]*?\n\}/);
  assert.ok(parseMatch, "parseTimestampToSeconds body missing");
  const fn = new Function(`${parseMatch[0].replace("export ", "").replace(": string", "").replace(": number | null", "")}; return parseTimestampToSeconds;`)();
  assert.equal(fn("04:15"), 255);
  assert.equal(fn("[01:02:03]"), 3723);
  assert.equal(fn("99:99"), null);
});

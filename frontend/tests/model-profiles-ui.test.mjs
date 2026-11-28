import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const FRONTEND_ROOT = path.resolve(import.meta.dirname, "..");

test("ModelProfileCardSection renders French use cases, benchmarks, competitors and SearXNG enrichment", () => {
  const src = readFileSync(
    path.join(FRONTEND_ROOT, "components/model-profile-card-section.tsx"),
    "utf8",
  );
  assert.match(src, /Idéal pour\s*:/, "must display French preferred use-case label");
  assert.match(src, /Tests\s*:/, "must display French benchmark scores label");
  assert.match(src, /Concurrents\s*:/, "must display French competitors label");
  assert.match(src, /Compléter scores via SearXNG/, "must expose SearXNG enrichment CTA");
  assert.match(src, /rel="noopener noreferrer"/, "external SearXNG links must enforce noopener noreferrer");
  assert.match(src, /parsed\.protocol === "https:" \|\| parsed\.protocol === "http:"/, "must block unsafe javascript:/data: hrefs");
});

test("model-modal-updates.module.css enforces tabular-nums and reduced-motion discipline", () => {
  const css = readFileSync(
    path.join(FRONTEND_ROOT, "components/model-modal-updates.module.css"),
    "utf8",
  );
  assert.match(css, /\.benchmarkBadge\s*\{[^}]*font-variant-numeric:\s*tabular-nums;/s);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.doesNotMatch(css, /transition:\s*all\b/);
});

test("all 3 model selection modals integrate ModelProfileCardSection and French profile search", () => {
  for (const rel of [
    "components/model-modal.tsx",
    "components/image-model-modal.tsx",
    "components/model-picker-modal.tsx",
  ]) {
    const src = readFileSync(path.join(FRONTEND_ROOT, rel), "utf8");
    assert.match(src, /<ModelProfileCardSection/, `${rel} must render ModelProfileCardSection`);
    assert.match(src, /modelProfileMatchesQuery/, `${rel} must support searching by French profile/use-case/benchmark`);
  }
});

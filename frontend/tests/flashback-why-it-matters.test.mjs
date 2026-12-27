import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const frontendRoot = path.resolve(import.meta.dirname, "..");

test("CourseTripleViewer intègre CourseWhyItMattersCard avec les 4 mini-onglets et des tokens CSS propres", () => {
  const viewerSrc = fs.readFileSync(
    path.join(frontendRoot, "components/flashback/CourseTripleViewer.tsx"),
    "utf8",
  );
  const cardSrc = fs.readFileSync(
    path.join(frontendRoot, "components/flashback/CourseWhyItMattersCard.tsx"),
    "utf8",
  );
  const cssSrc = fs.readFileSync(
    path.join(frontendRoot, "components/flashback/CourseWhyItMattersCard.module.css"),
    "utf8",
  );

  assert.match(viewerSrc, /<CourseWhyItMattersCard/);
  assert.match(viewerSrc, /À quoi ça sert \?/);
  assert.match(cardSrc, /Le problème/);
  assert.match(cardSrc, /En vrai/);
  assert.match(cardSrc, /Pour la suite/);
  assert.match(cardSrc, /Grosse analogie/);
  assert.match(cardSrc, /OFFLINE_DISABLED_REASON/);
  assert.doesNotMatch(cardSrc, /:\s*any\b/);
  assert.doesNotMatch(cssSrc, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(cssSrc, /transition\s*:\s*all/i);
  assert.match(cssSrc, /prefers-reduced-motion:\s*reduce/);
});

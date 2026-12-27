import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import vm from "node:vm";

const source = ts.transpileModule(readFileSync("lib/ai-tier-store.ts", "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
}).outputText;

const mod = {};
vm.runInThisContext(`(function(exports) { ${source}\n})`)(mod);

const {
  PREMIUM_GOOGLE_MODEL,
  STANDARD_GOOGLE_MODEL,
  getAiTierHeadersForUrl,
  readAiTier,
  resetAllAiTiers,
  resolveScopeForApiUrl,
  selectAiGoogleModel,
  selectAiReasoningEffort,
  toggleAiPremium,
} = mod;

test("ai-tier-store démarre en mode économique Helium sans en-têtes premium", () => {
  resetAllAiTiers();
  const state = readAiTier("finance");
  assert.equal(state.premium, false);
  assert.equal(state.model, STANDARD_GOOGLE_MODEL);
  assert.deepEqual(getAiTierHeadersForUrl("/api/finance/slides/generate"), {});
});

test("toggleAiPremium active Neon uniquement sur le scope ciblé", () => {
  resetAllAiTiers();
  const next = toggleAiPremium("finance");
  assert.equal(next.premium, true);
  assert.equal(next.model, PREMIUM_GOOGLE_MODEL);

  assert.deepEqual(getAiTierHeadersForUrl("/api/finance/slides/generate"), {
    "X-Clair-Ai-Tier": "premium",
    "X-Clair-Ai-Model": "google/gemini-4-neon",
  });
  // Un autre studio reste en mode économique Helium
  assert.deepEqual(getAiTierHeadersForUrl("/api/flashback/stem/generate"), {});

  const off = toggleAiPremium("finance");
  assert.equal(off.premium, false);
  assert.equal(off.model, STANDARD_GOOGLE_MODEL);
  assert.deepEqual(getAiTierHeadersForUrl("/api/finance/slides/generate"), {});
});

test("selectAiGoogleModel permet de choisir un autre modèle Google ou de revenir à Helium", () => {
  resetAllAiTiers();
  const argon = selectAiGoogleModel("flashback", "google/gemini-4-argon");
  assert.equal(argon.premium, true);
  assert.equal(argon.model, "google/gemini-4-argon");
  assert.deepEqual(getAiTierHeadersForUrl("/api/flashback/workshops/themes/1/methodo"), {
    "X-Clair-Ai-Tier": "premium",
    "X-Clair-Ai-Model": "google/gemini-4-argon",
  });

  const back = selectAiGoogleModel("flashback", STANDARD_GOOGLE_MODEL);
  assert.equal(back.premium, false);
  assert.equal(back.model, STANDARD_GOOGLE_MODEL);
  assert.deepEqual(getAiTierHeadersForUrl("/api/flashback/workshops/themes/1/methodo"), {});
});

test("resolveScopeForApiUrl mappe correctement les principaux préfixes API", () => {
  assert.equal(resolveScopeForApiUrl("/api/flashback/chats/1/messages"), "flashback");
  assert.equal(resolveScopeForApiUrl("/api/finance/portfolio/strategist"), "finance");
  assert.equal(resolveScopeForApiUrl("/api/writing/projects/1/review"), "writing");
  assert.equal(resolveScopeForApiUrl("/api/books/1/generate"), "books");
  assert.equal(resolveScopeForApiUrl("/api/brain/notes/analyze"), "brain");
  assert.equal(resolveScopeForApiUrl("/api/presentations/1/storyboard"), "presentations");
  assert.equal(resolveScopeForApiUrl("/api/doc-reader/summarize"), "doc-reader");
});

test("selectAiReasoningEffort envoie X-Clair-Ai-Effort même sans activer IA+ Premium", () => {
  resetAllAiTiers();
  const low = selectAiReasoningEffort("flashback", "low");
  assert.equal(low.premium, false);
  assert.equal(low.effort, "low");
  assert.deepEqual(getAiTierHeadersForUrl("/api/flashback/stem/generate"), {
    "X-Clair-Ai-Effort": "low",
  });

  const prem = toggleAiPremium("flashback");
  assert.equal(prem.premium, true);
  assert.equal(prem.effort, "low");
  assert.deepEqual(getAiTierHeadersForUrl("/api/flashback/stem/generate"), {
    "X-Clair-Ai-Tier": "premium",
    "X-Clair-Ai-Model": PREMIUM_GOOGLE_MODEL,
    "X-Clair-Ai-Effort": "low",
  });

  selectAiReasoningEffort("flashback", "auto");
  toggleAiPremium("flashback");
  assert.deepEqual(getAiTierHeadersForUrl("/api/flashback/stem/generate"), {});
});

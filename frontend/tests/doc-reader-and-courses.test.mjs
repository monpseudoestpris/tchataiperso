import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, "..");

function readRel(relPath) {
  return fs.readFileSync(path.join(FRONTEND_DIR, relPath), "utf8");
}

test("Les 3 nouveaux cours HTML Finance existent, sont 100 % hors-ligne et contiennent des schémas SVG", () => {
  const courses = [
    {
      file: "public/guides/cours-warren-buffett.html",
      expected: [/Owner Earnings/, /MOAT/, /Mr\. Market/, /1-Dollar Test/, /<svg\b/],
    },
    {
      file: "public/guides/cours-grands-investisseurs.html",
      expected: [/Peter Lynch/, /Tenbagger/, /PEGY/, /Benjamin Graham/, /Piotroski/, /Howard Marks/, /<svg\b/],
    },
    {
      file: "public/guides/cours-divergences-indicateurs.html",
      expected: [
        /Divergence Régulière Haussière/,
        /Divergence Régulière Baissière/,
        /Divergence Cachée Haussière/,
        /Divergence Cachée Baissière/,
        /Line-of-Sight/i,
        /<svg\b/,
      ],
    },
  ];

  for (const c of courses) {
    const html = readRel(c.file);
    assert.match(html, /data-theme="light"/, `${c.file} doit supporter data-theme`);
    assert.match(html, /id="theme-toggle"/, `${c.file} doit exposer #theme-toggle`);
    assert.match(html, /id="toc-filter"/, `${c.file} doit exposer #toc-filter`);
    assert.doesNotMatch(html, /fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com/i, `${c.file} ne doit charger aucun CDN`);
    for (const pattern of c.expected) {
      assert.match(html, pattern, `${c.file} doit contenir ${pattern}`);
    }
  }
});

test("FinanceHelpModal et FinanceModal exposent les 3 nouveaux cours et la Bibliothèque Bourse", () => {
  const helpModal = readRel("components/finance-help-modal.tsx");
  assert.match(helpModal, /course_buffett/);
  assert.match(helpModal, /course_investors/);
  assert.match(helpModal, /course_divergences/);
  assert.match(helpModal, /local_library/);
  assert.match(helpModal, /DocumentReaderPanel/);

  const financeModal = readRel("components/finance-modal.tsx");
  assert.match(financeModal, /openHelpGuide\("course_buffett"\)/);
  assert.match(financeModal, /openHelpGuide\("course_investors"\)/);
  assert.match(financeModal, /openHelpGuide\("course_divergences"\)/);
  assert.match(financeModal, /openHelpGuide\("local_library"\)/);
});

test("Le composant autonome doc-reader est câblé en studio standalone et dans FinanceReportsPanel", () => {
  const registry = readRel("lib/studio-standalone-registry.ts");
  assert.match(registry, /slug:\s*"doc-reader"/);

  const shell = readRel("components/studio-standalone-shell.tsx");
  assert.match(shell, /spec\.slug === "doc-reader"/);
  assert.match(shell, /DocReaderModal/);

  const tools = readRel("components/tools-modal.tsx");
  assert.match(tools, /id:\s*"doc-reader"/);

  const reports = readRel("components/finance-reports-panel.tsx");
  assert.match(reports, /DocReaderModal/);
  assert.match(reports, /Lecteur/);

  const panel = readRel("components/document-reader-panel.tsx");
  assert.match(panel, /addDocReaderRoot/);
  assert.match(panel, /deleteDocReaderRoot/);
  assert.match(panel, /sendLibraryDocToBrain/);
  assert.match(panel, /sendUploadDocToBrain/);
  assert.match(panel, /2ᵉ Cerveau \(HTML\)/);
  assert.match(panel, /DocReaderSummaryDrawer/);
  assert.match(panel, /Résumé IA/);

  const drawer = readRel("components/doc-reader-summary-drawer.tsx");
  assert.match(drawer, /summarizeLibraryDoc/);
  assert.match(drawer, /summarizeUploadedDoc/);
  assert.match(drawer, /summarizeRawTextDoc/);
  assert.match(drawer, /safeGetStorageItem/);
  assert.match(drawer, /safeSetStorageItem/);
  assert.match(drawer, /Résumé rapide/);
  assert.match(drawer, /Analyse/);
});

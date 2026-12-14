import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import vm from "node:vm";

const source = ts.transpileModule(readFileSync("lib/visual-doc-book-nav.ts", "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
}).outputText;
const mod = {};
vm.runInThisContext(`(function(exports) { ${source}\n})`)(mod);

function make250Pages() {
  return Array.from({ length: 250 }, (_, idx) => {
    const p = idx + 1;
    if (p === 56) {
      return {
        page: 56,
        page_image_url: "/api/docs/bb/page_56.webp",
        compiled_markdown:
          "## [p. 56]\n\n### Action de Blocage\n\n| Dé | Résultat |\n| --- | --- |\n| Pow! | Plaqué |\n\nVoir Frénésie p. 178.",
        figures: [{ id: "p56_fig1", url: "/api/docs/bb/p56_fig1.webp", short_title: "Gabarit blocage", alt: "Gabarit" }],
      };
    }
    if (p === 178) {
      return {
        page: 178,
        page_image_url: "/api/docs/bb/page_178.webp",
        compiled_markdown:
          "## [p. 178]\n\n### Compétence Frénésie\n\nLe joueur avec Frénésie doit suivre et bloquer une seconde fois.",
        figures: [],
      };
    }
    return {
      page: p,
      page_image_url: `/api/docs/bb/page_${p}.webp`,
      compiled_markdown: `## [p. ${p}]\n\n### Chapitre ${Math.ceil(p / 25)}\n\nRègles de ligue page ${p}.`,
      figures: [],
    };
  });
}

test("buildBookTocEntries exploite tocIndex serveur et bascule en extraction Markdown si absent", () => {
  const pages = make250Pages();
  const withServerToc = mod.buildBookTocEntries(pages, [
    { page: 56, headings: ["Action de Blocage"], tables: ["Tableau : Dé · Résultat"], figures: ["Gabarit blocage"], xrefs: [178] },
  ]);
  assert.equal(withServerToc.length, 1);
  assert.equal(withServerToc[0].title, "Action de Blocage");
  assert.equal(withServerToc[0].figureCount, 1);

  const fallbackToc = mod.buildBookTocEntries(pages);
  assert.equal(fallbackToc.length, 250);
  const p56 = fallbackToc.find((e) => e.page === 56);
  assert.equal(p56.title, "Action de Blocage");
  assert.ok(p56.tables[0].includes("Tableau : Dé · Résultat"));
});

test("searchBookPages trouve un terme sans accent sur un livre de 250 pages", () => {
  const pages = make250Pages();
  const hits = mod.searchBookPages(pages, "frenesie");
  assert.ok(hits.some((h) => h.page === 178));
  const hit178 = hits.find((h) => h.page === 178);
  assert.ok(hit178.snippet.toLowerCase().includes("frénésie"));
});

test("buildWindowedPageRibbon fenetre les livres > 40 pages sans casser les petits livrets", () => {
  const small = mod.buildWindowedPageRibbon(20, 5);
  assert.equal(small.length, 20);

  const large = mod.buildWindowedPageRibbon(250, 120, 4);
  assert.equal(large[0], 1);
  assert.equal(large[1], "ellipsis-left");
  assert.equal(large[large.length - 2], "ellipsis-right");
  assert.equal(large[large.length - 1], 250);
  assert.ok(large.length < 15);
  assert.ok(large.includes(121));
});

test("slicePagesForMarkdownView découpe 250 pages en 10 tranches de 25 pages", () => {
  const pages = make250Pages();
  const s0 = mod.slicePagesForMarkdownView(pages, "full", 0, 25);
  assert.equal(s0.totalSlices, 10);
  assert.equal(s0.startPage, 1);
  assert.equal(s0.endPage, 25);
  assert.ok(s0.content.includes("## [p. 1]"));
  assert.ok(!s0.content.includes("## [p. 26]"));

  const sLast = mod.slicePagesForMarkdownView(pages, "full", 9, 25);
  assert.equal(sLast.startPage, 226);
  assert.equal(sLast.endPage, 250);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = ts.transpileModule(readFileSync("lib/visual-doc-markdown.ts", "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
}).outputText;
const mod = {};
vm.runInThisContext(`(function(exports) { ${source}\n})`)(mod);
const { linkifyPageCitations, parseTimestampLabelToSeconds, parseYoutubeTimestampHref } = mod;

test("parseTimestampLabelToSeconds handles MM:SS and HH:MM:SS cleanly", () => {
  assert.equal(parseTimestampLabelToSeconds("04:12"), 252);
  assert.equal(parseTimestampLabelToSeconds("[1:02:05]"), 3725);
  assert.equal(parseTimestampLabelToSeconds("▶ 00:45"), 45);
  assert.equal(parseTimestampLabelToSeconds("04:99"), null);
  assert.equal(parseTimestampLabelToSeconds("not-a-time"), null);
});

test("parseYoutubeTimestampHref extracts videoId and seconds", () => {
  assert.deepEqual(
    parseYoutubeTimestampHref("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=252s"),
    { videoId: "dQw4w9WgXcQ", seconds: 252 },
  );
  assert.deepEqual(
    parseYoutubeTimestampHref("https://youtu.be/dQw4w9WgXcQ?t=90"),
    { videoId: "dQw4w9WgXcQ", seconds: 90 },
  );
  assert.equal(parseYoutubeTimestampHref("https://example.com/watch?v=dQw4w9WgXcQ&t=10s"), null);
});

test("linkifyPageCitations auto-links bare [MM:SS] timestamps for primary YouTube visual doc", () => {
  const docs = [
    {
      slug: "regles-video",
      title: "Règles en vidéo",
      page_count: 3,
      youtube_video_id: "dQw4w9WgXcQ",
    },
  ];
  const input =
    "Voir l'explication à [04:12] et le récapitulatif [1:02:05], mais pas dans ```\n[01:00]\n``` ni [déjà lié](https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s).";
  const output = linkifyPageCitations(input, docs);
  assert.match(output, /\[▶ 04:12\]\(https:\/\/www\.youtube\.com\/watch\?v=dQw4w9WgXcQ&t=252s\)/);
  assert.match(output, /\[▶ 1:02:05\]\(https:\/\/www\.youtube\.com\/watch\?v=dQw4w9WgXcQ&t=3725s\)/);
  assert.match(output, /```\n\[01:00\]\n```/);
  assert.match(output, /\[déjà lié\]\(https:\/\/www\.youtube\.com\/watch\?v=dQw4w9WgXcQ&t=10s\)/);
});

test("linkifyPageCitations auto-links [MM:SS] when a PDF doc has a single supplementary YouTube video", () => {
  const docs = [
    {
      slug: "livret-pdf",
      title: "Livret PDF",
      page_count: 12,
      youtube_links: [{ video_id: "AbCdEfGhIjK", title: "Tuto" }],
    },
  ];
  const output = linkifyPageCitations("Règle [p. 4] confirmée dans la vidéo à [02:30].", docs);
  assert.match(output, /\[p\. 4\]\(#vdoc-page:livret-pdf:4\)/);
  assert.match(output, /\[▶ 02:30\]\(https:\/\/www\.youtube\.com\/watch\?v=AbCdEfGhIjK&t=150s\)/);
});

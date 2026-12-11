import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function loadStreamingTtsModule() {
  const filePath = path.resolve(rootDir, "lib/streaming-tts-queue.ts");
  const source = fs.readFileSync(filePath, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  const context = {
    module: mod,
    exports: mod.exports,
    require: (spec) => {
      if (spec === "./voice-api") {
        return {
          synthesizeSpeech: async () => new Blob(["fake"]),
        };
      }
      throw new Error(`Unexpected import: ${spec}`);
    },
    AbortController,
    Blob,
    DOMException,
    URL,
    setTimeout,
    clearTimeout,
    Promise,
  };
  vm.runInNewContext(transpiled.outputText, context);
  return mod.exports;
}

test("StreamingSentenceChunker protects abbreviations, decimals, numbered lists, think blocks and doc images", () => {
  const { StreamingSentenceChunker } = loadStreamingTtsModule();
  const chunker = new StreamingSentenceChunker();

  const deltas = [
    "<think>Raisonnement interne caché qui ne doit jamais être lu.</think>",
    "D'après le livret [p. 6] et la fig. 2, le bonus est de 3.14 points lors du premier tour. ",
    "![Schéma](/api/docs/mon-jeu/p6_fig1.webp)\n",
    "1. Piochez deux cartes dans la réserve. ",
    "Puis appliquez l'effet indiqué sur la tuile centrale !",
  ];

  const chunks = [];
  for (const d of deltas) {
    chunks.push(...chunker.push(d));
  }
  chunks.push(...chunker.flush());

  // 1er chunk rapide (>= 60 car. -> 1re phrase seule), puis paquet de 2 phrases suivantes (1. non coupé)
  assert.equal(chunks.length, 2);
  assert.doesNotMatch(chunks.join(" "), /Raisonnement interne/);
  assert.doesNotMatch(chunks.join(" "), /\/api\/docs\//);
  assert.doesNotMatch(chunks.join(" "), /\[p\. 6\]/);
  assert.match(chunks[0], /3\.14 points/);
  assert.match(chunks[0], /fig\. 2/);
  assert.match(chunks[1], /1\. Piochez deux cartes/);
  assert.match(chunks[1], /tuile centrale !/);
});

test("PipelinedTtsPlayer prefetches max 2 chunks in parallel and plays strictly in order even if chunk #1 resolves first", async () => {
  const { PipelinedTtsPlayer } = loadStreamingTtsModule();

  let inFlight = 0;
  let peakInFlight = 0;
  const resolvers = new Map();
  const playedUrls = [];
  const revokedUrls = [];
  const activeAudios = [];
  let endedCount = 0;

  const synthesizeFn = (text, _voice, _tone, signal) =>
    new Promise((resolve, reject) => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      const onAbort = () => {
        inFlight -= 1;
        reject(new DOMException("Aborted", "AbortError"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      resolvers.set(text, () => {
        signal?.removeEventListener("abort", onAbort);
        inFlight -= 1;
        resolve(new Blob([text]));
      });
    });

  let urlCounter = 0;
  const player = new PipelinedTtsPlayer({
    maxPrefetch: 2,
    synthesizeFn,
    createObjectUrl: () => `blob:chunk-${urlCounter++}`,
    revokeObjectUrl: (url) => revokedUrls.push(url),
    audioFactory: (url) => {
      const audio = {
        playbackRate: 1,
        onended: null,
        onerror: null,
        paused: false,
        play: async () => {
          playedUrls.push(url);
        },
        pause: () => {
          audio.paused = true;
        },
      };
      activeAudios.push(audio);
      return audio;
    },
    onEnded: () => {
      endedCount += 1;
    },
  });

  player.enqueueChunk("Chunk zéro");
  player.enqueueChunk("Chunk un");
  player.enqueueChunk("Chunk deux");
  player.finish();

  // Concurrence strictement bornée à 2 (Chunk deux attend)
  assert.equal(peakInFlight, 2);
  assert.equal(resolvers.has("Chunk zéro"), true);
  assert.equal(resolvers.has("Chunk un"), true);
  assert.equal(resolvers.has("Chunk deux"), false);

  // Chunk #1 répond AVANT Chunk #0 -> ne doit PAS encore jouer
  resolvers.get("Chunk un")();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(playedUrls, []);
  // Maintenant que Chunk #1 a fini, Chunk #2 démarre en pré-génération
  assert.equal(resolvers.has("Chunk deux"), true);

  // Chunk #0 répond -> démarre immédiatement !
  resolvers.get("Chunk zéro")();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(playedUrls, ["blob:chunk-1"]); // créé en 2e (index 0)

  // Fin de lecture de Chunk #0 -> Chunk #1 démarre sans attente !
  activeAudios[0].onended();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(playedUrls.length, 2);
  assert.equal(playedUrls[1], "blob:chunk-0");

  // Chunk #2 répond et finit la séquence
  resolvers.get("Chunk deux")();
  await new Promise((r) => setTimeout(r, 10));
  activeAudios[1].onended();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(playedUrls.length, 3);
  activeAudios[2].onended();
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(endedCount, 1);
  assert.equal(revokedUrls.length, 3);
});

test("PipelinedTtsPlayer.stop() aborts in-flight TTS requests and revokes pending ObjectURLs", async () => {
  const { PipelinedTtsPlayer } = loadStreamingTtsModule();
  let abortedCount = 0;
  const revoked = [];

  const player = new PipelinedTtsPlayer({
    synthesizeFn: (_text, _v, _t, signal) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => {
          abortedCount += 1;
          reject(new DOMException("Aborted", "AbortError"));
        });
      }),
    createObjectUrl: () => "blob:test",
    revokeObjectUrl: (u) => revoked.push(u),
  });

  player.enqueueChunk("Morceau en cours");
  player.enqueueChunk("Morceau en pré-génération");
  player.stop();

  assert.equal(abortedCount, 2);
});

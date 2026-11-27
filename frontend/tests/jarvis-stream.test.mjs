import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function loadJarvisStreamModule() {
  const srcPath = path.join(rootDir, "lib", "jarvis-stream.ts");
  const transpiled = ts.transpileModule(fs.readFileSync(srcPath, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;

  const exportsObj = {};
  const fakeRequire = (specifier) => {
    if (specifier === "./api") {
      return {
        api: async () => ({}),
        ApiError: class ApiError extends Error {
          constructor(msg, status) {
            super(msg);
            this.status = status;
          }
        },
      };
    }
    throw new Error(`Unexpected import in jarvis-stream.ts: ${specifier}`);
  };
  vm.runInThisContext(`(function(exports, require) { ${transpiled}\n})`)(exportsObj, fakeRequire);
  return exportsObj;
}

test("consumeJarvisSseStream parses fragmented SSE chunks in order", async () => {
  const { consumeJarvisSseStream, buildLanHttpsUrl, FALLBACK_JARVIS_PERSONAS } =
    loadJarvisStreamModule();
  assert.equal(FALLBACK_JARVIS_PERSONAS.length, 11);
  assert.equal(
    new Set(FALLBACK_JARVIS_PERSONAS.map((p) => p.default_google_voice)).size,
    11,
  );
  assert.equal(
    new Set(FALLBACK_JARVIS_PERSONAS.map((p) => p.visual_variant)).size,
    11,
  );
  assert.equal(
    buildLanHttpsUrl(
      3443,
      { protocol: "http:", hostname: "192.168.1.28", pathname: "/", search: "" },
      false,
    ),
    "https://192.168.1.28:3443/",
  );
  assert.equal(
    buildLanHttpsUrl(
      3443,
      { protocol: "http:", hostname: "localhost", pathname: "/", search: "" },
      true,
    ),
    null,
  );
  const encoder = new TextEncoder();
  const fragments = [
    'event: user_transcript\ndata: {"text":"Salut Jar',
    'vis","message":{"id":"m1","role":"user","content":"Salut Jarvis"}}\n\n',
    'event: spoken_delta\ndata: {"text":"Prêt à agir."}\n\nevent: hud_delta\n',
    'data: {"text":"| Ticker | Score |"}\n\nevent: tool_action\n',
    'data: {"action":{"studio":"finance","title":"Screener","tab":"screener"}}\n\nevent: audio_chunk\n',
    'data: {"index":0,"text":"Prêt à agir.","mime_type":"audio/wav","audio_b64":"UklGRg==","speech_ack":true}\n\n',
  ];

  const stream = new ReadableStream({
    start(controller) {
      for (const frag of fragments) {
        controller.enqueue(encoder.encode(frag));
      }
      controller.close();
    },
  });

  const received = [];
  await consumeJarvisSseStream(stream, (ev) => received.push(ev));

  assert.equal(received.length, 5);
  assert.equal(received[0].type, "user_transcript");
  assert.equal(received[0].data.text, "Salut Jarvis");
  assert.equal(received[1].type, "spoken_delta");
  assert.equal(received[2].type, "hud_delta");
  assert.equal(received[3].type, "tool_action");
  assert.equal(received[3].data.action.studio, "finance");
  assert.equal(received[4].type, "audio_chunk");
  assert.equal(received[4].data.index, 0);
  assert.equal(received[4].data.speech_ack, true);
});

test("JarvisSpeechQueue plays ordered segments, drains cleanly and revokes URLs on stopImmediate", async () => {
  const { JarvisSpeechQueue } = loadJarvisStreamModule();

  const createdUrls = [];
  const revokedUrls = [];
  const audioInstances = [];

  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  const origAudio = globalThis.Audio;

  URL.createObjectURL = () => {
    const u = `blob:jarvis-${createdUrls.length}`;
    createdUrls.push(u);
    return u;
  };
  URL.revokeObjectURL = (u) => {
    revokedUrls.push(u);
  };
  globalThis.Audio = class FakeAudio {
    constructor(src) {
      this.src = src;
      this.playbackRate = 1;
      this.onended = null;
      this.onerror = null;
      audioInstances.push(this);
    }
    async play() {}
    pause() {}
  };

  try {
    let drainedCount = 0;
    const states = [];
    const queue = new JarvisSpeechQueue({
      onStateChange: (st) => states.push(st),
      onDrained: () => {
        drainedCount += 1;
      },
    });

    // Arrivée hors-ordre : segment 1 avant segment 0 -> ne joue pas tant que 0 n'est pas arrivé
    queue.enqueue(1, "Deuxième phrase.", "UklGRg==", "audio/wav");
    assert.equal(audioInstances.length, 0);

    queue.enqueue(0, "Première phrase.", "UklGRg==", "audio/wav");
    assert.equal(audioInstances.length, 1);
    assert.equal(states.at(-1).activeSegmentText, "Première phrase.");

    queue.markStreamComplete();
    assert.equal(drainedCount, 0);

    // Fin du segment 0 -> enchaîne immédiatement le segment 1
    audioInstances[0].onended();
    assert.equal(audioInstances.length, 2);
    assert.equal(states.at(-1).activeSegmentText, "Deuxième phrase.");

    // Interruption immédiate (barge-in / bouton Stop) -> révoque toutes les URLs restantes
    queue.stopImmediate();
    assert.equal(queue.isSpeaking(), false);
    assert.equal(revokedUrls.length, createdUrls.length);
  } finally {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
    globalThis.Audio = origAudio;
  }
});

test("Jarvis Stark HUD & local VAD satisfy modern-ui, zero-CDN and slash-command invariants", () => {
  const hudSrc = fs.readFileSync(
    path.join(rootDir, "components", "voice-fullscreen-modal.tsx"),
    "utf8",
  );
  const drawerSrc = fs.readFileSync(
    path.join(rootDir, "components", "jarvis-hud-drawer.tsx"),
    "utf8",
  );
  const hudCss = fs.readFileSync(
    path.join(rootDir, "components", "voice-fullscreen-modal.module.css"),
    "utf8",
  );
  const vadSrc = fs.readFileSync(path.join(rootDir, "lib", "jarvis-vad.ts"), "utf8");
  const dispatcherSrc = fs.readFileSync(
    path.join(rootDir, "lib", "chat-studio-dispatcher.ts"),
    "utf8",
  );
  const routeProxySrc = fs.readFileSync(
    path.join(rootDir, "app", "api", "conversations", "[id]", "jarvis", "route.ts"),
    "utf8",
  );

  // Commande `/jarvis` + rétrocompatibilité `voice_fullscreen`
  assert.match(dispatcherSrc, /command:\s*"jarvis"/);
  assert.match(dispatcherSrc, /studio:\s*"voice_fullscreen"/);

  // Zéro CDN externe pour Silero VAD + encodage WAV PCM 16 bits + seuil natif Silero v5
  assert.match(vadSrc, /baseAssetPath:\s*"\/vad\/"/);
  assert.match(vadSrc, /onnxWASMBasePath:\s*"\/vad\/"/);
  assert.match(vadSrc, /encodeWAV\([^,]+,\s*1,\s*16000,\s*1,\s*16\)/);
  assert.match(vadSrc, /positiveSpeechThreshold:\s*0\.32/);
  assert.doesNotMatch(vadSrc, /https?:\/\//i);
  for (const asset of [
    "vad.worklet.bundle.min.js",
    "silero_vad_v5.onnx",
    "ort-wasm-simd-threaded.wasm",
  ]) {
    assert.equal(
      fs.existsSync(path.join(rootDir, "public", "vad", asset)),
      true,
      `Missing local VAD asset: ${asset}`,
    );
  }

  // Proxy SSE binaire intact (arrayBuffer, jamais .text() sur multipart audio)
  assert.match(routeProxySrc, /request\.arrayBuffer\(\)/);
  assert.doesNotMatch(routeProxySrc, /request\.text\(\)/);

  // Stabilité du cycle de vie : executeTurn utilise parentCallbacksRef (sinon abort à réception de user_transcript)
  assert.match(hudSrc, /parentCallbacksRef\.current\.onUserMessageCreated/);
  assert.match(hudSrc, /parentCallbacksRef\.current\.onConversationSynced/);

  // Écran noir pur #000000 et médaillon visuel Jarvis embarqué localement
  const coreSrc = fs.readFileSync(
    path.join(rootDir, "components", "jarvis-hud-core.tsx"),
    "utf8",
  );
  assert.doesNotMatch(coreSrc, /:\s*any\b/);
  assert.match(hudCss, /background:\s*#000000/);
  assert.equal(
    fs.existsSync(path.join(rootDir, "public", "jarvis-hud-core.webp")),
    true,
    "Missing public/jarvis-hud-core.webp",
  );

  // Règles modern-ui : 0 `: any`, 0 `transition: all`, support `prefers-reduced-motion` et `tabular-nums`
  assert.doesNotMatch(hudSrc, /:\s*any\b/);
  assert.doesNotMatch(drawerSrc, /:\s*any\b/);
  assert.doesNotMatch(vadSrc, /:\s*any\b/);
  assert.doesNotMatch(hudCss, /transition\s*:\s*all/i);
  assert.match(hudCss, /prefers-reduced-motion:\s*reduce/);
  assert.match(hudCss, /tabular-nums/);

  // V2 : Barge-in vocal auto (~250 ms), liens Finance Screener/Tickers dans le HUD, onglet Actions et menu Personnalités
  assert.match(vadSrc, /setBargeInMode/);
  assert.match(vadSrc, /BARGE_IN_CONFIRM_FRAMES\s*=\s*8/);
  assert.match(drawerSrc, /clair-finance:\/\/ticker\//);
  assert.match(drawerSrc, /clair-finance:\/\/screener/);
  assert.match(hudSrc, /interruptForVocalBargeIn/);
  assert.match(hudSrc, /JarvisPersonaMenu/);
  const personaMenuSrc = fs.readFileSync(
    path.join(rootDir, "components", "jarvis-persona-menu.tsx"),
    "utf8",
  );
  const personaVisualsSrc = fs.readFileSync(
    path.join(rootDir, "components", "jarvis-persona-visuals.tsx"),
    "utf8",
  );
  assert.doesNotMatch(personaMenuSrc, /:\s*any\b/);
  assert.doesNotMatch(personaVisualsSrc, /:\s*any\b/);
  const { FALLBACK_JARVIS_PERSONAS } = loadJarvisStreamModule();
  for (const p of FALLBACK_JARVIS_PERSONAS) {
    if (p.visual_variant !== "jarvis_classic") {
      assert.equal(
        fs.existsSync(path.join(rootDir, "public", "jarvis-faces", `${p.visual_variant}.webp`)),
        true,
        `Missing holographic face asset: public/jarvis-faces/${p.visual_variant}.webp`,
      );
    }
  }
  const streamSrc = fs.readFileSync(path.join(rootDir, "lib", "jarvis-stream.ts"), "utf8");
  assert.match(streamSrc, /DEFAULT_JARVIS_PERSONA_ID\s*=\s*"british_butler"/);

  const lanSwitchSrc = fs.readFileSync(
    path.join(rootDir, "components", "lan-https-switch-button.tsx"),
    "utf8",
  );
  const lanSwitchCss = fs.readFileSync(
    path.join(rootDir, "components", "lan-https-switch-button.module.css"),
    "utf8",
  );
  assert.doesNotMatch(lanSwitchSrc, /:\s*any\b/);
  assert.doesNotMatch(lanSwitchCss, /transition\s*:\s*all/i);
  assert.match(lanSwitchCss, /prefers-reduced-motion:\s*reduce/);

  // Invariant anti-abort sur re-render parent : le cleanup d'avortement ne dépend d'aucun callback parent
  assert.match(hudSrc, /speechQueueRef\.current\?\.stopImmediate\(\);\s*\};\s*\},\s*\[\]\);/);
});

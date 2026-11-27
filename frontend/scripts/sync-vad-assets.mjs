import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");
const targetDir = join(rootDir, "public", "vad");

mkdirSync(targetDir, { recursive: true });

const vadDist = join(rootDir, "node_modules", "@ricky0123", "vad-web", "dist");
const ortDist = join(rootDir, "node_modules", "onnxruntime-web", "dist");

const assetsToCopy = [
  [join(vadDist, "vad.worklet.bundle.min.js"), "vad.worklet.bundle.min.js"],
  [join(vadDist, "silero_vad_v5.onnx"), "silero_vad_v5.onnx"],
  [join(vadDist, "silero_vad_legacy.onnx"), "silero_vad_legacy.onnx"],
  [join(ortDist, "ort-wasm-simd-threaded.mjs"), "ort-wasm-simd-threaded.mjs"],
  [join(ortDist, "ort-wasm-simd-threaded.wasm"), "ort-wasm-simd-threaded.wasm"],
];

for (const [src, filename] of assetsToCopy) {
  if (!existsSync(src)) {
    throw new Error(`Asset VAD introuvable : ${src}`);
  }
  copyFileSync(src, join(targetDir, filename));
}

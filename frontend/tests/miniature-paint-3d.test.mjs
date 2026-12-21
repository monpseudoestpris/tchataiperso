import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import vm from "node:vm";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const libDir = path.resolve(__dirname, "../lib");

function loadTsModule(filename, deps = {}) {
  const src = readFileSync(path.join(libDir, filename), "utf8");
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.CommonJS,
    },
  }).outputText;
  const exportsObj = {};
  const moduleObj = { exports: exportsObj };
  const localRequire = (spec) => {
    if (deps[spec]) return deps[spec];
    throw new Error(`Unexpected require: ${spec}`);
  };
  vm.runInThisContext(`(function(exports, require, module) { ${transpiled}\n})`)(
    exportsObj,
    localRequire,
    moduleObj,
  );
  return moduleObj.exports;
}

const catalogMod = loadTsModule("miniature-paint-catalog.ts");
const colorMod = loadTsModule("miniature-paint-color.ts", {
  "./miniature-paint-catalog": catalogMod,
});
const engine3d = loadTsModule("miniature-paint-3d.ts", {
  "./miniature-paint-color": colorMod,
});

const {
  LIGHT_PRESETS,
  buildBuiltinMultiPartMesh,
  buildMiniatureMesh,
  decodeBinaryMiniatureMesh,
  evaluateSurfaceShade,
  lightDirectionFromAngles,
} = engine3d;

test("Les géométries 3D intégrées (sphere, shield, drape, knight, soldier, monster) génèrent des maillages valides et multi-parties", () => {
  for (const shape of ["sphere", "shield", "drape", "knight", "soldier", "monster"]) {
    const mesh = buildMiniatureMesh(shape);
    assert.ok(mesh.vertexCount > 100, `${shape} doit avoir > 100 sommets`);
    assert.ok(mesh.triangleCount > 100, `${shape} doit avoir > 100 triangles`);
    assert.equal(mesh.positions.length, mesh.vertexCount * 3);
    assert.equal(mesh.normals.length, mesh.vertexCount * 3);

    for (let i = 0; i < mesh.normals.length; i += 3) {
      const len = Math.hypot(mesh.normals[i], mesh.normals[i + 1], mesh.normals[i + 2]);
      assert.ok(Math.abs(len - 1) < 1e-3, `Normale non unitaire sur ${shape} (len=${len})`);
    }
    for (let i = 0; i < mesh.indices.length; i++) {
      assert.ok(mesh.indices[i] < mesh.vertexCount);
    }

    const mp = buildBuiltinMultiPartMesh(shape);
    assert.ok(mp.parts.length >= 2, `${shape} doit avoir au moins 2 parties`);
  }
});

test("decodeBinaryMiniatureMesh décode un maillage binaire compact Quaternius + socle 32mm", () => {
  const header = JSON.stringify({
    parts: [{ id: "imp_body", label: "Corps", role: "primary", vertexCount: 3, indexCount: 3 }],
  });
  const headerBytes = new TextEncoder().encode(header);
  const pad = (4 - (headerBytes.length % 4)) % 4;
  const headerLen = headerBytes.length + pad;
  // 4 + headerLen + 3*3*4 (pos) + 3*3*4 (norm) + 3*2 (idx) + 2 (pad)
  const buf = new ArrayBuffer(4 + headerLen + 36 + 36 + 8);
  const view = new DataView(buf);
  view.setUint32(0, headerLen, true);
  new Uint8Array(buf, 4, headerBytes.length).set(headerBytes);
  new Float32Array(buf, 4 + headerLen, 9).set([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  new Float32Array(buf, 4 + headerLen + 36, 9).set([0, 0, 1, 0, 0, 1, 0, 0, 1]);
  new Uint16Array(buf, 4 + headerLen + 72, 3).set([0, 1, 2]);

  const decoded = decodeBinaryMiniatureMesh("imp", buf);
  assert.equal(decoded.id, "imp");
  assert.equal(decoded.parts.length, 2); // imp_body + socle 32mm auto
  assert.equal(decoded.parts[0].id, "imp_body");
  assert.equal(decoded.parts[0].mesh.triangleCount, 1);
  assert.equal(decoded.parts[1].role, "base_plinth");
});

test("Éclairage zénithal : sommet éclairé nettement plus lumineux que la base en ombre", () => {
  assert.equal(LIGHT_PRESETS.length, 5);
  const zenith = lightDirectionFromAngles(0, 88);
  const ramp = {
    deepShadow: "#1A1438",
    shadow: "#24356E",
    base: "#2855A8",
    highlight: "#6E92D4",
    maxLight: "#E8E1C8",
    ambientBounce: "#3B2F4A",
  };
  const top = evaluateSurfaceShade({ x: 0, y: 1, z: 0 }, zenith, { x: 0, y: 0, z: 1 }, "smooth", ramp);
  const bottom = evaluateSurfaceShade({ x: 0, y: -1, z: 0 }, zenith, { x: 0, y: 0, z: 1 }, "smooth", ramp);

  const lumTop = top.r + top.g + top.b;
  const lumBot = bottom.r + bottom.g + bottom.b;
  assert.ok(lumTop > lumBot + 250, `Top (${lumTop}) doit être nettement plus lumineux que Bottom (${lumBot})`);

  const bwTop = evaluateSurfaceShade({ x: 0, y: 1, z: 0 }, zenith, { x: 0, y: 0, z: 1 }, "zenithal_bw", ramp);
  assert.equal(bwTop.r, bwTop.g);
  assert.equal(bwTop.g, bwTop.b);
  assert.ok(bwTop.r > 200);
});

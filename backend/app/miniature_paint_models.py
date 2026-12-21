"""Découverte et extraction géométrique binaire des modèles 3D Quaternius (.glb / .gltf).

Lit uniquement les fichiers situés dans `backend/app/assets/3dmodels/` (100 % local,
zéro accès réseau, zéro dépendance tierce) et renvoie un format binaire compact
(header JSON 4 octets + buffers Float32/Uint16 contigus) utilisable directement
par le moteur WebGL2 de l'Atelier Peinture Figurines.
"""

from __future__ import annotations

import json
import math
import re
import struct
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

ASSETS_3D_DIR = Path(__file__).resolve().parent / "assets" / "3dmodels"
MODEL_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,79}$")
MAX_GLTF_FILE_BYTES = 48 * 1024 * 1024  # 48 MiB par fichier local

# Mapping des noms techniques Quaternius vers libellés FR lisibles
_DISPLAY_NAME_MAP: dict[str, tuple[str, str]] = {
    "imp": ("Diablotin (Imp)", "monstres"),
    "puglin": ("Puglin Gobelin", "monstres"),
    "male_ranger": ("Rôdeur Fantastique", "soldats"),
    "female_ranger": ("Rôdeuse Fantastique", "soldats"),
    "male_peasant": ("Villageois", "personnages"),
    "female_peasant": ("Villageoise", "personnages"),
    "medieval_knight": ("Chevalier Médiéval", "chevaliers"),
    "dawn_paladin": ("Paladin de l'Aube", "chevaliers"),
    "radiant_paladin": ("Paladin Radieux", "chevaliers"),
    "samurai_armor_kabuto": ("Samouraï Kabuto", "chevaliers"),
    "barbarian_warrior": ("Guerrier Barbare", "soldats"),
    "human_warrior_tpose": ("Guerrier Humain", "soldats"),
    "half_elf_archer": ("Archer Demi-Elfe", "soldats"),
    "sylvan_elf_rogue": ("Éclaireur Elfe Sylvain", "soldats"),
    "shadow_rogue": ("Voleur de l'Ombre", "personnages"),
    "arcane_archmage": ("Archimage Arcanique", "personnages"),
    "divine_cleric": ("Clerc Divin", "personnages"),
}

_PART_LABEL_TOKENS: tuple[tuple[str, str, str], ...] = (
    ("pauldron", "Épaulières", "metal"),
    ("hood", "Capuche", "secondary"),
    ("helmet", "Casque", "metal"),
    ("belt", "Ceintures", "leather"),
    ("boot", "Bottes", "leather"),
    ("bracer", "Brassards", "leather"),
    ("kneepad", "Genouillères", "metal"),
    ("chain", "Chaînes", "metal"),
    ("mace", "Masse d'armes", "metal"),
    ("sword", "Épée", "metal"),
    ("shield", "Bouclier", "metal"),
    ("axe", "Hache", "metal"),
    ("collar", "Collier à pointes", "accent"),
    ("tusk", "Défenses / Crocs", "accent"),
    ("horn", "Cornes", "accent"),
    ("stick", "Bâton / Bois", "leather"),
    ("short", "Pagne / Short", "secondary"),
    ("cape", "Cape", "secondary"),
    ("cloak", "Cape", "secondary"),
    ("leg", "Jambes", "secondary"),
    ("arm", "Bras", "secondary"),
    ("feet", "Pieds / Chaussures", "leather"),
    ("body", "Corps / Tunique", "primary"),
    ("torso", "Torse / Armure", "primary"),
)


@dataclass(frozen=True)
class Model3DCatalogItem:
    id: str
    name: str
    category: str
    source_pack: str
    format: str
    parts_count: int
    file_path: Path


def _slugify(raw: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", raw.strip().lower()).strip("_")
    return slug[:64] or "model"


def _infer_category(stem: str, pack_name: str) -> str:
    hay = f"{stem} {pack_name}".lower()
    if any(k in hay for k in ("knight", "chevalier", "paladin", "templar", "crusader")):
        return "chevaliers"
    if any(k in hay for k in ("monster", "bestiary", "imp", "puglin", "goblin", "orc", "demon", "dragon", "skeleton", "zombie", "slime")):
        return "monstres"
    if any(k in hay for k in ("soldier", "soldat", "guard", "ranger", "warrior", "archer", "trooper")):
        return "soldats"
    return "personnages"


def _classify_part(raw_name: str, fallback_idx: int) -> tuple[str, str]:
    low = raw_name.lower()
    for token, label, role in _PART_LABEL_TOKENS:
        if token in low:
            return label, role
    clean = re.sub(r"^(male|female|imp|puglin)_", "", raw_name, flags=re.IGNORECASE)
    clean = clean.replace("_", " ").strip() or f"Partie {fallback_idx + 1}"
    return clean, "primary" if fallback_idx == 0 else "secondary"


def _iter_model_files(root_dir: Path) -> list[Path]:
    if not root_dir.is_dir():
        return []
    found: list[Path] = []
    for path in sorted(root_dir.rglob("*")):
        if not path.is_file():
            continue
        ext = path.suffix.lower()
        if ext not in (".glb", ".gltf"):
            continue
        parts_lower = {p.lower() for p in path.relative_to(root_dir).parts}
        # Écarter les pièces détachées individuelles et doublons Legacy
        if "modular parts" in parts_lower or "legacy" in parts_lower:
            continue
        found.append(path)
    return found


def list_3d_models(root_dir: Path = ASSETS_3D_DIR) -> list[Model3DCatalogItem]:
    """Découvre tous les modèles 3D exploitables dans `assets/3dmodels/`."""
    items: list[Model3DCatalogItem] = []
    seen_ids: set[str] = set()
    for path in _iter_model_files(root_dir):
        rel = path.relative_to(root_dir)
        pack_name = rel.parts[0] if len(rel.parts) > 1 else "Local"
        stem_key = _slugify(path.stem)
        model_id = stem_key
        suffix_n = 2
        while model_id in seen_ids:
            model_id = f"{stem_key}_{suffix_n}"
            suffix_n += 1
        seen_ids.add(model_id)

        mapped = _DISPLAY_NAME_MAP.get(stem_key)
        if mapped:
            name, category = mapped
        else:
            name = path.stem.replace("_", " ").strip()
            category = _infer_category(path.stem, pack_name)

        # Comptage rapide des maillages depuis l'en-tête JSON
        parts_count = _quick_mesh_count(path)
        if parts_count <= 0:
            continue

        items.append(
            Model3DCatalogItem(
                id=model_id,
                name=name,
                category=category,
                source_pack=pack_name.split("[")[0].strip(),
                format=path.suffix.lower().lstrip("."),
                parts_count=parts_count,
                file_path=path,
            )
        )
    return items


def _read_gltf_json_and_bin(path: Path) -> tuple[dict[str, Any], bytes]:
    if path.stat().st_size > MAX_GLTF_FILE_BYTES:
        raise ValueError("Fichier 3D trop volumineux")
    ext = path.suffix.lower()
    if ext == ".glb":
        data = path.read_bytes()
        if len(data) < 20 or data[:4] != b"glTF":
            raise ValueError("En-tête GLB invalide")
        json_len, json_type = struct.unpack_from("<I4s", data, 12)
        if json_type != b"JSON":
            raise ValueError("Chunk JSON GLB introuvable")
        gltf = json.loads(data[20 : 20 + json_len].decode("utf-8"))
        bin_offset = 20 + json_len
        if bin_offset + 8 <= len(data):
            bin_len, bin_type = struct.unpack_from("<I4s", data, bin_offset)
            if bin_type == b"BIN\x00":
                return gltf, data[bin_offset + 8 : bin_offset + 8 + bin_len]
        return gltf, b""

    gltf = json.loads(path.read_text(encoding="utf-8"))
    buffers = gltf.get("buffers") or []
    if not buffers:
        return gltf, b""
    uri = str(buffers[0].get("uri") or "")
    if not uri or uri.startswith("data:") or ".." in Path(uri).parts:
        raise ValueError("Buffer glTF externe non supporté ou invalide")
    bin_path = (path.parent / uri).resolve()
    if not bin_path.is_relative_to(path.parent.resolve()):
        raise ValueError("Accès buffer hors dossier interdit")
    if bin_path.stat().st_size > MAX_GLTF_FILE_BYTES:
        raise ValueError("Buffer .bin trop volumineux")
    return gltf, bin_path.read_bytes()


def _quick_mesh_count(path: Path) -> int:
    try:
        if path.suffix.lower() == ".glb":
            with path.open("rb") as fh:
                head = fh.read(20)
                if len(head) < 20 or head[:4] != b"glTF":
                    return 0
                json_len, json_type = struct.unpack_from("<I4s", head, 12)
                if json_type != b"JSON" or json_len > 8 * 1024 * 1024:
                    return 0
                gltf = json.loads(fh.read(json_len).decode("utf-8"))
        else:
            gltf = json.loads(path.read_text(encoding="utf-8"))
        return len(gltf.get("meshes") or [])
    except (OSError, ValueError, json.JSONDecodeError):
        return 0


def _read_accessor_floats(
    gltf: dict[str, Any],
    bin_data: bytes,
    acc_index: int,
    num_components: int,
) -> list[float]:
    acc = gltf["accessors"][acc_index]
    bv = gltf["bufferViews"][acc["bufferView"]]
    comp_type = acc["componentType"]
    if comp_type != 5126:  # FLOAT
        raise ValueError(f"componentType non supporté pour attribut float: {comp_type}")
    count = int(acc["count"])
    offset = int(bv.get("byteOffset", 0)) + int(acc.get("byteOffset", 0))
    stride = int(bv.get("byteStride") or (num_components * 4))
    fmt = f"<{num_components}f"
    out: list[float] = []
    if stride == num_components * 4:
        out.extend(struct.unpack_from(f"<{count * num_components}f", bin_data, offset))
    else:
        for i in range(count):
            out.extend(struct.unpack_from(fmt, bin_data, offset + i * stride))
    return out


def _read_accessor_indices(
    gltf: dict[str, Any],
    bin_data: bytes,
    acc_index: int,
) -> list[int]:
    acc = gltf["accessors"][acc_index]
    bv = gltf["bufferViews"][acc["bufferView"]]
    comp_type = acc["componentType"]
    count = int(acc["count"])
    offset = int(bv.get("byteOffset", 0)) + int(acc.get("byteOffset", 0))
    if comp_type == 5123:  # UNSIGNED_SHORT
        return list(struct.unpack_from(f"<{count}H", bin_data, offset))
    if comp_type == 5125:  # UNSIGNED_INT
        return list(struct.unpack_from(f"<{count}I", bin_data, offset))
    if comp_type == 5121:  # UNSIGNED_BYTE
        return list(struct.unpack_from(f"<{count}B", bin_data, offset))
    raise ValueError(f"componentType d'indices non supporté: {comp_type}")


def _compute_flat_normals(positions: list[float], indices: list[int]) -> list[float]:
    n_verts = len(positions) // 3
    norms = [0.0] * (n_verts * 3)
    for i in range(0, len(indices) - 2, 3):
        ia, ib, ic = indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3
        ax, ay, az = positions[ia], positions[ia + 1], positions[ia + 2]
        bx, by, bz = positions[ib], positions[ib + 1], positions[ib + 2]
        cx, cy, cz = positions[ic], positions[ic + 1], positions[ic + 2]
        ux, uy, uz = bx - ax, by - ay, bz - az
        vx, vy, vz = cx - ax, cy - ay, cz - az
        nx = uy * vz - uz * vy
        ny = uz * vx - ux * vz
        nz = ux * vy - uy * vx
        for idx in (ia, ib, ic):
            norms[idx] += nx
            norms[idx + 1] += ny
            norms[idx + 2] += nz
    for i in range(0, len(norms), 3):
        ln = math.sqrt(norms[i] ** 2 + norms[i + 1] ** 2 + norms[i + 2] ** 2) or 1.0
        norms[i] /= ln
        norms[i + 1] /= ln
        norms[i + 2] /= ln
    return norms


def _segment_single_mesh_into_zones(
    pos: list[float],
    norms: list[float],
    indices: list[int],
    bounds: tuple[float, float, float, float, float, float],
) -> list[tuple[str, str, str, list[float], list[float], list[int]]]:
    """Découpe un modèle humanoïde mono-maillage en 5 zones anatomiques colorables.

    Permet d'appliquer les thèmes multi-rôles (Armure, Cape/Dos, Armes/Bras,
    Jambes/Bottes, Casque/Tête) et la peinture par zone sur les GLB fusionnés.
    """
    min_x, max_x, min_y, max_y, min_z, max_z = bounds
    height = max(max_y - min_y, 1e-4)
    half_w = max((max_x - min_x) / 2.0, 1e-4)
    half_d = max((max_z - min_z) / 2.0, 1e-4)
    cx = (min_x + max_x) / 2.0
    cz = (min_z + max_z) / 2.0

    zone_defs: tuple[tuple[str, str, str], ...] = (
        ("torso_armor", "Torse & Armure", "primary"),
        ("cloak_back", "Cape / Dos", "secondary"),
        ("arms_weapons", "Bras & Armes", "metal"),
        ("legs_boots", "Jambes & Bottes", "leather"),
        ("head_crest", "Casque / Tête", "accent"),
    )
    zone_tris: dict[str, list[tuple[int, int, int]]] = {z[0]: [] for z in zone_defs}

    for i in range(0, len(indices) - 2, 3):
        a, b, c = indices[i], indices[i + 1], indices[i + 2]
        tx = (pos[a * 3] + pos[b * 3] + pos[c * 3]) / 3.0
        ty = (pos[a * 3 + 1] + pos[b * 3 + 1] + pos[c * 3 + 1]) / 3.0
        tz = (pos[a * 3 + 2] + pos[b * 3 + 2] + pos[c * 3 + 2]) / 3.0

        ny = (ty - min_y) / height
        nx = (tx - cx) / half_w
        nz = (tz - cz) / half_d

        if ny >= 0.80:
            z_id = "head_crest"
        elif ny < 0.42:
            z_id = "legs_boots"
        elif abs(nx) >= 0.42:
            z_id = "arms_weapons"
        elif nz < -0.18:
            z_id = "cloak_back"
        else:
            z_id = "torso_armor"
        zone_tris[z_id].append((a, b, c))

    segmented: list[tuple[str, str, str, list[float], list[float], list[int]]] = []
    for z_id, label, role in zone_defs:
        tris = zone_tris[z_id]
        if not tris:
            continue
        remap: dict[int, int] = {}
        z_pos: list[float] = []
        z_norm: list[float] = []
        z_idx: list[int] = []
        for a, b, c in tris:
            for v in (a, b, c):
                new_v = remap.get(v)
                if new_v is None:
                    new_v = len(z_pos) // 3
                    remap[v] = new_v
                    z_pos.extend(pos[v * 3 : v * 3 + 3])
                    z_norm.extend(norms[v * 3 : v * 3 + 3])
                z_idx.append(new_v)
        segmented.append((z_id, label, role, z_pos, z_norm, z_idx))
    return segmented


@lru_cache(maxsize=24)
def _build_binary_mesh_cached(file_path_str: str, mtime_ns: int) -> bytes:
    """Extrait, normalise et sérialise un modèle glTF/GLB en binaire compact."""
    del mtime_ns  # clé d'invalidation du cache
    path = Path(file_path_str)
    gltf, bin_data = _read_gltf_json_and_bin(path)
    meshes = gltf.get("meshes") or []
    nodes = gltf.get("nodes") or []

    # Associer les noms de nœuds aux index de maillages (souvent plus parlants que mesh.name)
    mesh_node_names: dict[int, str] = {}
    for node in nodes:
        if "mesh" in node and node.get("name"):
            mesh_node_names[int(node["mesh"])] = str(node["name"])

    raw_parts: list[tuple[str, str, str, list[float], list[float], list[int]]] = []
    min_x = min_y = min_z = float("inf")
    max_x = max_y = max_z = float("-inf")

    for mesh_idx, mesh in enumerate(meshes):
        raw_name = mesh_node_names.get(mesh_idx) or str(mesh.get("name") or f"part_{mesh_idx}")
        label, role = _classify_part(raw_name, mesh_idx)

        part_pos: list[float] = []
        part_norm: list[float] = []
        part_idx: list[int] = []

        for prim in mesh.get("primitives") or []:
            if prim.get("mode", 4) != 4:  # TRIANGLES uniquement
                continue
            attrs = prim.get("attributes") or {}
            if "POSITION" not in attrs:
                continue
            pos = _read_accessor_floats(gltf, bin_data, int(attrs["POSITION"]), 3)
            v_count = len(pos) // 3
            if v_count == 0:
                continue
            if "indices" in prim:
                indices = _read_accessor_indices(gltf, bin_data, int(prim["indices"]))
            else:
                indices = list(range(v_count))

            if "NORMAL" in attrs:
                norms = _read_accessor_floats(gltf, bin_data, int(attrs["NORMAL"]), 3)
            else:
                norms = _compute_flat_normals(pos, indices)

            base_v = len(part_pos) // 3
            # Si la partie dépasse 65535 sommets, on tronque proprement pour rester en Uint16
            if base_v + v_count > 65535:
                continue

            part_pos.extend(pos)
            part_norm.extend(norms)
            part_idx.extend(i + base_v for i in indices)

            for i in range(0, len(pos), 3):
                px, py, pz = pos[i], pos[i + 1], pos[i + 2]
                if px < min_x:
                    min_x = px
                if px > max_x:
                    max_x = px
                if py < min_y:
                    min_y = py
                if py > max_y:
                    max_y = py
                if pz < min_z:
                    min_z = pz
                if pz > max_z:
                    max_z = pz

        if part_pos and part_idx:
            raw_parts.append((_slugify(raw_name), label, role, part_pos, part_norm, part_idx))

    if not raw_parts:
        raise ValueError("Aucune géométrie triangulaire trouvée dans ce fichier 3D")

    # Si le GLB est un maillage fusionné unique, le segmenter en 5 zones anatomiques colorables
    if len(raw_parts) == 1 and len(raw_parts[0][3]) // 3 >= 300:
        _, _, _, only_pos, only_norm, only_idx = raw_parts[0]
        segmented = _segment_single_mesh_into_zones(
            only_pos,
            only_norm,
            only_idx,
            (min_x, max_x, min_y, max_y, min_z, max_z),
        )
        if len(segmented) >= 2:
            raw_parts = segmented

    # Normalisation : centré en X/Z, pieds posés à y = -0.82, hauteur/envergure <= 1.72
    cx = (min_x + max_x) / 2.0
    cz = (min_z + max_z) / 2.0
    span = max(max_x - min_x, max_y - min_y, max_z - min_z, 1e-4)
    scale = 1.72 / span

    meta_parts: list[dict[str, Any]] = []
    chunks: list[bytes] = []

    for part_id, label, role, pos, norms, indices in raw_parts:
        norm_pos = [0.0] * len(pos)
        for i in range(0, len(pos), 3):
            norm_pos[i] = (pos[i] - cx) * scale
            norm_pos[i + 1] = (pos[i + 1] - min_y) * scale - 0.82
            norm_pos[i + 2] = (pos[i + 2] - cz) * scale

        meta_parts.append(
            {
                "id": part_id,
                "label": label,
                "role": role,
                "vertexCount": len(norm_pos) // 3,
                "indexCount": len(indices),
            }
        )
        chunks.append(struct.pack(f"<{len(norm_pos)}f", *norm_pos))
        chunks.append(struct.pack(f"<{len(norms)}f", *norms))
        chunks.append(struct.pack(f"<{len(indices)}H", *indices))
        # Alignement 4 octets pour que Float32Array puisse lire directement sans copie
        if (len(indices) * 2) % 4 != 0:
            chunks.append(b"\x00\x00")

    header_bytes = json.dumps({"parts": meta_parts}, separators=(",", ":")).encode("utf-8")
    pad = (4 - (len(header_bytes) % 4)) % 4
    header_padded = header_bytes + (b" " * pad)
    return struct.pack("<I", len(header_padded)) + header_padded + b"".join(chunks)


def get_binary_3d_mesh(model_id: str, root_dir: Path = ASSETS_3D_DIR) -> bytes | None:
    """Retourne le maillage binaire normalisé d'un modèle identifié, ou None."""
    if not MODEL_ID_RE.match(model_id):
        return None
    for item in list_3d_models(root_dir):
        if item.id == model_id:
            stat = item.file_path.stat()
            return _build_binary_mesh_cached(str(item.file_path.resolve()), stat.st_mtime_ns)
    return None

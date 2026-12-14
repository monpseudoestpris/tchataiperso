"""Extraction sécurisée en Python pur des documents Word historiques `.doc` et `.docx`."""

from __future__ import annotations

import html
import re
import struct

from app.flashback.ingestion.extractors import (
    DocumentExtractionError,
    SectionSlice,
    extract_docx_sections,
)

_OLE2_MAGIC = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
_ENDOFCHAIN = 0xFFFFFFFE
_FREESECT = 0xFFFFFFFF
_MAX_DOC_UNCOMPRESSED_BYTES = 40 * 1024 * 1024
_MAX_OLE_SECTORS = 65_536


def _clean_extracted_text(raw: str, max_chars: int) -> str:
    text = (
        raw.replace("\r\n", "\n")
        .replace("\r", "\n")
        .replace("\x07", "\t")
        .replace("\x0b", "\n")
        .replace("\x0c", "\n\n")
    )
    text = re.sub(r"\x13[^\x14\x15]*\x14", "", text)
    text = re.sub(r"\x13[^\x15]*\x15", "", text)
    text = text.replace("\x13", "").replace("\x14", "").replace("\x15", "")
    cleaned_chars = [
        ch
        for ch in text
        if ch in ("\n", "\t")
        or (ord(ch) >= 32 and ord(ch) != 0x7F and not (0xFDD0 <= ord(ch) <= 0xFDEF))
    ]
    joined = "".join(cleaned_chars)
    joined = re.sub(r"[ \t]+\n", "\n", joined)
    joined = re.sub(r"\n{3,}", "\n\n", joined).strip()
    return joined[:max_chars]


def _extract_rtf_text(content: bytes, max_chars: int) -> str:
    raw = content[:_MAX_DOC_UNCOMPRESSED_BYTES].decode("latin-1", errors="ignore")
    out: list[str] = []
    stack: list[tuple[int, bool]] = []
    ignorable = False
    uc_skip = 1
    skip_chars = 0
    i = 0
    n = len(raw)

    ignored_destinations = {
        "fonttbl",
        "colortbl",
        "stylesheet",
        "info",
        "pict",
        "object",
        "header",
        "footer",
        "fldinst",
        "themedata",
        "colorschememapping",
        "datastore",
        "latentstyles",
        "xmlopen",
    }

    while i < n and len(out) < max_chars * 2:
        ch = raw[i]
        if ch == "{":
            stack.append((uc_skip, ignorable))
            i += 1
            continue
        if ch == "}":
            if stack:
                uc_skip, ignorable = stack.pop()
            i += 1
            continue
        if ch == "\\":
            i += 1
            if i >= n:
                break
            nxt = raw[i]
            if nxt in ("\\", "{", "}"):
                if not ignorable and skip_chars == 0:
                    out.append(nxt)
                elif skip_chars > 0:
                    skip_chars -= 1
                i += 1
                continue
            if nxt == "*":
                ignorable = True
                i += 1
                continue
            if nxt == "'":
                hex_code = raw[i + 1 : i + 3]
                if len(hex_code) == 2 and all(c in "0123456789abcdefABCDEF" for c in hex_code):
                    if not ignorable:
                        if skip_chars > 0:
                            skip_chars -= 1
                        else:
                            out.append(bytes([int(hex_code, 16)]).decode("cp1252", errors="ignore"))
                    i += 3
                    continue
                i += 1
                continue
            if nxt in ("\r", "\n"):
                if not ignorable:
                    out.append("\n")
                i += 1
                continue
            m = re.match(r"([a-zA-Z]+)(-?\d+)? ?", raw[i:])
            if m:
                word = m.group(1).lower()
                arg = m.group(2)
                i += len(m.group(0))
                if word in ignored_destinations:
                    ignorable = True
                elif word == "uc" and arg is not None:
                    uc_skip = max(0, min(16, int(arg)))
                elif word == "u" and arg is not None:
                    if not ignorable:
                        codepoint = int(arg)
                        if codepoint < 0:
                            codepoint += 65536
                        if 0 <= codepoint <= 0x10FFFF:
                            out.append(chr(codepoint))
                    skip_chars = uc_skip
                elif not ignorable:
                    if word in ("par", "pard", "line", "sect", "page", "row"):
                        out.append("\n")
                    elif word in ("tab", "cell"):
                        out.append("\t")
                continue
            i += 1
            continue
        if ch in ("\r", "\n"):
            i += 1
            continue
        if skip_chars > 0:
            skip_chars -= 1
        elif not ignorable:
            out.append(ch)
        i += 1

    return _clean_extracted_text("".join(out), max_chars)


def _extract_xml_or_html_doc(content: bytes, max_chars: int) -> str:
    decoded = content[:_MAX_DOC_UNCOMPRESSED_BYTES].decode("utf-8", errors="replace")
    decoded = re.sub(
        r"<(script|style)\b[^>]*>.*?</\1>",
        " ",
        decoded,
        flags=re.IGNORECASE | re.DOTALL,
    )
    decoded = re.sub(
        r"</?(?:w:p|p|div|br|tr|li|h[1-6])\b[^>]*>",
        "\n",
        decoded,
        flags=re.IGNORECASE,
    )
    decoded = re.sub(r"</?(?:w:tab|td|th)\b[^>]*>", "\t", decoded, flags=re.IGNORECASE)
    decoded = re.sub(r"<[^>]+>", "", decoded)
    return _clean_extracted_text(html.unescape(decoded), max_chars)


def _read_ole2_streams(content: bytes) -> dict[str, bytes]:
    if len(content) < 512 or not content.startswith(_OLE2_MAGIC):
        raise DocumentExtractionError("En-tête OLE2 invalide.")
    if len(content) > _MAX_DOC_UNCOMPRESSED_BYTES:
        raise DocumentExtractionError("Document Word .doc trop volumineux.")

    sector_shift, mini_shift = struct.unpack_from("<HH", content, 0x1E)
    if sector_shift not in (9, 12) or mini_shift != 6:
        raise DocumentExtractionError("Géométrie de secteurs OLE2 non supportée.")
    sector_size = 1 << sector_shift
    mini_sector_size = 1 << mini_shift

    (
        num_fat_sectors,
        first_dir_sector,
        _,
        mini_cutoff,
        first_minifat_sector,
        num_minifat_sectors,
        first_difat_sector,
        num_difat_sectors,
    ) = struct.unpack_from("<IIIIIIII", content, 0x2C)

    total_sectors = (len(content) - 512) // sector_size
    if total_sectors < 1 or total_sectors > _MAX_OLE_SECTORS:
        raise DocumentExtractionError("Nombre de secteurs OLE2 hors limites.")

    def sector_bytes(sec_id: int) -> bytes:
        if sec_id < 0 or sec_id >= total_sectors:
            raise DocumentExtractionError("Référence de secteur OLE2 hors limites.")
        offset = 512 + sec_id * sector_size
        return content[offset : offset + sector_size]

    difat = list(struct.unpack_from("<109I", content, 0x4C))
    curr_difat = first_difat_sector
    difat_steps = 0
    while curr_difat not in (_ENDOFCHAIN, _FREESECT) and difat_steps < min(
        num_difat_sectors + 2, 1024
    ):
        raw_sec = sector_bytes(curr_difat)
        entries = struct.unpack(f"<{sector_size // 4}I", raw_sec)
        difat.extend(entries[:-1])
        curr_difat = entries[-1]
        difat_steps += 1

    fat: list[int] = []
    for fat_sec in difat[: min(len(difat), num_fat_sectors, 4096)]:
        if fat_sec in (_ENDOFCHAIN, _FREESECT):
            continue
        raw_sec = sector_bytes(fat_sec)
        fat.extend(struct.unpack(f"<{sector_size // 4}I", raw_sec))

    def read_chain(start_sec: int, max_len: int | None = None) -> bytes:
        if start_sec in (_ENDOFCHAIN, _FREESECT):
            return b""
        chunks: list[bytes] = []
        curr = start_sec
        visited = 0
        while curr not in (_ENDOFCHAIN, _FREESECT):
            if curr >= len(fat) or curr >= total_sectors or visited > total_sectors:
                raise DocumentExtractionError("Chaîne FAT OLE2 corrompue ou cyclique.")
            chunks.append(sector_bytes(curr))
            visited += 1
            if max_len is not None and visited * sector_size >= max_len:
                break
            curr = fat[curr]
        data = b"".join(chunks)
        return data[:max_len] if max_len is not None else data

    dir_bytes = read_chain(first_dir_sector)
    if len(dir_bytes) < 128:
        raise DocumentExtractionError("Répertoire OLE2 vide.")

    minifat_bytes = read_chain(first_minifat_sector) if num_minifat_sectors else b""
    minifat = (
        list(struct.unpack(f"<{len(minifat_bytes) // 4}I", minifat_bytes))
        if minifat_bytes
        else []
    )

    root_start, root_size = struct.unpack_from("<II", dir_bytes, 116)
    mini_stream = (
        read_chain(root_start, root_size) if dir_bytes[66] == 5 and root_size > 0 else b""
    )

    def read_mini_chain(start_mini: int, size: int) -> bytes:
        if start_mini in (_ENDOFCHAIN, _FREESECT) or size <= 0:
            return b""
        total_mini = len(mini_stream) // mini_sector_size
        chunks: list[bytes] = []
        curr = start_mini
        visited = 0
        while curr not in (_ENDOFCHAIN, _FREESECT) and visited <= total_mini:
            if curr >= total_mini:
                break
            off = curr * mini_sector_size
            chunks.append(mini_stream[off : off + mini_sector_size])
            visited += 1
            if visited * mini_sector_size >= size:
                break
            curr = minifat[curr] if curr < len(minifat) else _ENDOFCHAIN
        return b"".join(chunks)[:size]

    streams: dict[str, bytes] = {}
    for offset in range(0, len(dir_bytes) - 127, 128):
        entry = dir_bytes[offset : offset + 128]
        obj_type = entry[66]
        if obj_type != 2:
            continue
        name_cb = struct.unpack_from("<H", entry, 64)[0]
        if name_cb < 2 or name_cb > 64:
            continue
        name = entry[: name_cb - 2].decode("utf-16le", errors="ignore")
        start_sec = struct.unpack_from("<I", entry, 116)[0]
        stream_size = (
            struct.unpack_from("<Q", entry, 120)[0]
            if sector_shift == 12
            else struct.unpack_from("<I", entry, 120)[0]
        )
        if stream_size > _MAX_DOC_UNCOMPRESSED_BYTES:
            raise DocumentExtractionError("Flux Word interne trop volumineux.")
        if stream_size < mini_cutoff and mini_stream:
            streams[name] = read_mini_chain(start_sec, int(stream_size))
        else:
            streams[name] = read_chain(start_sec, int(stream_size))
    return streams


def _extract_word97_piece_table(
    word_doc: bytes, table_stream: bytes, max_chars: int
) -> str | None:
    if len(word_doc) < 0x200:
        return None
    flags = struct.unpack_from("<H", word_doc, 0x000A)[0]
    if flags & 0x0100:
        raise DocumentExtractionError("Ce document Word .doc est chiffré par mot de passe.")

    fc_clx, lcb_clx = struct.unpack_from("<II", word_doc, 0x01A2)
    if lcb_clx == 0 or fc_clx + lcb_clx > len(table_stream):
        return None
    clx = table_stream[fc_clx : fc_clx + lcb_clx]
    pos = 0
    while pos < len(clx) and clx[pos] == 0x01:
        if pos + 3 > len(clx):
            return None
        cb_grpprl = struct.unpack_from("<h", clx, pos + 1)[0]
        if cb_grpprl < 0:
            return None
        pos += 3 + cb_grpprl
    if pos >= len(clx) or clx[pos] != 0x02 or pos + 5 > len(clx):
        return None
    pcdt_len = struct.unpack_from("<I", clx, pos + 1)[0]
    plc_pcd = clx[pos + 5 : pos + 5 + pcdt_len]
    if len(plc_pcd) < 16 or (len(plc_pcd) - 4) % 12 != 0:
        return None
    piece_count = (len(plc_pcd) - 4) // 12
    cps = struct.unpack_from(f"<{piece_count + 1}I", plc_pcd, 0)
    pcd_base = (piece_count + 1) * 4

    fragments: list[str] = []
    collected = 0
    for idx in range(piece_count):
        char_count = cps[idx + 1] - cps[idx]
        if char_count <= 0:
            continue
        fc_raw = struct.unpack_from("<I", plc_pcd, pcd_base + idx * 8 + 2)[0]
        is_compressed_ansi = bool(fc_raw & 0x40000000)
        fc = fc_raw & 0x3FFFFFFF
        if is_compressed_ansi:
            byte_off = fc // 2
            raw_slice = word_doc[byte_off : byte_off + char_count]
            piece_txt = raw_slice.decode("cp1252", errors="ignore")
        else:
            raw_slice = word_doc[fc : fc + char_count * 2]
            piece_txt = raw_slice.decode("utf-16le", errors="ignore")
        fragments.append(piece_txt)
        collected += len(piece_txt)
        if collected >= max_chars * 2:
            break
    if not fragments:
        return None
    return _clean_extracted_text("".join(fragments), max_chars)


def _fallback_word_stream_text(word_doc: bytes, max_chars: int) -> str:
    if len(word_doc) < 64:
        raise DocumentExtractionError("Flux WordDocument vide ou tronqué.")
    flags = struct.unpack_from("<H", word_doc, 0x000A)[0] if len(word_doc) >= 12 else 0
    if flags & 0x0100:
        raise DocumentExtractionError("Ce document Word .doc est chiffré par mot de passe.")
    fc_min = struct.unpack_from("<I", word_doc, 0x0018)[0] if len(word_doc) >= 0x20 else 0
    fc_mac = (
        struct.unpack_from("<I", word_doc, 0x001C)[0] if len(word_doc) >= 0x20 else len(word_doc)
    )
    body = word_doc[fc_min:fc_mac] if 0 < fc_min < fc_mac <= len(word_doc) else word_doc[512:]
    if not body:
        body = word_doc
    null_ratio = body.count(0) / max(1, len(body))
    decoded = (
        body.decode("utf-16le", errors="ignore")
        if null_ratio > 0.22 and len(body) >= 4
        else body.decode("cp1252", errors="ignore")
    )
    return _clean_extracted_text(decoded, max_chars)


def extract_legacy_doc_text(content: bytes, max_chars: int = 200_000) -> str:
    """Extrait le texte d'un fichier `.doc` (OLE2 Word 97–2003, RTF, Word XML/HTML ou texte brut)."""
    if not content or len(content) < 4:
        raise DocumentExtractionError("Fichier Word .doc vide ou invalide.")
    if len(content) > _MAX_DOC_UNCOMPRESSED_BYTES:
        raise DocumentExtractionError("Document Word .doc trop volumineux.")

    prefix = content[:256].lstrip()
    if prefix.startswith(b"{\\rtf"):
        text = _extract_rtf_text(content, max_chars)
    elif (
        prefix.startswith((b"<?xml", b"<w:wordDocument", b"<html", b"<!DOCTYPE html", b"<HTML"))
        or b"<w:wordDocument" in content[:2048]
    ):
        text = _extract_xml_or_html_doc(content, max_chars)
    elif content.startswith(_OLE2_MAGIC):
        streams = _read_ole2_streams(content)
        word_doc = streams.get("WordDocument")
        if not word_doc:
            raise DocumentExtractionError("Flux WordDocument absent du fichier .doc.")
        flags = struct.unpack_from("<H", word_doc, 0x000A)[0] if len(word_doc) >= 12 else 0
        table_name = "1Table" if (flags & 0x0200) else "0Table"
        table_stream = (
            streams.get(table_name)
            or streams.get("1Table")
            or streams.get("0Table")
            or b""
        )
        text = _extract_word97_piece_table(word_doc, table_stream, max_chars) or (
            _fallback_word_stream_text(word_doc, max_chars)
        )
    else:
        if b"\x00" in content[:1024]:
            raise DocumentExtractionError(
                "Format de fichier .doc non reconnu (attendu : Word 97–2003, RTF ou DOCX)."
            )
        decoded = content.decode("utf-8", errors="ignore") or content.decode(
            "cp1252", errors="ignore"
        )
        printable = sum(1 for c in decoded[:2000] if c.isprintable() or c in "\r\n\t")
        if not decoded.strip() or (printable / max(1, len(decoded[:2000]))) < 0.88:
            raise DocumentExtractionError(
                "Format de fichier .doc non reconnu (attendu : Word 97–2003, RTF ou DOCX)."
            )
        text = _clean_extracted_text(decoded, max_chars)

    if not text.strip():
        raise DocumentExtractionError(
            "Aucun texte exploitable n'a pu être extrait de ce fichier .doc."
        )
    return text


def extract_word_document_sections(raw_bytes: bytes) -> list[SectionSlice]:
    """Dispatch universel pour `.docx` (OOXML ZIP) et `.doc` / `.rtf` historiques."""
    if raw_bytes.startswith(b"PK\x03\x04"):
        return extract_docx_sections(raw_bytes)

    full_text = extract_legacy_doc_text(raw_bytes)
    paragraphs = [p.strip() for p in full_text.split("\n\n") if p.strip()]
    if not paragraphs:
        paragraphs = [full_text.strip()]

    slices: list[SectionSlice] = []
    current_parts: list[str] = []
    current_len = 0
    for para in paragraphs:
        if current_len >= 2200 and current_parts:
            slices.append(
                SectionSlice(
                    section_number=len(slices) + 1,
                    locator_kind="course_block",
                    markdown="\n\n".join(current_parts),
                )
            )
            current_parts = []
            current_len = 0
        current_parts.append(para)
        current_len += len(para)

    if current_parts:
        slices.append(
            SectionSlice(
                section_number=len(slices) + 1,
                locator_kind="course_block",
                markdown="\n\n".join(current_parts),
            )
        )
    return slices

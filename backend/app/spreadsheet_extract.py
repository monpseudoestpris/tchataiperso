"""Extraction sécurisée en Python pur des tableurs Excel / Calc (`.xlsx`, `.xlsm`, `.ods`, `.xls`).

Aucune dépendance tierce (`openpyxl`/`xlrd` non requis) :
1. `.xlsx` / `.xlsm` (OOXML ZIP) : lecture bornée (<= 40 Mo décompressé) de `xl/sharedStrings.xml`,
   `xl/workbook.xml` et `xl/worksheets/sheet*.xml` via `xml.etree.ElementTree`.
2. `.ods` (LibreOffice Calc ZIP) : lecture bornée de `content.xml` (`table:table-row` / `table:table-cell`).
3. `.xls` : prise en charge des variantes courantes des courtiers (HTML `<table>` renommé `.xls`,
   XML SpreadsheetML `<Row><Cell><Data>`, OOXML renommé `.xls`, CSV/TSV), avec message clair
   sur binaire BIFF8 chiffré/illisible.
"""

from __future__ import annotations

import html
import io
import re
import xml.etree.ElementTree as ET
import zipfile

_MAX_UNCOMPRESSED_BYTES = 40 * 1024 * 1024
_MAX_SHEETS = 15
_MAX_ROWS_PER_SHEET = 2000
_COL_REF_RE = re.compile(r"^([A-Z]+)")


class SpreadsheetExtractError(ValueError):
    """Erreur levée lorsqu'un fichier tableur est corrompu, trop volumineux ou illisible."""


def _col_letters_to_index(letters: str) -> int:
    idx = 0
    for ch in letters.upper():
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return max(0, idx - 1)


def _check_zip_bounds(archive: zipfile.ZipFile) -> None:
    total_size = sum(info.file_size for info in archive.infolist())
    if total_size > _MAX_UNCOMPRESSED_BYTES:
        raise SpreadsheetExtractError("Archive tableur trop volumineuse après décompression (> 40 Mo).")


def _local_tag(tag: str) -> str:
    return tag.rsplit("}", 1)[-1] if "}" in tag else tag


def _extract_xlsx_text(content: bytes, max_chars: int) -> str:
    try:
        archive = zipfile.ZipFile(io.BytesIO(content))
    except zipfile.BadZipFile as exc:
        raise SpreadsheetExtractError("Archive Excel (.xlsx/.xlsm) invalide ou corrompue.") from exc

    with archive:
        _check_zip_bounds(archive)
        names = set(archive.namelist())

        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in names:
            try:
                ss_root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
                for si in ss_root:
                    if _local_tag(si.tag) != "si":
                        continue
                    parts = [
                        elem.text or ""
                        for elem in si.iter()
                        if _local_tag(elem.tag) == "t"
                    ]
                    shared_strings.append("".join(parts))
            except ET.ParseError as exc:
                raise SpreadsheetExtractError("Table des chaînes partagées Excel invalide.") from exc

        sheet_files = sorted(
            n for n in names if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")
        )[:_MAX_SHEETS]
        if not sheet_files:
            raise SpreadsheetExtractError("Aucune feuille trouvée dans ce fichier Excel.")

        sections: list[str] = []
        total_len = 0

        for idx, sheet_path in enumerate(sheet_files, start=1):
            try:
                root = ET.fromstring(archive.read(sheet_path))
            except ET.ParseError:
                continue

            lines: list[str] = []
            row_count = 0
            for elem in root.iter():
                if _local_tag(elem.tag) != "row":
                    continue
                row_count += 1
                if row_count > _MAX_ROWS_PER_SHEET:
                    break
                cells_by_col: dict[int, str] = {}
                next_col = 0
                for cell in elem:
                    if _local_tag(cell.tag) != "c":
                        continue
                    ref = cell.attrib.get("r") or ""
                    m = _COL_REF_RE.match(ref)
                    col_idx = _col_letters_to_index(m.group(1)) if m else next_col
                    next_col = col_idx + 1
                    cell_type = cell.attrib.get("t") or ""
                    val_text = ""

                    if cell_type == "inlineStr":
                        val_text = "".join(
                            sub.text or "" for sub in cell.iter() if _local_tag(sub.tag) == "t"
                        )
                    else:
                        v_elem = next((ch for ch in cell if _local_tag(ch.tag) == "v"), None)
                        raw_v = (v_elem.text or "").strip() if v_elem is not None else ""
                        if cell_type == "s" and raw_v.isdigit():
                            s_idx = int(raw_v)
                            val_text = shared_strings[s_idx] if 0 <= s_idx < len(shared_strings) else raw_v
                        elif cell_type == "b":
                            val_text = "TRUE" if raw_v == "1" else "FALSE"
                        else:
                            val_text = raw_v

                    cleaned = " ".join(val_text.split())
                    if cleaned:
                        cells_by_col[col_idx] = cleaned

                if cells_by_col:
                    max_col = min(max(cells_by_col), 40)
                    ordered = [cells_by_col.get(c, "") for c in range(max_col + 1)]
                    while ordered and not ordered[-1]:
                        ordered.pop()
                    if ordered:
                        line = " | ".join(ordered)
                        lines.append(line)
                        total_len += len(line) + 1
                        if total_len >= max_chars:
                            break

            if lines:
                sections.append(f"=== Feuille {idx} ===\n" + "\n".join(lines))
            if total_len >= max_chars:
                break

        result = "\n\n".join(sections).strip()
        if not result:
            raise SpreadsheetExtractError("Aucune donnée lisible trouvée dans ce fichier Excel.")
        return result[:max_chars]


def _extract_ods_text(content: bytes, max_chars: int) -> str:
    try:
        archive = zipfile.ZipFile(io.BytesIO(content))
    except zipfile.BadZipFile as exc:
        raise SpreadsheetExtractError("Archive LibreOffice Calc (.ods) invalide.") from exc

    with archive:
        _check_zip_bounds(archive)
        if "content.xml" not in archive.namelist():
            raise SpreadsheetExtractError("Fichier content.xml absent de l'archive .ods.")
        try:
            root = ET.fromstring(archive.read("content.xml"))
        except ET.ParseError as exc:
            raise SpreadsheetExtractError("Contenu XML invalide dans l'archive .ods.") from exc

    sections: list[str] = []
    total_len = 0
    sheet_idx = 0

    for table in root.iter():
        if _local_tag(table.tag) != "table":
            continue
        sheet_idx += 1
        if sheet_idx > _MAX_SHEETS:
            break
        lines: list[str] = []
        row_count = 0
        for row in table:
            if _local_tag(row.tag) != "table-row":
                continue
            row_count += 1
            if row_count > _MAX_ROWS_PER_SHEET:
                break
            cells: list[str] = []
            for cell in row:
                if _local_tag(cell.tag) != "table-cell":
                    continue
                repeat_attr = next(
                    (v for k, v in cell.attrib.items() if _local_tag(k) == "number-columns-repeated"),
                    "1",
                )
                repeat = min(int(repeat_attr) if repeat_attr.isdigit() else 1, 20)
                cell_text = " ".join(
                    " ".join(p.itertext()) for p in cell if _local_tag(p.tag) == "p"
                ).strip()
                if cell_text:
                    cells.extend([cell_text] * repeat)
                elif len(cells) < 40:
                    cells.extend([""] * min(repeat, 40 - len(cells)))
            while cells and not cells[-1]:
                cells.pop()
            if any(cells):
                line = " | ".join(cells)
                lines.append(line)
                total_len += len(line) + 1
                if total_len >= max_chars:
                    break
        if lines:
            sections.append(f"=== Feuille {sheet_idx} ===\n" + "\n".join(lines))
        if total_len >= max_chars:
            break

    result = "\n\n".join(sections).strip()
    if not result:
        raise SpreadsheetExtractError("Aucune donnée lisible trouvée dans ce fichier .ods.")
    return result[:max_chars]


def _extract_html_or_xml_xls(content: bytes, max_chars: int) -> str:
    raw = content[:_MAX_UNCOMPRESSED_BYTES].decode("utf-8", errors="ignore")
    if "<Row" in raw or "<row" in raw:
        try:
            root = ET.fromstring(raw)
            lines: list[str] = []
            for row in root.iter():
                if _local_tag(row.tag).lower() != "row":
                    continue
                vals = [
                    " ".join("".join(cell.itertext()).split())
                    for cell in row
                    if _local_tag(cell.tag).lower() == "cell"
                ]
                while vals and not vals[-1]:
                    vals.pop()
                if any(vals):
                    lines.append(" | ".join(vals))
            if lines:
                return "\n".join(lines)[:max_chars]
        except ET.ParseError:
            pass

    tr_blocks = re.findall(r"<tr\b[^>]*>([\s\S]*?)</tr>", raw, flags=re.IGNORECASE)
    if tr_blocks:
        lines = []
        for tr in tr_blocks[:_MAX_ROWS_PER_SHEET]:
            cells = re.findall(r"<t[dh]\b[^>]*>([\s\S]*?)</t[dh]>", tr, flags=re.IGNORECASE)
            clean_cells = [
                " ".join(html.unescape(re.sub(r"<[^>]+>", " ", c)).split())
                for c in cells
            ]
            if any(clean_cells):
                lines.append(" | ".join(clean_cells))
        if lines:
            return "\n".join(lines)[:max_chars]

    stripped = " ".join(html.unescape(re.sub(r"<[^>]+>", " ", raw)).split())
    if stripped:
        return stripped[:max_chars]
    raise SpreadsheetExtractError("Aucun tableau lisible trouvé dans ce fichier .xls.")


def extract_spreadsheet_text(content: bytes, *, filename: str = "", max_chars: int = 120_000) -> str:
    """Extrait le texte tabulaire d'un fichier `.xlsx`, `.xlsm`, `.ods` ou `.xls`."""
    if not content or len(content) < 8:
        raise SpreadsheetExtractError("Fichier tableur vide ou invalide.")

    lower = (filename or "").lower()
    prefix = content[:512].lstrip()

    if content.startswith(b"PK\x03\x04"):
        if lower.endswith(".ods"):
            return _extract_ods_text(content, max_chars)
        try:
            return _extract_xlsx_text(content, max_chars)
        except SpreadsheetExtractError:
            return _extract_ods_text(content, max_chars)

    if prefix.startswith((b"<html", b"<!DOCTYPE", b"<HTML", b"<table", b"<TABLE", b"<?xml", b"<Workbook")):
        return _extract_html_or_xml_xls(content, max_chars)

    if content.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        raise SpreadsheetExtractError(
            "Format binaire Excel 97-2003 (.xls OLE2) non pris en charge directement : "
            "enregistrez-le au format .xlsx ou .csv (ou copiez-collez le tableau dans la zone texte)."
        )

    if b"\x00" not in content[:4096]:
        for enc in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
            try:
                decoded = content.decode(enc).strip()
                if decoded:
                    return decoded[:max_chars]
            except UnicodeDecodeError:
                continue

    raise SpreadsheetExtractError("Format tableur non reconnu (attendu : .xlsx, .xlsm, .ods, .csv ou .xls HTML/XML).")

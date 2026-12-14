"""Exporteurs fidèles à l'écran des jeux de slides (.pptx OpenXML & .pdf vectoriel)."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
import io
from pathlib import Path
import re
from typing import Any
from xml.sax.saxutils import escape as xml_escape
import zipfile

from PIL import Image, UnidentifiedImageError
from reportlab.lib import colors
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas


@dataclass(frozen=True)
class _SlideTone:
    name: str
    tone: str  # hex sans '#'
    soft: str
    ink: str


_SLIDE_TONES: tuple[_SlideTone, ...] = (
    _SlideTone("violet", "6D28D9", "F2EBFF", "2E1065"),
    _SlideTone("coral", "C2410C", "FFF0E6", "5C1D05"),
    _SlideTone("mint", "047857", "E6F8EF", "053B2A"),
    _SlideTone("rose", "BE185D", "FFEAF2", "561032"),
    _SlideTone("cobalt", "1D4ED8", "E9F0FF", "12245E"),
)

_KIND_LABELS: dict[str, str] = {
    "overview": "Plan",
    "concept": "Concept",
    "definition": "Définition",
    "method": "Méthode",
    "comparison": "Comparaison",
    "example": "Exemple",
    "synthesis": "Synthèse",
}

_CARD_BG = "FFFDF8"
_BODY_INK = "1F1534"
_CHALK_BG = "24382D"
_CHALK_BORDER = "9B6B3C"
_CHALK_INK = "F5F2E8"
_CHALK_LABEL = "FFE58A"
_POSTIT_YELLOW_BG = "FFF2A1"
_POSTIT_YELLOW_INK = "3A2F00"
_POSTIT_YELLOW_LABEL = "B45309"
_POSTIT_PINK_BG = "FFD5E1"
_POSTIT_PINK_INK = "5A0D27"
_POSTIT_PINK_LABEL = "BE123C"
_TAKEAWAY_BG = "C8F3DC"
_TAKEAWAY_INK = "0A3A22"

_PPTX_W = 12_192_000  # 13.333 in en EMU
_PPTX_H = 6_858_000   # 7.5 in en EMU
_PDF_W = 960.0        # pt (16:9)
_PDF_H = 540.0        # pt (16:9)

_BOLD_TOKEN_RE = re.compile(r"(\*\*[^*]+?\*\*|__[^_]+?__)")
_ANCHOR_TAG_RE = re.compile(r"\s*\[[A-Z0-9]{2,14}-[A-Z0-9_]{2,14}\]\s*")


def _resolve_kind_label(raw_kind: Any, idx: int) -> str:
    key = str(raw_kind or "").strip().lower()
    if key in _KIND_LABELS:
        return _KIND_LABELS[key]
    return "Plan" if idx == 1 else "Concept"


def _clean_math_and_markdown_text(raw: str) -> str:
    txt = (raw or "").strip()
    if not txt:
        return ""
    txt = _ANCHOR_TAG_RE.sub(" ", txt)
    txt = txt.replace("`", "")
    txt = re.sub(r"\$\$(.+?)\$\$", r"\1", txt, flags=re.DOTALL)
    txt = re.sub(r"\$([^$\n]+?)\$", r"\1", txt)
    txt = txt.replace("\\cdot", "·").replace("\\times", "×").replace("\\approx", "≈")
    txt = txt.replace("\\leq", "≤").replace("\\geq", "≥").replace("\\neq", "≠")
    txt = txt.replace("\\rightarrow", "→").replace("\\to", "→").replace("\\Rightarrow", "⇒")
    txt = txt.replace("\\infty", "∞").replace("\\pi", "π").replace("\\Delta", "Δ")
    txt = txt.replace("\\alpha", "α").replace("\\beta", "β").replace("\\gamma", "γ")
    txt = txt.replace("\\lambda", "λ").replace("\\theta", "θ").replace("\\sigma", "σ")
    txt = txt.replace("\\Sigma", "Σ").replace("\\Omega", "Ω")
    txt = re.sub(r"\s{2,}", " ", txt)
    return txt.strip()


def _parse_inline_markdown_runs(text: str) -> list[tuple[str, bool]]:
    cleaned = _clean_math_and_markdown_text(text)
    if not cleaned:
        return []
    runs: list[tuple[str, bool]] = []
    pos = 0
    for match in _BOLD_TOKEN_RE.finditer(cleaned):
        if match.start() > pos:
            plain = cleaned[pos : match.start()].replace("*", "")
            if plain:
                runs.append((plain, False))
        inner = match.group(0)[2:-2].strip()
        if inner:
            runs.append((inner, True))
        pos = match.end()
    if pos < len(cleaned):
        tail = cleaned[pos:].replace("*", "")
        if tail:
            runs.append((tail, False))
    return runs or [(cleaned.replace("*", ""), False)]


def _plain_text(text: str) -> str:
    return "".join(seg for seg, _ in _parse_inline_markdown_runs(text))


def _resolve_slide_image(
    sl: dict[str, Any],
    resolve_image_path: Callable[[str], Path | None] | None,
) -> tuple[bytes, str, int, int] | None:
    if resolve_image_path is None:
        return None
    rel_path = sl.get("image_storage_path")
    if not isinstance(rel_path, str) or not rel_path.strip():
        return None
    path = resolve_image_path(rel_path.strip())
    if path is None or not path.is_file():
        return None
    try:
        raw = path.read_bytes()
        with Image.open(io.BytesIO(raw)) as img:
            w, h = img.size
            fmt = (img.format or "").upper()
    except (OSError, UnidentifiedImageError, ValueError):
        return None
    if w <= 0 or h <= 0:
        return None
    ext = "jpg" if fmt in {"JPEG", "JPG"} or path.suffix.lower() in {".jpg", ".jpeg"} else "png"
    return raw, ext, w, h


def _fit_rect(
    src_w: int | float,
    src_h: int | float,
    box_w: int | float,
    box_h: int | float,
) -> tuple[float, float, float, float]:
    if src_w <= 0 or src_h <= 0:
        return 0.0, 0.0, float(box_w), float(box_h)
    scale = min(box_w / src_w, box_h / src_h)
    w = src_w * scale
    h = src_h * scale
    x = (box_w - w) / 2.0
    y = (box_h - h) / 2.0
    return x, y, w, h


def _wrap_line(text: str, max_chars: int = 88) -> list[str]:
    words = text.split()
    if not words:
        return []
    lines: list[str] = []
    cur: list[str] = []
    cur_len = 0
    for w in words:
        if cur and cur_len + len(w) + 1 > max_chars:
            lines.append(" ".join(cur))
            cur = [w]
            cur_len = len(w)
        else:
            cur.append(w)
            cur_len += len(w) + 1
    if cur:
        lines.append(" ".join(cur))
    return lines


def _extract_text_slide_fields(
    sl: dict[str, Any],
    idx: int,
) -> tuple[_SlideTone, str, str, str, list[str], str, str, str, str]:
    tone = _SLIDE_TONES[(idx - 1) % len(_SLIDE_TONES)]
    kind_label = _resolve_kind_label(sl.get("kind"), idx)
    raw_num = sl.get("slide_number")
    num_val = int(raw_num) if isinstance(raw_num, int) and raw_num > 0 else idx
    num_label = f"{num_val:02d}"
    title = _plain_text(str(sl.get("title") or f"Diapositive {idx}"))
    bullets = [str(b).strip() for b in (sl.get("bullets") or []) if str(b).strip()][:8]
    callout = str(sl.get("visual_callout") or "").strip()
    example = str(sl.get("example") or sl.get("concrete_example") or "").strip()
    pitfall = str(sl.get("pitfall") or "").strip()
    takeaway = str(sl.get("takeaway") or "").strip()
    return tone, kind_label, num_label, title, bullets, callout, example, pitfall, takeaway


def _pptx_runs_xml(
    text: str,
    *,
    sz: int,
    color: str,
    bold_color: str | None = None,
    force_bold: bool = False,
    font_face: str = "Calibri",
) -> str:
    runs = _parse_inline_markdown_runs(text)
    if not runs:
        return '<a:endParaRPr lang="fr-FR"/>'
    parts: list[str] = []
    for seg, is_bold in runs:
        b_attr = ' b="1"' if (force_bold or is_bold) else ""
        clr = bold_color if (is_bold and bold_color) else color
        parts.append(
            f'<a:r><a:rPr lang="fr-FR" sz="{sz}"{b_attr}>'
            f'<a:solidFill><a:srgbClr val="{clr}"/></a:solidFill>'
            f'<a:latin typeface="{font_face}"/>'
            f"</a:rPr><a:t>{xml_escape(seg)}</a:t></a:r>"
        )
    return "".join(parts)


def _pptx_shape_rect(
    *,
    shape_id: int,
    name: str,
    x: int,
    y: int,
    cx: int,
    cy: int,
    prst: str = "roundRect",
    adj: int | None = 4500,
    fill_hex: str | None = None,
    border_hex: str | None = None,
    border_w: int = 19050,
    dashed: bool = False,
    paras_xml: str = '<a:p><a:endParaRPr lang="fr-FR"/></a:p>',
    l_ins: int = 120000,
    r_ins: int = 120000,
    t_ins: int = 75000,
    b_ins: int = 75000,
    anchor: str = "ctr",
) -> str:
    av_lst = (
        f'<a:avLst><a:gd name="adj" fmla="val {adj}"/></a:avLst>'
        if (prst == "roundRect" and adj is not None)
        else "<a:avLst/>"
    )
    fill_xml = (
        f'<a:solidFill><a:srgbClr val="{fill_hex}"/></a:solidFill>'
        if fill_hex
        else "<a:noFill/>"
    )
    if border_hex:
        dash_xml = '<a:prstDash val="dash"/>' if dashed else ""
        ln_xml = (
            f'<a:ln w="{border_w}">'
            f'<a:solidFill><a:srgbClr val="{border_hex}"/></a:solidFill>'
            f"{dash_xml}"
            "</a:ln>"
        )
    else:
        ln_xml = "<a:ln><a:noFill/></a:ln>"

    return (
        "<p:sp>"
        f'<p:nvSpPr><p:cNvPr id="{shape_id}" name="{xml_escape(name)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>'
        "<p:spPr>"
        f'<a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm>'
        f'<a:prstGeom prst="{prst}">{av_lst}</a:prstGeom>'
        f"{fill_xml}{ln_xml}"
        "</p:spPr>"
        "<p:txBody>"
        f'<a:bodyPr wrap="square" lIns="{l_ins}" rIns="{r_ins}" tIns="{t_ins}" bIns="{b_ins}" anchor="{anchor}"/>'
        "<a:lstStyle/>"
        f"{paras_xml}"
        "</p:txBody>"
        "</p:sp>"
    )


def _build_pptx_notebook_slide_xml(*, x: int, y: int, cx: int, cy: int, rel_id: str, title: str) -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
        'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">'
        "<p:cSld>"
        '<p:bg><p:bgPr><a:solidFill><a:srgbClr val="0F111A"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>'
        "<p:spTree>"
        '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
        "<p:grpSpPr/>"
        "<p:pic>"
        f'<p:nvPicPr><p:cNvPr id="2" name="{xml_escape(title)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>'
        f'<p:blipFill><a:blip r:embed="{rel_id}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>'
        "<p:spPr>"
        f'<a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm>'
        '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
        "</p:spPr>"
        "</p:pic>"
        "</p:spTree></p:cSld></p:sld>"
    )


def _build_pptx_text_slide_xml(sl: dict[str, Any], idx: int) -> str:
    tone, kind_label, num_label, title, bullets, callout, example, pitfall, takeaway = (
        _extract_text_slide_fields(sl, idx)
    )
    shapes: list[str] = []
    sid = 2

    margin = 228_600
    card_x = margin
    card_y = 180_000
    card_w = _PPTX_W - 2 * margin
    card_h = _PPTX_H - 2 * card_y
    shapes.append(
        _pptx_shape_rect(
            shape_id=sid,
            name="SlideCard",
            x=card_x,
            y=card_y,
            cx=card_w,
            cy=card_h,
            prst="roundRect",
            adj=3000,
            fill_hex=_CARD_BG,
            border_hex=tone.tone,
            border_w=25400,
            paras_xml='<a:p><a:endParaRPr lang="fr-FR"/></a:p>',
        )
    )
    sid += 1

    hdr_h = 980_000
    shapes.append(
        _pptx_shape_rect(
            shape_id=sid,
            name="HeaderBand",
            x=card_x,
            y=card_y,
            cx=card_w,
            cy=hdr_h,
            prst="rect",
            fill_hex=tone.tone,
            border_hex=None,
            paras_xml='<a:p><a:endParaRPr lang="fr-FR"/></a:p>',
        )
    )
    sid += 1

    badge_w = 1_460_000
    badge_h = 440_000
    shapes.append(
        _pptx_shape_rect(
            shape_id=sid,
            name="KindBadge",
            x=card_x + 280_000,
            y=card_y + (hdr_h - badge_h) // 2,
            cx=badge_w,
            cy=badge_h,
            prst="roundRect",
            adj=50000,
            fill_hex="FFFFFF",
            paras_xml=(
                '<a:p><a:pPr algn="ctr"/>'
                + _pptx_runs_xml(kind_label, sz=1300, color=tone.ink, force_bold=True)
                + "</a:p>"
            ),
            l_ins=40000,
            r_ins=40000,
            t_ins=20000,
            b_ins=20000,
        )
    )
    sid += 1

    num_w = 960_000
    title_x = card_x + 280_000 + badge_w + 220_000
    title_w = card_w - (280_000 + badge_w + 220_000 + num_w + 260_000)
    title_sz = 2300 if len(title) <= 55 else (1950 if len(title) <= 85 else 1700)
    shapes.append(
        _pptx_shape_rect(
            shape_id=sid,
            name="SlideTitle",
            x=title_x,
            y=card_y + 70_000,
            cx=title_w,
            cy=hdr_h - 140_000,
            prst="rect",
            fill_hex=None,
            paras_xml=(
                "<a:p>"
                + _pptx_runs_xml(title, sz=title_sz, color="FFFFFF", force_bold=True)
                + "</a:p>"
            ),
            l_ins=0,
            r_ins=0,
            t_ins=20000,
            b_ins=20000,
        )
    )
    sid += 1

    shapes.append(
        _pptx_shape_rect(
            shape_id=sid,
            name="SlideNumber",
            x=card_x + card_w - num_w - 220_000,
            y=card_y + 70_000,
            cx=num_w,
            cy=hdr_h - 140_000,
            prst="rect",
            fill_hex=None,
            paras_xml=(
                '<a:p><a:pPr algn="r"/>'
                + _pptx_runs_xml(num_label, sz=3000, color="E9E4FF", force_bold=True)
                + "</a:p>"
            ),
            l_ins=0,
            r_ins=0,
        )
    )
    sid += 1

    pad_x = 280_000
    body_top = card_y + hdr_h + 220_000
    takeaway_h = 560_000 if takeaway else 0
    body_bottom = card_y + card_h - 200_000 - (takeaway_h + 180_000 if takeaway else 0)
    body_h = max(1_400_000, body_bottom - body_top)

    side_blocks: list[tuple[str, str, str, str, str, str | None]] = []
    if callout:
        side_blocks.append(("Formule clé", callout, _CHALK_BG, _CHALK_INK, _CHALK_LABEL, _CHALK_BORDER))
    if example:
        side_blocks.append(("Exemple", example, _POSTIT_YELLOW_BG, _POSTIT_YELLOW_INK, _POSTIT_YELLOW_LABEL, None))
    if pitfall:
        side_blocks.append(("Piège à éviter", pitfall, _POSTIT_PINK_BG, _POSTIT_PINK_INK, _POSTIT_PINK_LABEL, None))

    inner_w = card_w - 2 * pad_x
    if side_blocks:
        col_gap = 260_000
        left_w = int((inner_w - col_gap) * 0.60)
        right_w = inner_w - col_gap - left_w
        right_x = card_x + pad_x + left_w + col_gap
    else:
        left_w = inner_w
        right_w = 0
        right_x = 0

    eff_bullets = bullets or [f"Synthèse : {title}"]
    n_bul = len(eff_bullets)
    bul_gap = 120_000
    bul_h = max(380_000, (body_h - bul_gap * max(0, n_bul - 1)) // n_bul)
    bul_sz = 1400 if n_bul <= 4 else (1250 if n_bul <= 6 else 1100)
    dot_d = min(380_000, bul_h - 100_000)

    for b_idx, b_text in enumerate(eff_bullets):
        by = body_top + b_idx * (bul_h + bul_gap)
        is_even = (b_idx % 2) == 1
        shapes.append(
            _pptx_shape_rect(
                shape_id=sid,
                name=f"BulletCard_{b_idx + 1}",
                x=card_x + pad_x,
                y=by,
                cx=left_w,
                cy=bul_h,
                prst="roundRect",
                adj=10000,
                fill_hex="FFFFFF" if is_even else tone.soft,
                border_hex=tone.tone if is_even else None,
                border_w=12700,
                dashed=is_even,
                paras_xml=(
                    "<a:p>"
                    + _pptx_runs_xml(b_text, sz=bul_sz, color=_BODY_INK, bold_color=tone.ink)
                    + "</a:p>"
                ),
                l_ins=dot_d + 250_000,
                r_ins=120_000,
                t_ins=45_000,
                b_ins=45_000,
            )
        )
        sid += 1
        shapes.append(
            _pptx_shape_rect(
                shape_id=sid,
                name=f"BulletDot_{b_idx + 1}",
                x=card_x + pad_x + 110_000,
                y=by + (bul_h - dot_d) // 2,
                cx=dot_d,
                cy=dot_d,
                prst="ellipse",
                fill_hex=tone.tone,
                paras_xml=(
                    '<a:p><a:pPr algn="ctr"/>'
                    + _pptx_runs_xml(str(b_idx + 1), sz=1200, color="FFFFFF", force_bold=True)
                    + "</a:p>"
                ),
                l_ins=0,
                r_ins=0,
                t_ins=0,
                b_ins=0,
            )
        )
        sid += 1

    if side_blocks:
        n_side = len(side_blocks)
        side_gap = 180_000
        side_h = max(600_000, (body_h - side_gap * max(0, n_side - 1)) // n_side)
        side_sz = 1250 if n_side <= 2 else 1120
        for s_idx, (s_label, s_val, bg_hex, ink_hex, lbl_hex, brd_hex) in enumerate(side_blocks):
            sy = body_top + s_idx * (side_h + side_gap)
            paras = (
                "<a:p>"
                + _pptx_runs_xml(s_label, sz=1300, color=lbl_hex, force_bold=True)
                + "</a:p><a:p>"
                + _pptx_runs_xml(s_val, sz=side_sz, color=ink_hex)
                + "</a:p>"
            )
            shapes.append(
                _pptx_shape_rect(
                    shape_id=sid,
                    name=f"SideObj_{s_idx + 1}",
                    x=right_x,
                    y=sy,
                    cx=right_w,
                    cy=side_h,
                    prst="roundRect",
                    adj=4500,
                    fill_hex=bg_hex,
                    border_hex=brd_hex,
                    border_w=50800 if brd_hex else 12700,
                    paras_xml=paras,
                    l_ins=150_000,
                    r_ins=150_000,
                    t_ins=90_000,
                    b_ins=90_000,
                    anchor="t",
                )
            )
            sid += 1

    if takeaway:
        ty = card_y + card_h - 180_000 - takeaway_h
        shapes.append(
            _pptx_shape_rect(
                shape_id=sid,
                name="TakeawayPill",
                x=card_x + pad_x,
                y=ty,
                cx=inner_w,
                cy=takeaway_h,
                prst="roundRect",
                adj=50000,
                fill_hex=_TAKEAWAY_BG,
                paras_xml=(
                    "<a:p>"
                    + _pptx_runs_xml("★ À retenir : ", sz=1350, color=_TAKEAWAY_INK, force_bold=True)
                    + _pptx_runs_xml(takeaway, sz=1350, color=_TAKEAWAY_INK)
                    + "</a:p>"
                ),
                l_ins=220_000,
                r_ins=220_000,
                t_ins=40_000,
                b_ins=40_000,
            )
        )
        sid += 1

    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
        'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">'
        "<p:cSld>"
        '<p:bg><p:bgPr><a:solidFill><a:srgbClr val="F4F1EA"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>'
        "<p:spTree>"
        '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
        "<p:grpSpPr/>"
        f"{''.join(shapes)}"
        "</p:spTree></p:cSld></p:sld>"
    )


def export_slide_deck_to_pptx_bytes(
    *,
    deck_title: str,
    slides: list[dict[str, Any]],
    resolve_image_path: Callable[[str], Path | None] | None = None,
) -> bytes:
    """Génère une archive OpenXML PowerPoint (.pptx) 16:9 fidèle à l'écran (Texte & NotebookLM)."""
    effective_slides = slides or [
        {"title": deck_title, "bullets": ["Synthèse du thème"], "speaker_notes": ""}
    ]
    buf = io.BytesIO()

    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        override_lines = [
            '<Override PartName="/ppt/presentation.xml" '
            'ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>'
        ]
        for idx in range(1, len(effective_slides) + 1):
            override_lines.append(
                f'<Override PartName="/ppt/slides/slide{idx}.xml" '
                'ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>'
            )
            override_lines.append(
                f'<Override PartName="/ppt/notesSlides/notesSlide{idx}.xml" '
                'ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>'
            )

        zf.writestr(
            "[Content_Types].xml",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Default Extension="png" ContentType="image/png"/>'
            '<Default Extension="jpg" ContentType="image/jpeg"/>'
            + "".join(override_lines)
            + "</Types>",
        )

        zf.writestr(
            "_rels/.rels",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" '
            'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
            'Target="ppt/presentation.xml"/>'
            "</Relationships>",
        )

        sld_id_entries: list[str] = []
        pres_rel_entries: list[str] = []
        for idx in range(1, len(effective_slides) + 1):
            sld_id = 255 + idx
            rel_id = f"rId{idx}"
            sld_id_entries.append(f'<p:sldId id="{sld_id}" r:id="{rel_id}"/>')
            pres_rel_entries.append(
                f'<Relationship Id="{rel_id}" '
                'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" '
                f'Target="slides/slide{idx}.xml"/>'
            )

        zf.writestr(
            "ppt/presentation.xml",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
            'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">'
            f"<p:sldIdLst>{''.join(sld_id_entries)}</p:sldIdLst>"
            f'<p:sldSz cx="{_PPTX_W}" cy="{_PPTX_H}"/>'
            '<p:notesSz cx="6858000" cy="9144000"/>'
            "</p:presentation>",
        )
        zf.writestr(
            "ppt/_rels/presentation.xml.rels",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            + "".join(pres_rel_entries)
            + "</Relationships>",
        )

        for idx, sl in enumerate(effective_slides, start=1):
            img_info = _resolve_slide_image(sl, resolve_image_path)
            rel_entries = [
                '<Relationship Id="rId1" '
                'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" '
                f'Target="../notesSlides/notesSlide{idx}.xml"/>'
            ]

            if img_info is not None:
                img_bytes, ext, src_w, src_h = img_info
                media_name = f"image{idx}.{ext}"
                zf.writestr(f"ppt/media/{media_name}", img_bytes)
                rel_entries.append(
                    '<Relationship Id="rId2" '
                    'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" '
                    f'Target="../media/{media_name}"/>'
                )
                fx, fy, fw, fh = _fit_rect(src_w, src_h, _PPTX_W, _PPTX_H)
                slide_xml = _build_pptx_notebook_slide_xml(
                    x=round(fx),
                    y=round(fy),
                    cx=round(fw),
                    cy=round(fh),
                    rel_id="rId2",
                    title=str(sl.get("title") or f"Slide {idx}"),
                )
            else:
                slide_xml = _build_pptx_text_slide_xml(sl, idx)

            zf.writestr(f"ppt/slides/slide{idx}.xml", slide_xml)
            zf.writestr(
                f"ppt/slides/_rels/slide{idx}.xml.rels",
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                + "".join(rel_entries)
                + "</Relationships>",
            )

            notes_txt = xml_escape(_plain_text(str(sl.get("speaker_notes") or "")))
            notes_xml = (
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
                'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
                'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">'
                "<p:cSld><p:spTree>"
                '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
                "<p:grpSpPr/>"
                "<p:sp>"
                '<p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>'
                "<p:spPr/>"
                f'<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>{notes_txt}</a:t></a:r></a:p></p:txBody>'
                "</p:sp>"
                "</p:spTree></p:cSld></p:notes>"
            )
            zf.writestr(f"ppt/notesSlides/notesSlide{idx}.xml", notes_xml)

    return buf.getvalue()


def _pdf_sanitize_latin1(text: str) -> str:
    replacements = {
        "→": "->",
        "⇒": "=>",
        "≈": "~=",
        "≤": "<=",
        "≥": ">=",
        "≠": "!=",
        "∞": "inf",
        "★": "*",
        "•": "-",
        "—": "-",
        "–": "-",
        "’": "'",
        "‘": "'",
        "“": '"',
        "”": '"',
        "œ": "oe",
        "Œ": "OE",
        "…": "...",
    }
    out = text
    for k, v in replacements.items():
        out = out.replace(k, v)
    return out.encode("latin-1", "replace").decode("latin-1")


def _draw_pdf_rich_lines(
    pdf: canvas.Canvas,
    *,
    raw_text: str,
    x: float,
    top_y: float,
    max_w: float,
    font_size: float,
    line_height: float,
    color_hex: str,
    bold_color_hex: str | None = None,
    max_lines: int = 4,
) -> None:
    runs = _parse_inline_markdown_runs(raw_text)
    tokens: list[tuple[str, bool]] = []
    for seg, is_bold in runs:
        safe_seg = _pdf_sanitize_latin1(seg)
        for part in re.findall(r"\S+\s*", safe_seg):
            tokens.append((part, is_bold))

    lines: list[list[tuple[str, bool]]] = []
    cur_line: list[tuple[str, bool]] = []
    cur_w = 0.0
    for tok, is_bold in tokens:
        font_name = "Helvetica-Bold" if is_bold else "Helvetica"
        tw = pdf.stringWidth(tok, font_name, font_size)
        if cur_line and cur_w + tw > max_w:
            lines.append(cur_line)
            if len(lines) >= max_lines:
                break
            cur_line = [(tok, is_bold)]
            cur_w = tw
        else:
            cur_line.append((tok, is_bold))
            cur_w += tw
    if cur_line and len(lines) < max_lines:
        lines.append(cur_line)

    normal_clr = colors.HexColor(f"#{color_hex}")
    bold_clr = colors.HexColor(f"#{bold_color_hex or color_hex}")
    for line_idx, line_tokens in enumerate(lines):
        cursor_x = x
        baseline_y = top_y - line_idx * line_height
        for tok, is_bold in line_tokens:
            font_name = "Helvetica-Bold" if is_bold else "Helvetica"
            pdf.setFont(font_name, font_size)
            pdf.setFillColor(bold_clr if is_bold else normal_clr)
            pdf.drawString(cursor_x, baseline_y, tok)
            cursor_x += pdf.stringWidth(tok, font_name, font_size)


def _draw_pdf_text_slide(pdf: canvas.Canvas, sl: dict[str, Any], idx: int) -> None:
    tone, kind_label, num_label, title, bullets, callout, example, pitfall, takeaway = (
        _extract_text_slide_fields(sl, idx)
    )

    pdf.setFillColor(colors.HexColor("#F4F1EA"))
    pdf.rect(0, 0, _PDF_W, _PDF_H, fill=1, stroke=0)

    margin_x = 18.0
    margin_y = 14.0
    card_x = margin_x
    card_y = margin_y
    card_w = _PDF_W - 2 * margin_x
    card_h = _PDF_H - 2 * margin_y

    pdf.saveState()
    pdf.setFillColor(colors.HexColor(f"#{_CARD_BG}"))
    pdf.setStrokeColor(colors.HexColor(f"#{tone.tone}"))
    pdf.setLineWidth(2.0)
    pdf.roundRect(card_x, card_y, card_w, card_h, 16.0, fill=1, stroke=1)
    pdf.restoreState()

    hdr_h = 74.0
    hdr_y = card_y + card_h - hdr_h
    pdf.saveState()
    path = pdf.beginPath()
    path.roundRect(card_x, card_y, card_w, card_h, 16.0)
    pdf.clipPath(path, stroke=0, fill=0)
    pdf.setFillColor(colors.HexColor(f"#{tone.tone}"))
    pdf.rect(card_x, hdr_y, card_w, hdr_h + 2.0, fill=1, stroke=0)
    pdf.restoreState()

    pdf.saveState()
    pdf.setStrokeColor(colors.HexColor(f"#{tone.tone}"))
    pdf.setLineWidth(2.0)
    pdf.roundRect(card_x, card_y, card_w, card_h, 16.0, fill=0, stroke=1)
    pdf.restoreState()

    badge_w = 104.0
    badge_h = 28.0
    badge_x = card_x + 22.0
    badge_y = hdr_y + (hdr_h - badge_h) / 2.0
    pdf.setFillColor(colors.white)
    pdf.roundRect(badge_x, badge_y, badge_w, badge_h, 14.0, fill=1, stroke=0)
    pdf.setFillColor(colors.HexColor(f"#{tone.ink}"))
    pdf.setFont("Helvetica-Bold", 11)
    pdf.drawCentredString(badge_x + badge_w / 2.0, badge_y + 9.5, _pdf_sanitize_latin1(kind_label))

    pdf.setFillColor(colors.HexColor("#E9E4FF"))
    pdf.setFont("Helvetica-Bold", 26)
    pdf.drawRightString(card_x + card_w - 22.0, hdr_y + 27.0, num_label)

    title_x = badge_x + badge_w + 18.0
    title_max_w = (card_x + card_w - 78.0) - title_x
    safe_title = _pdf_sanitize_latin1(title)
    title_sz = 18.0 if len(safe_title) <= 55 else (15.5 if len(safe_title) <= 85 else 13.5)
    title_lines = _wrap_line(safe_title, max_chars=max(32, int(title_max_w / (title_sz * 0.52))))[:2]
    pdf.setFillColor(colors.white)
    pdf.setFont("Helvetica-Bold", title_sz)
    if len(title_lines) <= 1:
        pdf.drawString(
            title_x, hdr_y + (hdr_h - title_sz) / 2.0 + 3.0, title_lines[0] if title_lines else ""
        )
    else:
        pdf.drawString(title_x, hdr_y + 42.0, title_lines[0])
        pdf.drawString(title_x, hdr_y + 21.0, title_lines[1])

    pad_x = 22.0
    takeaway_h = 36.0 if takeaway else 0.0
    body_bottom = card_y + 16.0 + (takeaway_h + 14.0 if takeaway else 0.0)
    body_top = hdr_y - 16.0
    body_h = max(120.0, body_top - body_bottom)

    side_blocks: list[tuple[str, str, str, str, str, str | None]] = []
    if callout:
        side_blocks.append(("Formule cle", callout, _CHALK_BG, _CHALK_INK, _CHALK_LABEL, _CHALK_BORDER))
    if example:
        side_blocks.append(("Exemple", example, _POSTIT_YELLOW_BG, _POSTIT_YELLOW_INK, _POSTIT_YELLOW_LABEL, None))
    if pitfall:
        side_blocks.append(("Piege a eviter", pitfall, _POSTIT_PINK_BG, _POSTIT_PINK_INK, _POSTIT_PINK_LABEL, None))

    inner_w = card_w - 2 * pad_x
    if side_blocks:
        col_gap = 18.0
        left_w = (inner_w - col_gap) * 0.60
        right_w = inner_w - col_gap - left_w
        right_x = card_x + pad_x + left_w + col_gap
    else:
        left_w = inner_w
        right_w = 0.0
        right_x = 0.0

    eff_bullets = bullets or [f"Synthese : {title}"]
    n_bul = len(eff_bullets)
    bul_gap = 9.0
    bul_h = max(32.0, (body_h - bul_gap * max(0, n_bul - 1)) / n_bul)
    bul_sz = 11.2 if n_bul <= 4 else (10.2 if n_bul <= 6 else 9.2)
    dot_r = min(11.0, bul_h * 0.30)

    for b_idx, b_text in enumerate(eff_bullets):
        by_top = body_top - b_idx * (bul_h + bul_gap)
        by_bot = by_top - bul_h
        is_even = (b_idx % 2) == 1

        pdf.saveState()
        if is_even:
            pdf.setFillColor(colors.white)
            pdf.setStrokeColor(colors.HexColor(f"#{tone.tone}"))
            pdf.setLineWidth(1.0)
            pdf.setDash(4, 3)
            pdf.roundRect(card_x + pad_x, by_bot, left_w, bul_h, 10.0, fill=1, stroke=1)
        else:
            pdf.setFillColor(colors.HexColor(f"#{tone.soft}"))
            pdf.roundRect(card_x + pad_x, by_bot, left_w, bul_h, 10.0, fill=1, stroke=0)
        pdf.restoreState()

        cx_dot = card_x + pad_x + 18.0
        cy_dot = by_bot + bul_h / 2.0
        pdf.setFillColor(colors.HexColor(f"#{tone.tone}"))
        pdf.circle(cx_dot, cy_dot, dot_r, fill=1, stroke=0)
        pdf.setFillColor(colors.white)
        pdf.setFont("Helvetica-Bold", 9.5)
        pdf.drawCentredString(cx_dot, cy_dot - 3.3, str(b_idx + 1))

        txt_x = card_x + pad_x + 36.0
        txt_w = left_w - 46.0
        max_b_lines = max(1, int((bul_h - 8.0) / (bul_sz * 1.28)))
        _draw_pdf_rich_lines(
            pdf,
            raw_text=b_text,
            x=txt_x,
            top_y=by_top - 14.0,
            max_w=txt_w,
            font_size=bul_sz,
            line_height=bul_sz * 1.28,
            color_hex=_BODY_INK,
            bold_color_hex=tone.ink,
            max_lines=max_b_lines,
        )

    if side_blocks:
        n_side = len(side_blocks)
        side_gap = 12.0
        side_h = max(54.0, (body_h - side_gap * max(0, n_side - 1)) / n_side)
        side_sz = 10.4 if n_side <= 2 else 9.4
        for s_idx, (s_label, s_val, bg_hex, ink_hex, lbl_hex, brd_hex) in enumerate(side_blocks):
            sy_top = body_top - s_idx * (side_h + side_gap)
            sy_bot = sy_top - side_h
            pdf.saveState()
            pdf.setFillColor(colors.HexColor(f"#{bg_hex}"))
            if brd_hex:
                pdf.setStrokeColor(colors.HexColor(f"#{brd_hex}"))
                pdf.setLineWidth(4.5)
                pdf.roundRect(right_x, sy_bot, right_w, side_h, 6.0, fill=1, stroke=1)
            else:
                pdf.roundRect(right_x, sy_bot, right_w, side_h, 4.0, fill=1, stroke=0)
            pdf.restoreState()

            pdf.setFillColor(colors.HexColor(f"#{lbl_hex}"))
            pdf.setFont("Helvetica-Bold", 11.0)
            pdf.drawString(right_x + 12.0, sy_top - 17.0, _pdf_sanitize_latin1(s_label))

            max_s_lines = max(2, int((side_h - 28.0) / (side_sz * 1.32)))
            _draw_pdf_rich_lines(
                pdf,
                raw_text=s_val,
                x=right_x + 12.0,
                top_y=sy_top - 33.0,
                max_w=right_w - 24.0,
                font_size=side_sz,
                line_height=side_sz * 1.32,
                color_hex=ink_hex,
                max_lines=max_s_lines,
            )

    if takeaway:
        ty = card_y + 16.0
        pdf.setFillColor(colors.HexColor(f"#{_TAKEAWAY_BG}"))
        pdf.roundRect(card_x + pad_x, ty, inner_w, takeaway_h, 18.0, fill=1, stroke=0)
        _draw_pdf_rich_lines(
            pdf,
            raw_text=f"**À retenir :** {takeaway}",
            x=card_x + pad_x + 16.0,
            top_y=ty + takeaway_h - 14.0,
            max_w=inner_w - 32.0,
            font_size=10.5,
            line_height=13.0,
            color_hex=_TAKEAWAY_INK,
            bold_color_hex=_TAKEAWAY_INK,
            max_lines=2,
        )


def export_slide_deck_to_pdf_bytes(
    *,
    deck_title: str,
    slide_style_mode: str,
    slides: list[dict[str, Any]],
    resolve_image_path: Callable[[str], Path | None] | None = None,
) -> bytes:
    """Génère un PDF 16:9 vectoriel/image fidèle à l'écran (Mode Texte & Mode NotebookLM)."""
    _ = slide_style_mode
    effective_slides = slides or [
        {"title": deck_title, "bullets": ["Synthèse du thème"], "speaker_notes": ""}
    ]
    buf = io.BytesIO()
    pdf = canvas.Canvas(buf, pagesize=(_PDF_W, _PDF_H))
    pdf.setTitle(_pdf_sanitize_latin1(deck_title))

    for idx, sl in enumerate(effective_slides, start=1):
        img_info = _resolve_slide_image(sl, resolve_image_path)
        if img_info is not None:
            img_bytes, _ext, src_w, src_h = img_info
            pdf.setFillColor(colors.HexColor("#0F111A"))
            pdf.rect(0, 0, _PDF_W, _PDF_H, fill=1, stroke=0)
            fx, fy, fw, fh = _fit_rect(src_w, src_h, _PDF_W, _PDF_H)
            pdf.drawImage(
                ImageReader(io.BytesIO(img_bytes)),
                fx,
                fy,
                width=fw,
                height=fh,
                preserveAspectRatio=True,
                mask="auto",
            )
        else:
            _draw_pdf_text_slide(pdf, sl, idx)

        pdf.showPage()

    pdf.save()
    return buf.getvalue()

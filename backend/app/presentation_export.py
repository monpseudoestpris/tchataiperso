"""Exporteurs HTML 16:9 autonome hors-ligne (ADR-0006) et PDF 16:9 binaire (Pillow) pour le Studio Présentations."""

from __future__ import annotations

import base64
import html
import io
import textwrap
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont

from .models import Presentation, PresentationSlide
from .page_runtime import inject_sandbox_storage_shim
from .presentation_studio import get_style_preset


def _esc(val: Any) -> str:
    return html.escape(str(val or ""))


def _resolve_slide_image_src(slide: PresentationSlide, upload_dir: Path, inline_images: bool) -> str | None:
    img = slide.generated_image
    if img is None:
        return None
    file_path = upload_dir / img.storage_name
    if inline_images and file_path.is_file():
        b64 = base64.b64encode(file_path.read_bytes()).decode("ascii")
        return f"data:{img.mime_type};base64,{b64}"
    if file_path.is_file():
        return f"/api/images/{img.id}/file"
    return None


def _render_hybrid_content_html(slide: PresentationSlide) -> str:
    content = slide.content_json if isinstance(slide.content_json, dict) else {}
    blocks: list[str] = []

    if isinstance(content.get("agenda_items"), list) and content["agenda_items"]:
        items = "".join(
            f'<li><span class="idx">{idx:02d}</span><span>{_esc(item)}</span></li>'
            for idx, item in enumerate(content["agenda_items"], start=1)
        )
        blocks.append(f'<ol class="agenda-list">{items}</ol>')

    if isinstance(content.get("kpis"), list) and content["kpis"]:
        cards = "".join(
            f'<div class="kpi-card"><div class="kpi-val">{_esc(k.get("value"))}</div><div class="kpi-lbl">{_esc(k.get("label"))}</div></div>'
            for k in content["kpis"]
            if isinstance(k, dict)
        )
        blocks.append(f'<div class="kpi-grid">{cards}</div>')

    if isinstance(content.get("bullets"), list) and content["bullets"]:
        lis = []
        for b in content["bullets"]:
            if isinstance(b, dict):
                bold = _esc(b.get("bold"))
                txt = _esc(b.get("text"))
                inner = f"<strong>{bold}</strong> — {txt}" if bold and txt else (f"<strong>{bold}</strong>" if bold else txt)
                lis.append(f"<li>{inner}</li>")
        if lis:
            blocks.append(f'<ul class="bullet-list">{"".join(lis)}</ul>')

    if isinstance(content.get("cards"), list) and content["cards"]:
        c_html = []
        for c in content["cards"]:
            if isinstance(c, dict):
                badge = f'<span class="card-badge">{_esc(c.get("badge"))}</span>' if c.get("badge") else ""
                c_html.append(
                    f'<div class="info-card">{badge}<h4>{_esc(c.get("title"))}</h4><p>{_esc(c.get("text"))}</p></div>'
                )
        if c_html:
            blocks.append(f'<div class="cards-grid">{"".join(c_html)}</div>')

    if content.get("quote"):
        author = f'<cite>— {_esc(content.get("author"))}</cite>' if content.get("author") else ""
        blocks.append(f'<blockquote class="slide-quote"><p>« {_esc(content.get("quote"))} »</p>{author}</blockquote>')

    if isinstance(content.get("takeaways"), list) and content["takeaways"]:
        t_items = "".join(f"<li>{_esc(t)}</li>" for t in content["takeaways"])
        blocks.append(f'<ul class="bullet-list takeaways">{t_items}</ul>')
    elif content.get("takeaway"):
        blocks.append(f'<p class="takeaway-banner">{_esc(content.get("takeaway"))}</p>')

    return "\n".join(blocks)


def build_standalone_presentation_html(
    presentation: Presentation,
    upload_dir: Path,
    *,
    inline_images: bool = False,
    auto_print: bool = False,
) -> str:
    """Construit un diaporama HTML5 16:9 autonome compatible sandbox opaque `null` et impression PDF."""
    preset = get_style_preset(presentation.style_preset)
    colors = preset["colors"]
    slides = list(presentation.slides or [])
    total = max(1, len(slides))

    slide_sections: list[str] = []
    for idx, slide in enumerate(slides):
        img_src = _resolve_slide_image_src(slide, upload_dir, inline_images=inline_images)
        active_cls = " is-active" if idx == 0 else ""
        notes_attr = _esc(slide.speaker_notes or "")

        if presentation.render_mode == "visual_deck" and img_src:
            inner = (
                f'<div class="visual-frame">'
                f'<img src="{_esc(img_src)}" alt="{_esc(slide.title)}" class="visual-full-img" />'
                f"</div>"
            )
        else:
            media_col = (
                f'<div class="hybrid-media"><img src="{_esc(img_src)}" alt="{_esc(slide.title)}" /></div>'
                if img_src
                else ""
            )
            cat_badge = f'<span class="slide-cat">{_esc(slide.category)}</span>' if slide.category else ""
            sub_html = f'<p class="slide-sub">{_esc(slide.subtitle)}</p>' if slide.subtitle else ""
            body_html = _render_hybrid_content_html(slide)
            layout_cls = "hybrid-split" if img_src else "hybrid-single"
            inner = (
                f'<div class="hybrid-shell {layout_cls}">'
                f'<div class="hybrid-copy">{cat_badge}<h2>{_esc(slide.title)}</h2>{sub_html}{body_html}</div>'
                f"{media_col}"
                f"</div>"
            )

        slide_sections.append(
            f'<section class="deck-slide{active_cls}" data-index="{idx}" data-notes="{notes_attr}">'
            f"{inner}"
            f'<footer class="slide-num">{idx + 1:02d} / {total:02d}</footer>'
            f"</section>"
        )

    auto_print_js = "setTimeout(function(){ window.print(); }, 450);" if auto_print else ""

    raw_html = f"""<!DOCTYPE html>
<html lang="{_esc(presentation.language or 'fr')}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>{_esc(presentation.title)}</title>
<style>
  :root {{
    --bg: {colors['bg']};
    --surface: {colors['surface']};
    --ink: {colors['ink']};
    --muted: {colors['muted']};
    --accent: {colors['accent']};
  }}
  * {{ box-sizing: border-box; }}
  html, body {{
    margin: 0; padding: 0; width: 100%; height: 100%;
    background: #0b0f19; color: var(--ink);
    font-family: "Inter", system-ui, -apple-system, sans-serif;
    -webkit-font-smoothing: antialiased;
    overflow: hidden;
  }}
  .stage-wrap {{
    display: flex; flex-direction: column; align-items: center; justify-content: center;
    width: 100vw; height: calc(100vh - 56px); padding: 18px;
  }}
  .deck-viewport {{
    position: relative;
    width: min(100%, calc((100vh - 96px) * 16 / 9));
    aspect-ratio: 16 / 9;
    background: var(--bg);
    border-radius: 12px;
    overflow: hidden;
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
    border: 1px solid rgba(148, 163, 184, 0.22);
  }}
  .deck-slide {{
    display: none; width: 100%; height: 100%; position: relative;
    background: var(--bg); color: var(--ink);
  }}
  .deck-slide.is-active {{ display: flex; flex-direction: column; }}
  .visual-frame {{ width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; background: var(--bg); }}
  .visual-full-img {{ width: 100%; height: 100%; object-fit: contain; display: block; }}
  .hybrid-shell {{
    display: grid; width: 100%; height: 100%; padding: 4.5% 5.2%; gap: 4%; align-items: center;
  }}
  .hybrid-split {{ grid-template-columns: 1.12fr 0.88fr; }}
  .hybrid-single {{ grid-template-columns: 1fr; max-width: 88%; margin: 0 auto; }}
  .hybrid-copy {{ min-width: 0; display: flex; flex-direction: column; gap: 14px; }}
  .slide-cat {{
    display: inline-block; align-self: flex-start; font-size: 12px; font-weight: 700;
    text-transform: uppercase; letter-spacing: 0.08em; color: var(--accent);
    padding: 4px 10px; border-radius: 999px; border: 1px solid currentColor;
  }}
  .hybrid-copy h2 {{
    margin: 0; font-size: clamp(22px, 2.7vw, 40px); line-height: 1.15; letter-spacing: -0.025em;
    text-wrap: balance;
  }}
  .slide-sub {{ margin: 0; font-size: clamp(14px, 1.35vw, 20px); color: var(--muted); line-height: 1.45; }}
  .bullet-list, .agenda-list {{ margin: 4px 0 0; padding-left: 20px; display: flex; flex-direction: column; gap: 10px; font-size: clamp(13px, 1.2vw, 18px); line-height: 1.5; }}
  .agenda-list {{ list-style: none; padding-left: 0; }}
  .agenda-list li {{ display: flex; align-items: baseline; gap: 12px; }}
  .agenda-list .idx {{ font-variant-numeric: tabular-nums; font-weight: 700; color: var(--accent); }}
  .kpi-grid, .cards-grid {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-top: 6px; }}
  .kpi-card, .info-card {{ background: var(--surface); border: 1px solid rgba(148, 163, 184, 0.28); border-radius: 10px; padding: 14px 16px; }}
  .kpi-val {{ font-size: clamp(22px, 2.4vw, 36px); font-weight: 800; color: var(--accent); font-variant-numeric: tabular-nums; }}
  .kpi-lbl {{ font-size: 13px; color: var(--muted); margin-top: 4px; }}
  .info-card h4 {{ margin: 4px 0 6px; font-size: 16px; }}
  .info-card p {{ margin: 0; font-size: 13.5px; color: var(--muted); line-height: 1.45; }}
  .card-badge {{ font-size: 11px; font-weight: 700; color: var(--accent); text-transform: uppercase; }}
  .slide-quote {{ margin: 8px 0; padding: 16px 20px; border-left: 4px solid var(--accent); background: var(--surface); border-radius: 0 10px 10px 0; font-size: clamp(15px, 1.4vw, 22px); }}
  .slide-quote cite {{ display: block; margin-top: 8px; font-size: 13px; color: var(--muted); font-style: normal; }}
  .takeaway-banner {{ margin: 8px 0 0; padding: 12px 16px; border-radius: 8px; background: var(--surface); border-left: 3px solid var(--accent); font-size: 14px; }}
  .hybrid-media {{ width: 100%; height: 100%; max-height: 82%; border-radius: 12px; overflow: hidden; border: 1px solid rgba(148, 163, 184, 0.25); background: var(--surface); display: flex; align-items: center; justify-content: center; }}
  .hybrid-media img {{ width: 100%; height: 100%; object-fit: cover; display: block; }}
  .slide-num {{
    position: absolute; right: 18px; bottom: 12px; font-size: 11px; font-weight: 600;
    font-variant-numeric: tabular-nums; color: var(--muted); background: rgba(15, 23, 42, 0.08);
    padding: 3px 8px; border-radius: 6px; backdrop-filter: blur(4px);
  }}
  .deck-toolbar {{
    height: 56px; padding: 0 20px; display: flex; align-items: center; justify-content: space-between;
    background: #111827; color: #F8FAFC; border-top: 1px solid rgba(255, 255, 255, 0.1); font-size: 13px;
  }}
  .toolbar-group {{ display: flex; align-items: center; gap: 8px; }}
  .deck-btn {{
    background: rgba(255, 255, 255, 0.08); color: #F8FAFC; border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 7px; padding: 6px 12px; font-size: 12.5px; font-weight: 600; cursor: pointer;
  }}
  .deck-btn:hover {{ background: rgba(255, 255, 255, 0.16); }}
  .counter {{ font-variant-numeric: tabular-nums; min-width: 68px; text-align: center; font-weight: 600; }}
  .notes-drawer {{
    position: fixed; left: 20px; right: 20px; bottom: 68px; max-height: 28vh; overflow-y: auto;
    background: rgba(15, 23, 42, 0.95); color: #F1F5F9; border: 1px solid rgba(148, 163, 184, 0.3);
    border-radius: 10px; padding: 14px 18px; font-size: 14px; line-height: 1.55; display: none;
  }}
  .notes-drawer.is-open {{ display: block; }}
  @page {{ size: 1280px 720px; margin: 0; }}
  @media print {{
    html, body {{
      width: 1280px !important; height: auto !important; overflow: visible !important;
      background: var(--bg) !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;
    }}
    .deck-toolbar, .notes-drawer {{ display: none !important; }}
    .stage-wrap {{ display: block !important; width: 1280px !important; height: auto !important; padding: 0 !important; }}
    .deck-viewport {{ width: 1280px !important; max-width: none !important; aspect-ratio: auto !important; border: 0 !important; border-radius: 0 !important; box-shadow: none !important; }}
    .deck-slide {{ display: flex !important; width: 1280px !important; height: 720px !important; page-break-after: always !important; break-after: page !important; }}
  }}
</style>
</head>
<body>
  <main class="stage-wrap">
    <div class="deck-viewport" id="deckViewport">
      {"".join(slide_sections)}
    </div>
  </main>
  <aside class="notes-drawer" id="notesDrawer" aria-live="polite"></aside>
  <nav class="deck-toolbar" aria-label="Navigation du diaporama">
    <div class="toolbar-group">
      <strong>{_esc(presentation.title)}</strong>
    </div>
    <div class="toolbar-group">
      <button type="button" class="deck-btn" id="prevBtn" aria-label="Diapositive précédente">← Précédent</button>
      <span class="counter" id="slideCounter">01 / {total:02d}</span>
      <button type="button" class="deck-btn" id="nextBtn" aria-label="Diapositive suivante">Suivant →</button>
    </div>
    <div class="toolbar-group">
      <button type="button" class="deck-btn" id="notesBtn">Notes (N)</button>
      <button type="button" class="deck-btn" id="fsBtn">Plein écran (F)</button>
      <button type="button" class="deck-btn" id="printBtn">PDF / Imprimer</button>
    </div>
  </nav>
  <script>
    (function() {{
      var slides = Array.prototype.slice.call(document.querySelectorAll('.deck-slide'));
      var idx = 0;
      var counter = document.getElementById('slideCounter');
      var notesDrawer = document.getElementById('notesDrawer');
      function pad(n) {{ return n < 10 ? '0' + n : '' + n; }}
      function show(next) {{
        if (!slides.length) return;
        idx = Math.max(0, Math.min(slides.length - 1, next));
        slides.forEach(function(el, i) {{ el.classList.toggle('is-active', i === idx); }});
        if (counter) counter.textContent = pad(idx + 1) + ' / ' + pad(slides.length);
        if (notesDrawer) {{
          var note = slides[idx].getAttribute('data-notes') || '';
          notesDrawer.textContent = note || 'Aucune note d’orateur pour cette diapositive.';
        }}
      }}
      document.getElementById('prevBtn').addEventListener('click', function() {{ show(idx - 1); }});
      document.getElementById('nextBtn').addEventListener('click', function() {{ show(idx + 1); }});
      document.getElementById('notesBtn').addEventListener('click', function() {{ notesDrawer.classList.toggle('is-open'); }});
      document.getElementById('printBtn').addEventListener('click', function() {{ window.print(); }});
      document.getElementById('fsBtn').addEventListener('click', function() {{
        var root = document.documentElement;
        if (!document.fullscreenElement && root.requestFullscreen) root.requestFullscreen().catch(function(){{}});
        else if (document.exitFullscreen) document.exitFullscreen().catch(function(){{}});
      }});
      document.addEventListener('keydown', function(e) {{
        if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {{ e.preventDefault(); show(idx + 1); }}
        else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {{ e.preventDefault(); show(idx - 1); }}
        else if (e.key === 'n' || e.key === 'N') {{ notesDrawer.classList.toggle('is-open'); }}
        else if (e.key === 'f' || e.key === 'F') {{ document.getElementById('fsBtn').click(); }}
      }});
      show(0);
      {auto_print_js}
    }})();
  </script>
</body>
</html>"""
    return inject_sandbox_storage_shim(raw_html)


def _load_pil_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = (
        [
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        ]
        if bold
        else [
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
        ]
    )
    for path in candidates:
        if Path(path).is_file():
            try:
                return ImageFont.truetype(path, size=size)
            except OSError:
                continue
    return ImageFont.load_default()


def _fit_image_onto_canvas(canvas: Image.Image, src_img: Image.Image, box: tuple[int, int, int, int]) -> None:
    x0, y0, x1, y1 = box
    bw, bh = max(1, x1 - x0), max(1, y1 - y0)
    iw, ih = max(1, src_img.width), max(1, src_img.height)
    scale = min(bw / iw, bh / ih)
    nw, nh = max(1, int(iw * scale)), max(1, int(ih * scale))
    resized = src_img.convert("RGB").resize((nw, nh), Image.Resampling.LANCZOS)
    ox = x0 + (bw - nw) // 2
    oy = y0 + (bh - nh) // 2
    canvas.paste(resized, (ox, oy))


def _render_slide_to_pil_page(presentation: Presentation, slide: PresentationSlide, upload_dir: Path, total: int) -> Image.Image:
    W, H = 1920, 1080
    preset = get_style_preset(presentation.style_preset)
    colors = preset["colors"]
    page = Image.new("RGB", (W, H), colors["bg"])
    draw = ImageDraw.Draw(page)

    img_obj: Image.Image | None = None
    if slide.generated_image is not None:
        img_path = upload_dir / slide.generated_image.storage_name
        if img_path.is_file():
            try:
                with Image.open(img_path) as opened:
                    img_obj = opened.convert("RGB")
            except OSError:
                img_obj = None

    if presentation.render_mode == "visual_deck" and img_obj is not None:
        _fit_image_onto_canvas(page, img_obj, (0, 0, W, H))
        return page

    # Mode hybride ou diapositive sans image encore générée : composition typographique nette 1920x1080
    title_font = _load_pil_font(54, bold=True)
    sub_font = _load_pil_font(30, bold=False)
    body_font = _load_pil_font(28, bold=False)
    small_font = _load_pil_font(22, bold=True)

    text_max_x = 1040 if img_obj is not None else 1760
    wrap_chars = 36 if img_obj is not None else 68

    draw.rectangle([88, 76, 98, 128], fill=colors["accent"])
    if slide.category:
        draw.text((118, 86), slide.category.upper()[:45], fill=colors["accent"], font=small_font)

    y = 152
    for line in textwrap.wrap(slide.title or f"Slide {slide.position + 1}", width=max(20, wrap_chars - 10))[:3]:
        draw.text((88, y), line, fill=colors["ink"], font=title_font)
        y += 68

    if slide.subtitle:
        y += 8
        for line in textwrap.wrap(slide.subtitle, width=wrap_chars)[:2]:
            draw.text((88, y), line, fill=colors["muted"], font=sub_font)
            y += 42

    y += 28
    content = slide.content_json if isinstance(slide.content_json, dict) else {}
    lines_to_draw: list[str] = []
    for k in (content.get("kpis") or [])[:4]:
        if isinstance(k, dict):
            lines_to_draw.append(f"• {k.get('value', '')} — {k.get('label', '')}")
    for b in (content.get("bullets") or [])[:5]:
        if isinstance(b, dict):
            prefix = f"{b['bold']} : " if b.get("bold") else ""
            lines_to_draw.append(f"• {prefix}{b.get('text', '')}")
    for c in (content.get("cards") or [])[:4]:
        if isinstance(c, dict):
            lines_to_draw.append(f"▪ {c.get('title', '')} — {c.get('text', '')}")
    if content.get("quote"):
        lines_to_draw.append(f"« {content['quote']} »")
    for t in (content.get("takeaways") or [])[:4]:
        lines_to_draw.append(f"✓ {t}")

    for item in lines_to_draw:
        for wrapped in textwrap.wrap(item, width=wrap_chars)[:3]:
            if y > H - 120:
                break
            draw.text((88, y), wrapped, fill=colors["ink"], font=body_font)
            y += 40
        y += 14
        if y > H - 120:
            break

    if img_obj is not None:
        draw.rounded_rectangle([text_max_x + 40, 96, W - 84, H - 116], radius=20, fill=colors["surface"], outline=colors["accent"], width=2)
        _fit_image_onto_canvas(page, img_obj, (text_max_x + 56, 112, W - 100, H - 132))

    draw.text((W - 190, H - 64), f"{slide.position + 1:02d} / {total:02d}", fill=colors["muted"], font=small_font)
    return page


def build_presentation_pdf_bytes(presentation: Presentation, upload_dir: Path) -> bytes:
    """Compile un PDF binaire 16:9 multi-pages (`1920x1080`, 150 DPI) via Pillow."""
    slides = list(presentation.slides or [])
    if not slides:
        blank = Image.new("RGB", (1920, 1080), "#FAF7F2")
        buf = io.BytesIO()
        blank.save(buf, format="PDF", resolution=150.0)
        return buf.getvalue()

    pages = [_render_slide_to_pil_page(presentation, s, upload_dir, len(slides)) for s in slides]
    buf = io.BytesIO()
    pages[0].save(
        buf,
        format="PDF",
        save_all=True,
        append_images=pages[1:],
        resolution=150.0,
        title=presentation.title or "Presentation monClair",
    )
    return buf.getvalue()

"""Générateur d'export « Super HTML » autonome hors-ligne pour le Studio Cours & Révision (T4).

Produit un fichier `.html` unique, ouvrable hors-ligne dans n'importe quel navigateur,
avec cases à cocher configurables :
- Cours complet mis en page (sommaire cliquable, thème clair/sombre, impression A4)
- Documents intégrés lisibles (images encodées base64 inline + texte OCR + commentaires)
- Mind Map interactive dépliable
- Modules interactifs hors-ligne : Flashcards retournables, Quiz noté, Q/R et Texte erroné
"""

from __future__ import annotations

import base64
import html
import json
import re
from typing import Any

from sqlalchemy.orm import Session

from .models import Course, CourseArtifact, CourseDocument, CourseDocumentBlob


def _md_to_safe_html(md: str) -> str:
    """Convertit un sous-ensemble Markdown en HTML échappé sûr (zéro injection XSS)."""
    if not md:
        return ""
    lines = md.splitlines()
    out: list[str] = []
    in_list = False
    for raw in lines:
        line = raw.rstrip()
        if not line.strip():
            if in_list:
                out.append("</ul>")
                in_list = False
            continue
        escaped = html.escape(line)
        # Formatage inline sûr
        escaped = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", escaped)
        escaped = re.sub(r"\*(.+?)\*", r"<em>\1</em>", escaped)
        escaped = re.sub(r"`([^`]+)`", r"<code>\1</code>", escaped)

        if escaped.startswith("### "):
            if in_list:
                out.append("</ul>")
                in_list = False
            out.append(f"<h4>{escaped[4:]}</h4>")
        elif escaped.startswith("## "):
            if in_list:
                out.append("</ul>")
                in_list = False
            out.append(f"<h3>{escaped[3:]}</h3>")
        elif escaped.startswith("# "):
            if in_list:
                out.append("</ul>")
                in_list = False
            out.append(f"<h2>{escaped[2:]}</h2>")
        elif escaped.startswith(("- ", "* ")):
            if not in_list:
                out.append("<ul>")
                in_list = True
            out.append(f"<li>{escaped[2:]}</li>")
        elif escaped.startswith("&gt; "):
            if in_list:
                out.append("</ul>")
                in_list = False
            out.append(f"<blockquote>{escaped[5:]}</blockquote>")
        else:
            if in_list:
                out.append("</ul>")
                in_list = False
            out.append(f"<p>{escaped}</p>")
    if in_list:
        out.append("</ul>")
    return "\n".join(out)


def _render_mindmap_node(node: dict[str, Any], depth: int = 0) -> str:
    label = html.escape(str(node.get("label") or "Notion"))
    summary = html.escape(str(node.get("summary") or ""))
    children = node.get("children") or []
    sum_html = f'<span class="mm-sum">{summary}</span>' if summary else ""
    if children:
        inner = "".join(_render_mindmap_node(ch, depth + 1) for ch in children if isinstance(ch, dict))
        open_attr = " open" if depth < 2 else ""
        return f'<details class="mm-node mm-d{min(depth, 3)}"{open_attr}><summary><strong>{label}</strong>{sum_html}</summary><div class="mm-children">{inner}</div></details>'
    return f'<div class="mm-leaf mm-d{min(depth, 3)}"><strong>{label}</strong>{sum_html}</div>'


def _safe_json_for_script(obj: Any) -> str:
    return json.dumps(obj, ensure_ascii=False).replace("</", "<\\/")


def build_course_super_html(
    db: Session,
    *,
    course: Course,
    documents: list[CourseDocument],
    artifacts: list[CourseArtifact],
    options: dict[str, bool] | None = None,
    settings: Any = None,
) -> str:
    """Construit le fichier Super HTML autonome complet."""
    opts = {
        "include_course": True,
        "include_documents": True,
        "include_comments": True,
        "include_mindmap": True,
        "include_flashcards": True,
        "include_quiz": True,
        "include_qa": True,
        "include_erroneous_text": True,
    }
    if options:
        for k in opts:
            if k in options:
                opts[k] = bool(options[k])

    docs_by_id = {d.id: d for d in documents if not d.is_deleted}
    toc_items: list[tuple[str, str]] = []
    sections_html: list[str] = []

    if opts["include_course"]:
        for idx, blk in enumerate(course.blocks_json or [], start=1):
            btype = blk.get("type", "section")
            btitle = (blk.get("title") or f"Section {idx}").strip()
            anchor = f"block-{idx}"
            toc_items.append((anchor, btitle))

            comments_html = ""
            if opts["include_comments"] and blk.get("comments"):
                c_items = "".join(
                    f'<li><strong>{html.escape(str(c.get("author", "Moi")))}</strong> : {html.escape(str(c.get("text", "")))}</li>'
                    for c in blk.get("comments") or []
                    if c.get("text")
                )
                if c_items:
                    comments_html = f'<div class="comments-box"><h5>Annotations</h5><ul>{c_items}</ul></div>'

            if btype == "document":
                if not opts["include_documents"]:
                    continue
                doc = docs_by_id.get(blk.get("document_id"))
                if not doc:
                    continue
                media_html = ""
                if doc.blob_sha256 and doc.mime_type.startswith("image/"):
                    blob = db.get(CourseDocumentBlob, doc.blob_sha256)
                    if blob and len(blob.content_bytes) <= 4 * 1024 * 1024:
                        b64 = base64.b64encode(blob.content_bytes).decode("ascii")
                        media_html = f'<img class="doc-img" src="data:{html.escape(doc.mime_type)};base64,{b64}" alt="{html.escape(doc.filename)}" />'
                ocr_html = _md_to_safe_html(doc.ocr_text) if doc.ocr_text else "<p><em>Aucun texte OCR enregistré.</em></p>"
                doc_comments = ""
                if opts["include_comments"] and doc.comments_json:
                    dc = "".join(
                        f'<li><strong>{html.escape(str(c.get("author", "Moi")))}</strong> : {html.escape(str(c.get("text", "")))}</li>'
                        for c in doc.comments_json
                        if c.get("text")
                    )
                    if dc:
                        doc_comments = f'<div class="comments-box"><h5>Notes sur le document</h5><ul>{dc}</ul></div>'
                sections_html.append(
                    f'<section id="{anchor}" class="card doc-card">'
                    f'<div class="badge">Document intégré · {html.escape(doc.mime_type)}</div>'
                    f'<h2>{html.escape(doc.filename)}</h2>'
                    f'{media_html}'
                    f'<details open><summary>Transcription OCR & contenu lisible</summary><div class="prose">{ocr_html}</div></details>'
                    f'{doc_comments}{comments_html}</section>'
                )
            else:
                card_cls = "card note-card" if btype == "note" else "card"
                badge = '<div class="badge">Note personnelle</div>' if btype == "note" else ""
                body_html = _md_to_safe_html(str(blk.get("content_markdown") or ""))
                sections_html.append(
                    f'<section id="{anchor}" class="{card_cls}">{badge}<h2>{html.escape(btitle)}</h2><div class="prose">{body_html}</div>{comments_html}</section>'
                )

    # Extraire les derniers artefacts de chaque type
    latest_by_kind: dict[str, CourseArtifact] = {}
    for art in artifacts:
        if art.kind not in latest_by_kind:
            latest_by_kind[art.kind] = art

    mindmap_html = ""
    if opts["include_mindmap"] and "mindmap" in latest_by_kind:
        root = (latest_by_kind["mindmap"].payload_json or {}).get("root")
        if isinstance(root, dict):
            toc_items.append(("sec-mindmap", "Mind Map interactive"))
            mindmap_html = f'<section id="sec-mindmap" class="card"><h2>Mind Map interactive</h2>{_render_mindmap_node(root)}</section>'

    flashcards_data = (latest_by_kind["flashcards"].payload_json or {}).get("flashcards", []) if (opts["include_flashcards"] and "flashcards" in latest_by_kind) else []
    quiz_data = (latest_by_kind["quiz"].payload_json or {}).get("quiz", []) if (opts["include_quiz"] and "quiz" in latest_by_kind) else []
    qa_data = (latest_by_kind["qa"].payload_json or {}).get("items", []) if (opts["include_qa"] and "qa" in latest_by_kind) else []
    err_data = latest_by_kind["erroneous_text"].payload_json if (opts["include_erroneous_text"] and "erroneous_text" in latest_by_kind) else None

    if flashcards_data:
        toc_items.append(("sec-flashcards", f"Flashcards ({len(flashcards_data)})"))
    if quiz_data:
        toc_items.append(("sec-quiz", f"Quiz QCM ({len(quiz_data)})"))
    if qa_data:
        toc_items.append(("sec-qa", f"Questions / Réponses ({len(qa_data)})"))
    if err_data:
        toc_items.append(("sec-erroneous", "Texte erroné à corriger"))

    toc_html = "".join(f'<a href="#{a}">{html.escape(label)}</a>' for a, label in toc_items)
    created_str = course.created_at.strftime("%d/%m/%Y") if course.created_at else ""
    meta_bits = [b for b in [course.theme, course.class_level, f"Créé le {created_str}" if created_str else ""] if b]

    theme_accents = {
        "Mathématiques": ("#2563eb", "#7c3aed"),
        "Informatique": ("#2563eb", "#7c3aed"),
        "Physique-Chimie": ("#2563eb", "#0284c7"),
        "Ingénierie & Tech": ("#2563eb", "#0284c7"),
        "SVT & Biologie": ("#15803d", "#0d9488"),
        "Médecine & Santé": ("#15803d", "#0d9488"),
        "Histoire": ("#b4532a", "#d97706"),
        "Géographie": ("#b4532a", "#d97706"),
        "Philosophie": ("#b4532a", "#9333ea"),
        "Littérature & Français": ("#b4532a", "#be123c"),
        "Langues": ("#b4532a", "#d97706"),
        "Économie & Finance": ("#0d9488", "#0284c7"),
        "Droit": ("#0d9488", "#2563eb"),
        "Sciences Politiques": ("#0d9488", "#4f46e5"),
        "Gestion & Management": ("#0d9488", "#0284c7"),
        "Art & Culture": ("#be123c", "#db2777"),
    }
    accent_1, accent_2 = theme_accents.get(course.theme or "", ("#4f46e5", "#7c3aed"))

    interactive_payload = {
        "flashcards": flashcards_data,
        "quiz": quiz_data,
        "qa": qa_data,
        "erroneous": err_data,
    }

    from .offline_mode import is_offline_mode

    external_head_assets = (
        ""
        if is_offline_mode(settings)
        else (
            '<link rel="preconnect" href="https://fonts.googleapis.com" />\n'
            '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />\n'
            '<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=JetBrains+Mono:wght@400;500&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" />\n'
            '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css" />\n'
            '<script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js"></script>\n'
            """<script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.min.js" onload="renderMathInElement(document.body,{delimiters:[{left:'$$',right:'$$',display:true},{left:'$',right:'$',display:false},{left:'\\\\(',right:'\\\\)',display:false},{left:'\\\\[',right:'\\\\]',display:true}],throwOnError:false});"></script>\n"""
        )
    )

    return f"""<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>{html.escape(course.title)} — Super Cours HTML</title>
{external_head_assets}<style>
  :root {{ --bg:#faf9f6; --surface:#ffffff; --border:#e5e1d7; --text:#1c1917; --muted:#6b6560; --accent:{accent_1}; --accent2:{accent_2}; --ok:#15803d; --err:#b91c1c; }}
  [data-theme="dark"] {{ --bg:#111318; --surface:#181c24; --border:#2a3140; --text:#f1f5f9; --muted:#94a3b8; --accent:{accent_1}; --accent2:{accent_2}; --ok:#4ade80; --err:#f87171; }}
  * {{ box-sizing:border-box; }}
  body {{ margin:0; font-family:"Plus Jakarta Sans",system-ui,-apple-system,Segoe UI,Roboto,sans-serif; background:var(--bg); color:var(--text); line-height:1.74; font-size:15px; }}
  .layout {{ display:grid; grid-template-columns:270px 1fr; min-height:100vh; }}
  aside {{ position:sticky; top:0; height:100vh; overflow:auto; padding:22px 18px; border-right:1px solid var(--border); background:var(--surface); }}
  aside h3 {{ margin:0 0 12px; font-size:11.5px; text-transform:uppercase; letter-spacing:.08em; color:var(--accent); font-weight:700; }}
  aside nav {{ display:flex; flex-direction:column; gap:5px; }}
  aside a {{ color:var(--text); text-decoration:none; font-size:13.5px; padding:7px 10px; border-radius:9px; font-weight:500; }}
  aside a:hover {{ background:color-mix(in srgb, var(--accent) 10%, var(--bg)); color:var(--accent); }}
  main {{ max-width:900px; width:100%; margin:0 auto; padding:32px 28px 84px; }}
  header.hero {{ position:relative; margin-bottom:24px; padding:26px 28px; border-radius:18px; border:1px solid color-mix(in srgb, var(--accent) 28%, var(--border)); background:linear-gradient(135deg, color-mix(in srgb, var(--accent) 11%, var(--surface)) 0%, color-mix(in srgb, var(--accent2) 6%, var(--surface)) 100%); display:flex; justify-content:space-between; gap:16px; align-items:flex-start; flex-wrap:wrap; overflow:hidden; }}
  header.hero::before {{ content:""; position:absolute; inset:0 0 auto 0; height:4px; background:linear-gradient(90deg, var(--accent), var(--accent2)); }}
  header.hero h1 {{ margin:0; font-family:"Instrument Serif",Georgia,serif; font-size:36px; font-weight:400; line-height:1.12; letter-spacing:-0.015em; }}
  .meta {{ color:var(--muted); font-size:13.5px; margin-top:6px; font-weight:500; }}
  .btn {{ cursor:pointer; border:1px solid var(--border); background:var(--surface); color:var(--text); padding:8px 13px; border-radius:9px; font-size:13px; font-weight:600; }}
  .btn-primary {{ background:var(--accent); color:#fff; border-color:var(--accent); }}
  .card {{ background:var(--surface); border:1px solid var(--border); border-left:3px solid color-mix(in srgb, var(--accent) 55%, var(--border)); border-radius:15px; padding:24px 28px; margin-bottom:18px; }}
  .card h2 {{ margin:0 0 12px; font-family:"Instrument Serif",Georgia,serif; font-size:26px; font-weight:400; color:var(--text); line-height:1.2; }}
  .prose h2, .prose h3 {{ font-family:"Instrument Serif",Georgia,serif; font-weight:400; color:var(--accent); }}
  .prose strong {{ color:color-mix(in srgb, var(--accent) 34%, var(--text)); }}
  .prose blockquote {{ margin:14px 0; padding:12px 16px; border-left:4px solid var(--accent); border-radius:0 10px 10px 0; background:color-mix(in srgb, var(--accent) 8%, var(--bg)); }}
  .prose li::marker {{ color:var(--accent); font-weight:700; }}
  .prose code {{ font-family:"JetBrains Mono",monospace; font-size:0.88em; padding:2px 6px; border-radius:6px; background:color-mix(in srgb, var(--accent) 10%, var(--bg)); color:var(--accent); }}
  .note-card {{ border-left:4px solid #d97706; background:color-mix(in srgb, #f59e0b 7%, var(--surface)); }}
  .doc-img {{ max-width:100%; border-radius:10px; border:1px solid var(--border); margin:12px 0; }}
  .badge {{ display:inline-block; font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:.06em; color:var(--accent); margin-bottom:6px; }}
  .comments-box {{ margin-top:14px; padding:12px 14px; border-radius:10px; background:var(--bg); font-size:13.5px; border:1px solid var(--border); }}
  .comments-box h5 {{ margin:0 0 6px; font-size:11.5px; color:var(--muted); text-transform:uppercase; letter-spacing:.05em; }}
  .mm-node, .mm-leaf {{ margin:8px 0 8px 14px; padding:8px 12px; border-left:2px solid var(--accent); background:var(--bg); border-radius:8px; }}
  .mm-sum {{ display:block; font-size:13px; color:var(--muted); font-weight:400; margin-top:2px; }}
  .fc-box {{ border:1px solid var(--border); border-radius:12px; padding:24px; text-align:center; cursor:pointer; background:var(--bg); min-height:140px; display:flex; flex-direction:column; justify-content:center; }}
  .quiz-opt {{ display:block; width:100%; text-align:left; margin:6px 0; padding:10px 12px; border:1px solid var(--border); border-radius:8px; background:var(--bg); color:var(--text); cursor:pointer; }}
  .quiz-opt.ok {{ border-color:var(--ok); font-weight:600; }}
  .quiz-opt.ko {{ border-color:var(--err); }}
  @media (max-width:860px) {{ .layout {{ grid-template-columns:1fr; }} aside {{ position:static; height:auto; border-right:0; border-bottom:1px solid var(--border); }} }}
  @media print {{ aside, .no-print {{ display:none !important; }} .layout {{ display:block; }} }}
</style>
</head>
<body>
<div class="layout">
  <aside>
    <h3>Sommaire du cours</h3>
    <nav>{toc_html}</nav>
  </aside>
  <main>
    <header class="hero">
      <div>
        <h1 style="margin:0">{html.escape(course.title)}</h1>
        <div class="meta">{html.escape(" · ".join(meta_bits))}</div>
      </div>
      <div class="no-print" style="display:flex;gap:8px">
        <button class="btn" onclick="document.documentElement.dataset.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'">Thème clair/sombre</button>
        <button class="btn btn-primary" onclick="window.print()">Imprimer / PDF</button>
      </div>
    </header>
    {"".join(sections_html)}
    {mindmap_html}
    <div id="interactive-root"></div>
  </main>
</div>
<script>
const DATA = {_safe_json_for_script(interactive_payload)};
const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const root = document.getElementById('interactive-root');
if (DATA.flashcards && DATA.flashcards.length) {{
  let idx = 0, flipped = false;
  const sec = document.createElement('section'); sec.id = 'sec-flashcards'; sec.className = 'card';
  const renderFc = () => {{
    const c = DATA.flashcards[idx];
    sec.innerHTML = '<h2>Flashcards (' + (idx+1) + '/' + DATA.flashcards.length + ')</h2>' +
      '<div class="fc-box" id="fc-card"><div class="badge">' + (flipped ? 'Réponse' : 'Question · cliquer pour retourner') + '</div><div>' + esc(flipped ? c.back : c.front) + '</div></div>' +
      '<div style="display:flex;gap:8px;margin-top:12px"><button class="btn" id="fc-prev">Précédente</button><button class="btn btn-primary" id="fc-next">Suivante</button></div>';
    sec.querySelector('#fc-card').onclick = () => {{ flipped = !flipped; renderFc(); }};
    sec.querySelector('#fc-prev').onclick = () => {{ idx = (idx - 1 + DATA.flashcards.length) % DATA.flashcards.length; flipped = false; renderFc(); }};
    sec.querySelector('#fc-next').onclick = () => {{ idx = (idx + 1) % DATA.flashcards.length; flipped = false; renderFc(); }};
  }};
  renderFc(); root.appendChild(sec);
}}
if (DATA.quiz && DATA.quiz.length) {{
  const sec = document.createElement('section'); sec.id = 'sec-quiz'; sec.className = 'card';
  let htmlQ = '<h2>Quiz interactif (' + DATA.quiz.length + ' questions)</h2>';
  DATA.quiz.forEach((q, qi) => {{
    htmlQ += '<div style="margin-bottom:16px"><strong>' + (qi+1) + '. ' + esc(q.question) + '</strong><div id="q-opts-' + qi + '"></div><div id="q-exp-' + qi + '" class="meta"></div></div>';
  }});
  sec.innerHTML = htmlQ;
  DATA.quiz.forEach((q, qi) => {{
    const box = sec.querySelector('#q-opts-' + qi);
    (q.options || []).forEach((opt, oi) => {{
      const b = document.createElement('button'); b.className = 'quiz-opt'; b.textContent = opt;
      b.onclick = () => {{
        b.classList.add(oi === q.correct_index ? 'ok' : 'ko');
        sec.querySelector('#q-exp-' + qi).textContent = (oi === q.correct_index ? 'Bonne réponse ! ' : 'Réponse attendue : ' + (q.options[q.correct_index] || '') + '. ') + (q.explanation || '');
      }};
      box.appendChild(b);
    }});
  }});
  root.appendChild(sec);
}}
if (DATA.qa && DATA.qa.length) {{
  const sec = document.createElement('section'); sec.id = 'sec-qa'; sec.className = 'card';
  sec.innerHTML = '<h2>Questions / Réponses</h2>' + DATA.qa.map((item, i) => '<details style="margin:8px 0"><summary><strong>' + (i+1) + '. ' + esc(item.question) + '</strong></summary><p>' + esc(item.expected_answer) + '</p></details>').join('');
  root.appendChild(sec);
}}
if (DATA.erroneous && DATA.erroneous.erroneous_text) {{
  const sec = document.createElement('section'); sec.id = 'sec-erroneous'; sec.className = 'card';
  const errs = (DATA.erroneous.errors || []).map(e => '<li><strong>' + esc(e.wrong_excerpt) + '</strong> → ' + esc(e.correction) + ' (' + esc(e.explanation || '') + ')</li>').join('');
  sec.innerHTML = '<h2>Texte erroné à corriger</h2><p>' + esc(DATA.erroneous.erroneous_text) + '</p><details><summary>Voir la correction des erreurs</summary><ul>' + errs + '</ul></details>';
  root.appendChild(sec);
}}
</script>
</body>
</html>"""

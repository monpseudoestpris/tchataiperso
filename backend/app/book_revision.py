"""Module *Sprout* pour la génération ciblée de Flashcards & Quiz (10 / 20 / 30, zéro doublon).

Fonctionnalités :
- 12 thèmes / aspects du livre (`all`, `lecture_comprehension`, `personnages`, `lieux`, `intrigue`,
  `interet`, `style`, `auteur`, `contexte_historique`, `citations`, `etudes_francais`, `critiques`).
- 3 modes de Quiz (`mixte`, `controle_lecture`, `comprehension`).
- Ancrage sur l'ensemble du contenu de la fiche (chapitres/résumé, personnages, lieux, intrigues,
  intention/morale, auteur, faits historiques, style, citations, études de français, notes).
- Déduplication stricte (exacte + Jaccard lexical >= 0.78) et génération par lots + passe de complément
  bornée pour livrer réellement 10 / 20 / 30 éléments tous différents.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any

from .book_generator import (
    _STUDY_LEVEL_LABELS,
    _call_book_llm,
    normalize_flashcards_items,
    normalize_quiz_items,
)
from .book_models import BookSheet
from .courses_router_ai import extract_json_object

REVISION_COUNTS: tuple[int, ...] = (10, 20, 30)

REVISION_THEME_SPECS: dict[str, dict[str, str]] = {
    "all": {
        "label": "Tout le livre (mélange équilibré)",
        "category": "general",
        "instruction": (
            "Couvre de manière équilibrée tous les aspects du livre : lecture & compréhension, "
            "personnages, lieux, intrigue, intérêt/morale, style, auteur, faits historiques et citations."
        ),
    },
    "lecture_comprehension": {
        "label": "Lecture & compréhension du livre",
        "category": "lecture_comprehension",
        "instruction": (
            "Teste si le lecteur a réellement lu et compris le livre : scènes clés, chronologie des "
            "événements, qui fait quoi, causes et conséquences, motivations des personnages et sens global."
        ),
    },
    "personnages": {
        "label": "Personnages",
        "category": "personnages",
        "instruction": (
            "Concentre-toi exclusivement sur les personnages : identité, rôle, psychologie, évolution, "
            "relations, conflits entre personnages et actions marquantes."
        ),
    },
    "lieux": {
        "label": "Lieux clés",
        "category": "lieux",
        "instruction": (
            "Concentre-toi exclusivement sur les lieux du livre : géographie, atmosphère, valeur symbolique, "
            "oppositions d'espaces et scènes majeures qui s'y déroulent."
        ),
    },
    "intrigue": {
        "label": "Intrigues & structure",
        "category": "intrigue",
        "instruction": (
            "Concentre-toi exclusivement sur l'intrigue, l'arc narratif, les péripéties, les sous-intrigues, "
            "les rebondissements, les conflits centraux et le dénouement."
        ),
    },
    "interet": {
        "label": "Intérêt, intention & morale",
        "category": "interet",
        "instruction": (
            "Concentre-toi exclusivement sur l'intérêt du livre : pourquoi l'auteur l'a écrit, la morale, "
            "le message, ce que l'œuvre apporte au lecteur et l'essentiel à retenir."
        ),
    },
    "style": {
        "label": "Style & écriture",
        "category": "style",
        "instruction": (
            "Concentre-toi exclusivement sur le style et l'écriture : procédés stylistiques, registres, "
            "point de vue narratif, focalisation, rythme, ironie, choix lexicaux et effets de sens."
        ),
    },
    "auteur": {
        "label": "L'auteur",
        "category": "auteur",
        "instruction": (
            "Concentre-toi exclusivement sur l'auteur : biographie utile, époque, parcours, place dans "
            "l'histoire littéraire, engagements, lien entre sa vie/pensée et ce livre, autres œuvres majeures."
        ),
    },
    "contexte_historique": {
        "label": "Faits historiques",
        "category": "contexte_historique",
        "instruction": (
            "Concentre-toi exclusivement sur les faits historiques, sociaux, politiques et culturels "
            "qui permettent de comprendre le livre, ses personnages et ses enjeux."
        ),
    },
    "citations": {
        "label": "Citations clés",
        "category": "citations",
        "instruction": (
            "Concentre-toi exclusivement sur les citations marquantes du livre : contexte précis, "
            "locuteur, portée thématique et analyse littéraire."
        ),
    },
    "etudes_francais": {
        "label": "Études de français",
        "category": "etudes_francais",
        "instruction": (
            "Concentre-toi sur la préparation scolaire/universitaire : thèmes majeurs, problématiques "
            "de dissertation/commentaire, œuvres comparables et repères d'examen."
        ),
    },
    "critiques": {
        "label": "Critiques & réception",
        "category": "critiques",
        "instruction": (
            "Concentre-toi sur la réception historique, les critiques modernes, les forces, les débats, "
            "les limites et l'héritage culturel du livre."
        ),
    },
}

QUIZ_MODE_INSTRUCTIONS: dict[str, str] = {
    "mixte": (
        "Équilibre environ 50 % de questions « Contrôle de lecture » (`focus_mode`: \"controle_lecture\" — "
        "scènes précises, chronologie, faits concrets, qui fait quoi) et 50 % de questions « Compréhension & Analyse » "
        "(`focus_mode`: \"comprehension\" — motivations, causes/conséquences, enjeux, morale, style, contexte)."
    ),
    "controle_lecture": (
        "Mode CONTRÔLE DE LECTURE uniquement (`focus_mode`: \"controle_lecture\") : vérifie que le lecteur a "
        "vraiment lu le livre avec des questions précises sur les scènes, l'ordre des événements, les actions "
        "des personnages, les lieux et détails marquants."
    ),
    "comprehension": (
        "Mode COMPRÉHENSION & ANALYSE uniquement (`focus_mode`: \"comprehension\") : teste la compréhension "
        "profonde : motivations psychologiques, liens cause-conséquence, enjeux moraux/sociaux, symbolique, "
        "style et éclairage historique."
    ),
}

_DEDUP_STOPWORDS = frozenset(
    {
        "le", "la", "les", "un", "une", "des", "du", "de", "d", "l", "et", "ou", "en",
        "au", "aux", "a", "sur", "dans", "par", "pour", "avec", "sans", "que", "qui",
        "quoi", "quel", "quelle", "quels", "quelles", "est", "sont", "ce", "cet", "cette",
        "ces", "son", "sa", "ses", "leur", "leurs", "plus", "très", "comme", "livre",
        "roman", "oeuvre", "œuvre", "auteur",
    }
)


def _normalize_dedup_text(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", text or "")
    stripped = "".join(ch for ch in nfkd if not unicodedata.combining(ch))
    return re.sub(r"[^a-z0-9]+", " ", stripped.lower()).strip()


def _dedup_tokens(text: str) -> set[str]:
    norm = _normalize_dedup_text(text)
    return {t for t in norm.split() if len(t) >= 3 and t not in _DEDUP_STOPWORDS}


def is_near_duplicate(candidate: str, seen_norms: list[str], seen_token_sets: list[set[str]]) -> bool:
    """Détecte les doublons exacts et quasi-doublons (Jaccard >= 0.78 sur mots significatifs)."""
    norm = _normalize_dedup_text(candidate)
    if not norm:
        return True
    if norm in seen_norms:
        return True
    cand_tokens = _dedup_tokens(candidate)
    if len(cand_tokens) >= 4:
        for prev_tokens in seen_token_sets:
            if len(prev_tokens) < 4:
                continue
            inter = len(cand_tokens & prev_tokens)
            union = len(cand_tokens | prev_tokens)
            if union > 0 and (inter / union) >= 0.78:
                return True
    return False


def _register_seen(text: str, seen_norms: list[str], seen_token_sets: list[set[str]]) -> None:
    seen_norms.append(_normalize_dedup_text(text))
    seen_token_sets.append(_dedup_tokens(text))


def build_rich_book_revision_context(sheet: BookSheet, *, theme: str = "all", max_chars: int = 14_000) -> str:
    """Compile le contenu complet de la fiche en priorisant la section du thème ciblé."""
    summary = sheet.summary_json or {}
    characters = sheet.characters_json or []
    places = sheet.places_json or []
    plots = sheet.plots_json or {}
    critiques = sheet.critiques_json or {}
    purpose = critiques.get("purpose_and_takeaways") if isinstance(critiques, dict) else None
    french = sheet.french_studies_json or {}

    sections: dict[str, str] = {}

    # Résumé / Chapitres
    sum_parts: list[str] = []
    if summary.get("overview"):
        sum_parts.append(f"Vue globale : {summary['overview']}")
    for ch in (summary.get("chapters") or [])[:18]:
        if isinstance(ch, dict):
            ev = ", ".join(str(x) for x in (ch.get("key_events") or [])[:4])
            sum_parts.append(
                f"{ch.get('number', '')} — {ch.get('title', '')} : {str(ch.get('summary') or '')[:360]}"
                + (f" | Scènes : {ev}" if ev else "")
                + (f" | Enjeux : {ch.get('key_stakes', '')}" if ch.get("key_stakes") else "")
            )
    for pg in (summary.get("pages") or [])[:12]:
        if isinstance(pg, dict):
            sum_parts.append(f"Page {pg.get('page_number', '')} ({pg.get('heading', '')}) : {str(pg.get('content') or '')[:420]}")
    if sum_parts:
        sections["lecture_comprehension"] = "## Résumé & Chapitres\n" + "\n".join(sum_parts)

    # Personnages
    if characters:
        ch_lines = [
            f"- {c.get('name', '')} ({c.get('role', '')}) : {c.get('portrait', '')} "
            f"Évolution : {c.get('evolution', '')} Relations : {c.get('relationships', '')}"
            for c in characters[:14]
            if isinstance(c, dict)
        ]
        sections["personnages"] = "## Personnages\n" + "\n".join(ch_lines)

    # Lieux
    if places:
        pl_lines = [
            f"- {p.get('name', '')} : {p.get('description', '')} Symbolique : {p.get('symbolism', '')} "
            f"Scènes : {p.get('key_scenes', '')}"
            for p in places[:12]
            if isinstance(p, dict)
        ]
        sections["lieux"] = "## Lieux clés\n" + "\n".join(pl_lines)

    # Intrigues
    plot_parts: list[str] = []
    if plots.get("main_plot"):
        plot_parts.append(f"Intrigue principale : {plots['main_plot']}")
    for st in (plots.get("narrative_arc") or [])[:8]:
        if isinstance(st, dict):
            plot_parts.append(f"- {st.get('stage', '')} : {st.get('detail', '')}")
    for sub in (plots.get("subplots") or [])[:6]:
        if isinstance(sub, dict):
            plot_parts.append(f"- Sous-intrigue {sub.get('title', '')} : {sub.get('summary', '')}")
    if plots.get("central_conflicts"):
        plot_parts.append("Conflits : " + " ; ".join(str(x) for x in plots["central_conflicts"][:6]))
    if plot_parts:
        sections["intrigue"] = "## Intrigues & Structure\n" + "\n".join(plot_parts)

    # Intérêt, intention & morale
    if isinstance(purpose, dict):
        purp_lines: list[str] = []
        for key, lbl in (
            ("why_author_wrote", "Intention de l'auteur"),
            ("moral_and_message", "Morale & message"),
            ("what_it_brings", "Ce qu'apporte le livre"),
        ):
            blk = purpose.get(key)
            if isinstance(blk, dict) and blk.get("text"):
                purp_lines.append(f"- {lbl} : {blk['text']}")
        for tk in (purpose.get("key_takeaways") or [])[:8]:
            if isinstance(tk, dict) and tk.get("point"):
                purp_lines.append(f"- Essentiel ({tk.get('title', '')}) : {tk['point']}")
        if purp_lines:
            sections["interet"] = "## Intérêt, Intention & Morale\n" + "\n".join(purp_lines)

    # Auteur
    ap = french.get("author_profile")
    if isinstance(ap, dict):
        ap_lines = [
            f"Auteur : {sheet.author or 'Inconnu'}",
            f"Biographie : {ap.get('bio_summary', '')}",
            f"Époque & parcours : {ap.get('dates_and_background', '')}",
            f"Place littéraire : {ap.get('literary_position', '')}",
            f"Lien avec le livre : {ap.get('link_to_book', '')}",
            "Autres œuvres : " + ", ".join(str(x) for x in (ap.get("other_key_works") or [])[:5]),
        ]
        sections["auteur"] = "## L'Auteur\n" + "\n".join(line for line in ap_lines if line.strip())
    elif sheet.author:
        sections["auteur"] = f"## L'Auteur\nAuteur : {sheet.author} (parution : {sheet.publication_year or 'n/c'}, mouvement : {sheet.literary_movement or 'n/c'})."

    # Faits historiques
    hf_parts: list[str] = []
    if french.get("historical_context"):
        hf_parts.append(f"Contexte : {french['historical_context']}")
    for fact in (french.get("historical_facts") or [])[:8]:
        if isinstance(fact, dict):
            hf_parts.append(
                f"- [{fact.get('date_or_period', '')}] {fact.get('event', '')} : {fact.get('explanation', '')} "
                f"→ Lien livre : {fact.get('link_to_book', '')}"
            )
    if hf_parts:
        sections["contexte_historique"] = "## Faits historiques\n" + "\n".join(hf_parts)

    # Style
    st_parts: list[str] = []
    if french.get("style_overview"):
        st_parts.append(f"Vue d'ensemble du style : {french['style_overview']}")
    for dev in (french.get("stylistic_devices") or [])[:10]:
        if isinstance(dev, dict):
            st_parts.append(f"- {dev.get('device', '')} : {dev.get('effect', '')} (Ex. {dev.get('example', '')})")
    if st_parts:
        sections["style"] = "## Style & Procédés stylistiques\n" + "\n".join(st_parts)

    # Citations
    if french.get("key_quotes"):
        q_lines = [
            f"- {q.get('quote', '')} ({q.get('context', '')}) — {q.get('analysis', '')}"
            for q in french["key_quotes"][:10]
            if isinstance(q, dict)
        ]
        sections["citations"] = "## Citations clés\n" + "\n".join(q_lines)

    # Études de français
    fr_parts: list[str] = []
    if french.get("themes"):
        fr_parts.append("Thèmes : " + " ; ".join(str(x) for x in french["themes"][:10]))
    for tp in (french.get("essay_topics") or [])[:6]:
        if isinstance(tp, dict):
            fr_parts.append(f"- Sujet : {tp.get('question', '')} ({' / '.join(tp.get('axes') or [])})")
    if french.get("comparable_works"):
        fr_parts.append("Œuvres comparables : " + " ; ".join(str(x) for x in french["comparable_works"][:6]))
    if fr_parts:
        sections["etudes_francais"] = "## Études de français\n" + "\n".join(fr_parts)

    # Critiques
    if isinstance(critiques, dict):
        cr_parts = [
            f"Réception historique : {critiques.get('historical_reception', '')}",
            f"Analyse moderne : {critiques.get('modern_analysis', '')}",
            f"Héritage : {critiques.get('legacy', '')}",
        ]
        cr_clean = [p for p in cr_parts if not p.endswith(": ")]
        if cr_clean:
            sections["critiques"] = "## Critiques & Réception\n" + "\n".join(cr_clean)

    # Ordre de priorité : section du thème demandé en premier, puis résumé, puis le reste
    priority_order = [theme, "lecture_comprehension", "personnages", "intrigue", "interet", "style", "auteur", "contexte_historique", "lieux", "citations", "etudes_francais", "critiques"]
    ordered_keys: list[str] = []
    for k in priority_order:
        if k in sections and k not in ordered_keys:
            ordered_keys.append(k)

    out_chunks: list[str] = []
    total = 0
    for k in ordered_keys:
        block = sections[k]
        if total + len(block) > max_chars:
            remaining = max_chars - total
            if remaining > 300:
                out_chunks.append(block[:remaining])
            break
        out_chunks.append(block)
        total += len(block) + 2

    if sheet.personal_notes and total + 600 < max_chars:
        out_chunks.append("## Notes personnelles du lecteur\n" + sheet.personal_notes[:800])

    return "\n\n".join(out_chunks).strip() or f"Œuvre : {sheet.title} ({sheet.author})."


_DEMO_FACETS: tuple[str, ...] = (
    "le point de départ et le déclencheur initial",
    "un conflit familial ou social souterrain",
    "une scène charnière et ses répercussions",
    "un trait psychologique décisif du héros",
    "une opposition symbolique entre deux espaces",
    "un détail matériel révélateur du récit",
    "une métamorphose progressive au fil des chapitres",
    "un dilemme moral sans issue simple",
    "un effet d'ironie dramatique ou de contraste",
    "la tension entre ambitions individuelles et normes",
    "un secret dissimulé ou un malentendu persistant",
    "un basculement décisif vers le dénouement",
    "un repère chronologique essentiel de l'intrigue",
    "une relation de rivalité ou d'attachement ambigu",
    "un débat critique majeur suscité à la parution",
    "le rôle d'un objet ou d'un héritage concret",
    "le regard porté sur l'argent et la respectabilité",
    "la voix narrative et la focalisation choisie",
    "une rupture de rythme ou de tonalité marquante",
    "le poids du passé et de la mémoire",
    "l'influence de la presse ou de l'opinion publique",
    "un dialogue révélant une vérité cachée",
    "un portrait physique traduisant un état intérieur",
    "la fonction d'un personnage secondaire clé",
    "l'ouverture et la clôture en miroir",
    "la critique implicite des illusions romantiques",
    "l'ancrage géographique et maritime ou urbain",
    "la portée universelle du message final",
    "un procédé stylistique emblématique de la plume",
    "le lien avec le parcours biographique de l'écrivain",
    "une transformation politique ou économique de l'époque",
    "une citation résumant la vision du monde de l'œuvre",
    "une comparaison éclairante avec un autre classique",
    "une erreur d'interprétation fréquente à éviter",
    "le sens profond du titre choisi pour le volume",
)


def _build_demo_flashcards(
    *,
    title: str,
    author: str,
    theme: str,
    count: int,
    seen_norms: list[str],
    seen_token_sets: list[set[str]],
) -> list[dict[str, str]]:
    """Produit exactement `count` flashcards uniques et alignées sur `theme` en mode démo."""
    spec = REVISION_THEME_SPECS.get(theme, REVISION_THEME_SPECS["all"])
    author_label = author.strip() or "l'auteur"
    all_categories = [
        "lecture_comprehension",
        "personnages",
        "lieux",
        "intrigue",
        "interet",
        "style",
        "auteur",
        "contexte_historique",
        "citations",
        "etudes_francais",
        "critiques",
    ]
    verbs = ("comment s'illustre", "pourquoi compte", "que révèle", "en quoi éclaire")

    cards: list[dict[str, str]] = []
    idx = 0
    while len(cards) < count and idx < count * 8:
        idx += 1
        cat = all_categories[(idx - 1) % len(all_categories)] if theme == "all" else spec["category"]
        cat_label = REVISION_THEME_SPECS.get(cat, spec)["label"]
        facet = _DEMO_FACETS[(idx - 1) % len(_DEMO_FACETS)]
        cycle = (idx - 1) // len(_DEMO_FACETS)
        verb = verbs[cycle % len(verbs)]
        suffix = f" (volet approfondi {cycle + 1})" if cycle > 0 else ""
        front = (
            f"Dans « {title} » ({author_label}) [{cat_label}] : "
            f"{verb} {facet}{suffix} ?"
        )
        if is_near_duplicate(front, seen_norms, seen_token_sets):
            continue
        _register_seen(front, seen_norms, seen_token_sets)
        cards.append(
            {
                "category": cat,
                "front": front,
                "back": (
                    f"Sur l'axe {cat_label.lower()}, « {title} » met en lumière {facet} "
                    f"à travers l'évolution concrète des personnages et des enjeux du récit (repère #{idx})."
                ),
                "hint": f"Reliez {facet} au thème « {cat_label} » dans « {title} ».",
            }
        )
    return cards


def _build_demo_quiz(
    *,
    title: str,
    author: str,
    theme: str,
    quiz_mode: str,
    count: int,
    seen_norms: list[str],
    seen_token_sets: list[set[str]],
) -> list[dict[str, Any]]:
    """Produit exactement `count` questions QCM uniques alignées sur `theme` et `quiz_mode` en mode démo."""
    spec = REVISION_THEME_SPECS.get(theme, REVISION_THEME_SPECS["all"])
    author_label = author.strip() or "l'auteur"
    all_categories = [
        "lecture_comprehension",
        "personnages",
        "lieux",
        "intrigue",
        "interet",
        "style",
        "auteur",
        "contexte_historique",
        "citations",
        "etudes_francais",
        "critiques",
    ]
    questions: list[dict[str, Any]] = []
    idx = 0
    while len(questions) < count and idx < count * 8:
        idx += 1
        cat = all_categories[(idx - 1) % len(all_categories)] if theme == "all" else spec["category"]
        cat_label = REVISION_THEME_SPECS.get(cat, spec)["label"]
        facet = _DEMO_FACETS[(idx - 1) % len(_DEMO_FACETS)]
        cycle = (idx - 1) // len(_DEMO_FACETS)
        cycle_note = f" (série {cycle + 1})" if cycle > 0 else ""
        if quiz_mode == "controle_lecture":
            focus = "controle_lecture"
            stem = f"Dans « {title} » ({author_label}), quel fait lu illustre {facet} ({cat_label}){cycle_note} ?"
        elif quiz_mode == "comprehension":
            focus = "comprehension"
            stem = f"Dans « {title} » ({author_label}), quelle interprétation explique {facet} ({cat_label}){cycle_note} ?"
        else:
            focus = "controle_lecture" if idx % 2 == 1 else "comprehension"
            verb = "quel événement précis montre" if focus == "controle_lecture" else "quel enjeu profond éclaire"
            stem = f"Dans « {title} » ({author_label}), {verb} {facet} ({cat_label}){cycle_note} ?"

        if is_near_duplicate(stem, seen_norms, seen_token_sets):
            continue
        _register_seen(stem, seen_norms, seen_token_sets)
        correct_idx = (idx - 1) % 4
        distractors = [
            f"Une interprétation anachronique étrangère à l'univers de « {title} »",
            f"Un élément secondaire contredit par le déroulement du récit (variante {idx}A)",
            f"Une confusion avec un autre genre sans lien avec {author_label} (variante {idx}B)",
        ]
        good = f"L'analyse fidèle articulant {facet} et le sens de « {title} » ({cat_label})"
        options = list(distractors)
        options.insert(correct_idx, good)
        questions.append(
            {
                "question": stem,
                "options": options,
                "correct_index": correct_idx,
                "hint": f"Appuyez-vous sur les repères clés liés à {facet} dans « {title} ».",
                "explanation": f"Dans « {title} », {facet} relie directement les faits lus à leur portée ({cat_label}).",
                "category": cat,
                "focus_mode": focus,
            }
        )
    return questions


async def _generate_flashcards_batch_llm(
    settings: Any,
    *,
    title: str,
    author: str,
    study_level: str,
    theme: str,
    batch_count: int,
    context_text: str,
    avoid_fronts: list[str],
) -> list[dict[str, str]]:
    spec = REVISION_THEME_SPECS.get(theme, REVISION_THEME_SPECS["all"])
    level_label = _STUDY_LEVEL_LABELS.get(study_level, _STUDY_LEVEL_LABELS["lycee"])
    avoid_block = "\n".join(f"- {f[:150]}" for f in avoid_fronts[-60:]) or "Aucune"
    cat_rule = (
        f'Utilise exactement `"category": "{spec["category"]}"` pour chaque carte.'
        if theme != "all"
        else 'Varie `"category"` parmi : `lecture_comprehension`, `personnages`, `lieux`, `intrigue`, `interet`, `style`, `auteur`, `contexte_historique`, `citations`, `etudes_francais`, `critiques`.'
    )

    prompt = f"""Œuvre : « {title} » ({author or 'auteur à respecter'}) — Niveau : {level_label}.
Thème ciblé : {spec['label']}.
Consigne thématique : {spec['instruction']}

<book_sheet_context>
{context_text}
</book_sheet_context>

Questions de flashcards DÉJÀ EXISTANTES (NE JAMAIS répéter ni reformuler la même idée) :
{avoid_block}

Génère EXACTEMENT {batch_count} nouvelles flashcards TOUTES DIFFÉRENTES (angles distincts, zéro redondance).
Règles pédagogiques strictes :
- Chaque flashcard doit être 100 % AUTOSUFFISANTE (nomme toujours le titre « {title} » et le contexte explicite ; jamais de « ce personnage » ou « cette scène » sans le nommer).
- Réponses précises, concrètes et vérifiables sur le livre ; ajoute un `hint` utile (sans donner la réponse).
- {cat_rule}

Retourne UNIQUEMENT cet objet JSON :
{{
  "flashcards": [
    {{"category": "{spec['category']}", "front": "...", "back": "...", "hint": "..."}}
  ]
}}"""

    raw = await _call_book_llm(
        settings,
        [
            {"role": "system", "content": "Tu es concepteur pédagogique en Lettres. Réponds UNIQUEMENT en JSON valide en français."},
            {"role": "user", "content": prompt},
        ],
        max_tokens=min(12_000, 1200 + batch_count * 420),
        temperature=0.55,
        timeout_seconds=110.0,
    )
    parsed = extract_json_object(raw) or {}
    return normalize_flashcards_items(parsed.get("flashcards"), max_items=batch_count + 5)


async def _generate_quiz_batch_llm(
    settings: Any,
    *,
    title: str,
    author: str,
    study_level: str,
    theme: str,
    quiz_mode: str,
    batch_count: int,
    context_text: str,
    avoid_questions: list[str],
) -> list[dict[str, Any]]:
    spec = REVISION_THEME_SPECS.get(theme, REVISION_THEME_SPECS["all"])
    mode_instr = QUIZ_MODE_INSTRUCTIONS.get(quiz_mode, QUIZ_MODE_INSTRUCTIONS["mixte"])
    level_label = _STUDY_LEVEL_LABELS.get(study_level, _STUDY_LEVEL_LABELS["lycee"])
    avoid_block = "\n".join(f"- {q[:150]}" for q in avoid_questions[-60:]) or "Aucune"
    cat_rule = (
        f'Utilise `"category": "{spec["category"]}"` pour chaque question.'
        if theme != "all"
        else 'Varie `"category"` selon l\'aspect testé (`lecture_comprehension`, `personnages`, `lieux`, `intrigue`, `interet`, `style`, `auteur`, `contexte_historique`, `citations`, `etudes_francais`, `critiques`).'
    )

    prompt = f"""Œuvre : « {title} » ({author or 'auteur à respecter'}) — Niveau : {level_label}.
Thème ciblé : {spec['label']}.
Consigne thématique : {spec['instruction']}
Mode d'évaluation : {mode_instr}

<book_sheet_context>
{context_text}
</book_sheet_context>

Questions DÉJÀ POSÉES (NE JAMAIS répéter ni reformuler la même question) :
{avoid_block}

Génère EXACTEMENT {batch_count} nouvelles questions QCM TOUTES DIFFÉRENTES.
Règles pédagogiques strictes :
- 4 options plausibles de longueur équilibrée (distracteurs diagnostiques réalistes, JAMAIS de blagues absurdes ni « toutes les réponses »).
- Varie la position de `correct_index` (0, 1, 2, 3).
- Chaque question inclut `hint` (indice avant réponse), `explanation` (explication pédagogique détaillée), `category` et `focus_mode` (`"controle_lecture"` ou `"comprehension"`).
- {cat_rule}

Retourne UNIQUEMENT cet objet JSON :
{{
  "quiz": [
    {{
      "question": "...",
      "options": ["Option A", "Option B", "Option C", "Option D"],
      "correct_index": 1,
      "hint": "...",
      "explanation": "...",
      "category": "{spec['category']}",
      "focus_mode": "controle_lecture"
    }}
  ]
}}"""

    raw = await _call_book_llm(
        settings,
        [
            {"role": "system", "content": "Tu es concepteur pédagogique en Lettres. Réponds UNIQUEMENT en JSON valide en français."},
            {"role": "user", "content": prompt},
        ],
        max_tokens=min(14_000, 1400 + batch_count * 520),
        temperature=0.55,
        timeout_seconds=120.0,
    )
    parsed = extract_json_object(raw) or {}
    return normalize_quiz_items(parsed.get("quiz"), max_items=batch_count + 5)


async def generate_targeted_book_revision(
    settings: Any,
    *,
    sheet: BookSheet,
    count: int = 10,
    theme: str = "all",
    quiz_mode: str = "mixte",
    regenerate_quiz: bool = True,
    add_flashcards: bool = True,
) -> tuple[list[dict[str, Any]] | None, list[dict[str, str]] | None]:
    """Génère `count` (10/20/30) flashcards et/ou questions de quiz toutes différentes et thématiques."""
    target_count = count if count in REVISION_COUNTS else 10
    clean_theme = theme if theme in REVISION_THEME_SPECS else "all"
    clean_mode = quiz_mode if quiz_mode in QUIZ_MODE_INSTRUCTIONS else "mixte"

    existing_card_fronts = [c.front for c in (sheet.flashcards or []) if c.front]
    existing_quiz_questions = [
        str(q.get("question") or "")
        for q in (sheet.quiz_json or [])
        if isinstance(q, dict) and q.get("question")
    ]

    if getattr(settings, "demo_mode", False):
        out_quiz: list[dict[str, Any]] | None = None
        out_cards: list[dict[str, str]] | None = None
        if add_flashcards:
            seen_norms: list[str] = []
            seen_sets: list[set[str]] = []
            for f in existing_card_fronts:
                _register_seen(f, seen_norms, seen_sets)
            out_cards = _build_demo_flashcards(
                title=sheet.title,
                author=sheet.author or "",
                theme=clean_theme,
                count=target_count,
                seen_norms=seen_norms,
                seen_token_sets=seen_sets,
            )
        if regenerate_quiz:
            q_norms: list[str] = []
            q_sets: list[set[str]] = []
            for q in existing_quiz_questions:
                _register_seen(q, q_norms, q_sets)
            out_quiz = _build_demo_quiz(
                title=sheet.title,
                author=sheet.author or "",
                theme=clean_theme,
                quiz_mode=clean_mode,
                count=target_count,
                seen_norms=q_norms,
                seen_token_sets=q_sets,
            )
        return out_quiz, out_cards

    context_text = build_rich_book_revision_context(sheet, theme=clean_theme)

    final_cards: list[dict[str, str]] | None = None
    if add_flashcards:
        seen_norms = []
        seen_sets = []
        avoid_list = list(existing_card_fronts)
        for f in avoid_list:
            _register_seen(f, seen_norms, seen_sets)
        collected_cards: list[dict[str, str]] = []

        # Lots de 10-15 + jusqu'à 1 passe de complément bornée
        batch_sizes = [10] if target_count == 10 else ([10, 10] if target_count == 20 else [15, 15])
        for b_size in batch_sizes:
            need = min(b_size, target_count - len(collected_cards))
            if need <= 0:
                break
            batch = await _generate_flashcards_batch_llm(
                settings,
                title=sheet.title,
                author=sheet.author or "",
                study_level=sheet.study_level,
                theme=clean_theme,
                batch_count=need,
                context_text=context_text,
                avoid_fronts=avoid_list,
            )
            for card in batch:
                if len(collected_cards) >= target_count:
                    break
                if is_near_duplicate(card["front"], seen_norms, seen_sets):
                    continue
                if clean_theme != "all":
                    card["category"] = REVISION_THEME_SPECS[clean_theme]["category"]
                _register_seen(card["front"], seen_norms, seen_sets)
                avoid_list.append(card["front"])
                collected_cards.append(card)

        missing = target_count - len(collected_cards)
        if 0 < missing <= 12:
            extra = await _generate_flashcards_batch_llm(
                settings,
                title=sheet.title,
                author=sheet.author or "",
                study_level=sheet.study_level,
                theme=clean_theme,
                batch_count=missing,
                context_text=context_text,
                avoid_fronts=avoid_list,
            )
            for card in extra:
                if len(collected_cards) >= target_count:
                    break
                if is_near_duplicate(card["front"], seen_norms, seen_sets):
                    continue
                if clean_theme != "all":
                    card["category"] = REVISION_THEME_SPECS[clean_theme]["category"]
                _register_seen(card["front"], seen_norms, seen_sets)
                collected_cards.append(card)
        final_cards = collected_cards

    final_quiz: list[dict[str, Any]] | None = None
    if regenerate_quiz:
        q_norms = []
        q_sets = []
        avoid_q = list(existing_quiz_questions)
        for q in avoid_q:
            _register_seen(q, q_norms, q_sets)
        collected_quiz: list[dict[str, Any]] = []

        batch_sizes = [10] if target_count == 10 else ([10, 10] if target_count == 20 else [15, 15])
        for b_size in batch_sizes:
            need = min(b_size, target_count - len(collected_quiz))
            if need <= 0:
                break
            batch = await _generate_quiz_batch_llm(
                settings,
                title=sheet.title,
                author=sheet.author or "",
                study_level=sheet.study_level,
                theme=clean_theme,
                quiz_mode=clean_mode,
                batch_count=need,
                context_text=context_text,
                avoid_questions=avoid_q,
            )
            for item in batch:
                if len(collected_quiz) >= target_count:
                    break
                if is_near_duplicate(item["question"], q_norms, q_sets):
                    continue
                if clean_theme != "all":
                    item["category"] = REVISION_THEME_SPECS[clean_theme]["category"]
                if clean_mode in ("controle_lecture", "comprehension"):
                    item["focus_mode"] = clean_mode
                _register_seen(item["question"], q_norms, q_sets)
                avoid_q.append(item["question"])
                collected_quiz.append(item)

        missing_q = target_count - len(collected_quiz)
        if 0 < missing_q <= 12:
            extra_q = await _generate_quiz_batch_llm(
                settings,
                title=sheet.title,
                author=sheet.author or "",
                study_level=sheet.study_level,
                theme=clean_theme,
                quiz_mode=clean_mode,
                batch_count=missing_q,
                context_text=context_text,
                avoid_questions=avoid_q,
            )
            for item in extra_q:
                if len(collected_quiz) >= target_count:
                    break
                if is_near_duplicate(item["question"], q_norms, q_sets):
                    continue
                if clean_theme != "all":
                    item["category"] = REVISION_THEME_SPECS[clean_theme]["category"]
                if clean_mode in ("controle_lecture", "comprehension"):
                    item["focus_mode"] = clean_mode
                _register_seen(item["question"], q_norms, q_sets)
                collected_quiz.append(item)
        final_quiz = collected_quiz

    return final_quiz, final_cards

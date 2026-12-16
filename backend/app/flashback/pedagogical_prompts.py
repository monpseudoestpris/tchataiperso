from __future__ import annotations

import hashlib
import random
import re
import unicodedata
from typing import Any

from app.flashback.ai.contracts import DifficultyTier
from app.flashback.coverage_text import sample_text_evenly
from app.scientific_diagrams_prompt import SCIENTIFIC_DIAGRAMS_COMPACT_PROMPT

WORKSHOP_SCIENTIFIC_DIAGRAMS_RULES = (
    "### SCHÉMAS VECTORIELS INTERACTIFS (COURS SCIENTIFIQUES — PRIORITAIRE)\n"
    "- NE TE CONTENTE PAS de décrire une courbe ou un schéma avec des mots lorsque le cours porte sur des "
    "fonctions, courbes, intervalles, tableaux de variations/signes, circuits électriques, géométrie 2D/3D, "
    "bilan des forces, optique, statistiques, molécules ou graphes !\n"
    "- Inclus **2 à 3 cartes/questions visuelles pertinentes par paquet de 5** en intégrant un bloc clôturé "
    "(avec `\\n` correctement échappés dans le JSON) dans `front`/`back` (flashcards) ou `stem`/`explanation` (quiz).\n"
    "- Pour `clair-plot` sur une lecture graphique par points remarquables, utilise TOUJOURS "
    "`\"functions\":[{\"label\":\"Cf\",\"points\":[[-4,-2],[-2,2],...]}]` (spline monotone exacte par les points).\n"
    "- N'utilise JAMAIS `clair-exercise` dans une flashcard ou un QCM, et garde les 4 `choices` d'un QCM concis.\n"
    + SCIENTIFIC_DIAGRAMS_COMPACT_PROMPT.replace(" ; Exercices interactifs : ```clair-exercise", "")
)

# =============================================================================
# BLOCS PÉDAGOGIQUES RÉUTILISABLES (portés et affinés depuis flash/prompts.py)
# =============================================================================

LATEX_RULES_JSON = (
    "MATHÉMATIQUES, CHIMIE & LATEX (CRITIQUE) :\n"
    "- Encadre toute formule mathématique ou chimique par `$...$` (inline) ou `$$...$$` sur une seule ligne (bloc), "
    "SANS espace collé aux `$` et SANS placer `$` à l'intérieur des crochets d'intervalle "
    "(écris `$[-2 ; 3]$` ou `$[-5 ; -2] \\cup [3 ; 5]$`, JAMAIS `[$ -2; 3 $]` ni `$ -2; 3 $`).\n"
    "- OBLIGATOIRE DANS CHAQUE CHOIX QCM : encadre aussi tout ensemble, intervalle ou formule dans `choices` "
    "(écris `$\\{-1{,}5 ; 0\\}$` ou `$x \\in [-3 ; 4[$`, JAMAIS `\\{-1{,}5; 0\\}` nu sans `$`).\n"
    "- Dans le JSON, échappe toujours les backslashes (`\\\\frac{a}{b}`, `\\\\overrightarrow{AB}`, `\\\\cdot`).\n"
    "- Ajoute un espace après chaque commande LaTeX suivie d'un texte ou d'une variable (`\\\\cdot m`, `\\\\int f(x)`).\n"
    "- INTERDIT : `\\\\cdotp`, les entités HTML (`&infin;`, `&le;`) et les balises `<think>...</think>`.\n"
    "- Utilise `\\\\text{...}` pour les unités physiques (ex. `$9,81\\,\\text{m}\\cdot\\text{s}^{-2}$`)."
)

TRIPLE_VALIDATION_CALCUL = (
    "TRIPLE VALIDATION DES CALCULS (OBLIGATOIRE — ZÉRO ERREUR) :\n"
    "Pour toute question ou carte contenant un calcul, un signe, un exposant ou une valeur numérique :\n"
    "1. Calcul direct étape par étape (aucun raccourci mental).\n"
    "2. Calcul inverse / vérification depuis le résultat pour retrouver les données initiales.\n"
    "3. Vigilance absolue sur les exposants négatifs ($a^{-n} = \\frac{1}{a^n}$), inverses de fractions et signes.\n"
    "4. Vérification des distracteurs : aucun distracteur ne doit être mathématiquement équivalent à la bonne réponse."
)

CONTENT_TYPOLOGY_CASES = (
    "ADAPTATION PAR TYPOLOGIE DE CONTENU :\n"
    "- CAS A (Vocabulaire / Langues) : paires directes mot ↔ traduction ou définition en immersion, sans phrase introductive inutile.\n"
    "- CAS B (Histoire / Géo / Chronologie) : ancrage précis sur dates, lieux, acteurs, causes et conséquences.\n"
    "- CAS C (Concepts / Sciences / Maths) : définitions exactes, conditions d'application, propriétés, calculs et contre-exemples.\n"
    "- CAS D (Verbes irréguliers) : Recto « Donner les 3 formes de : [Verbe] » → Verso « To [Infinitive] / [Preterit] / [Past Participle] »."
)

UNIVERSAL_AUTONOMY_AND_UTILITY_RULE = (
    "CONTRAT UNIVERSEL D'AUTONOMIE & D'UTILITÉ PÉDAGOGIQUE (NON NÉGOCIABLE) :\n"
    "1. AUTONOMIE 100 % : chaque question, texte, démonstration et réponse doit être entièrement compréhensible "
    "et faisable EN ELLE-MÊME sans avoir le cours, un polycopié ni un schéma non fourni sous les yeux. "
    "Explicite TOUTES les hypothèses, points, notations, valeurs et contextes nécessaires.\n"
    "2. INTERDIT ABSOLU : toute référence externe (« d'après le cours », « Partie B », « ce concept », "
    "« cette transformation », « COURS Kartable », codes d'ancre [S01-P01]) ou question vague/générique.\n"
    "3. AUTO-VALIDATION PÉDAGOGIQUE OBLIGATOIRE : avant de valider ta sortie JSON, vérifie pour CHAQUE item :\n"
    "   (a) Un élève qui n'a PAS le cours sous les yeux comprend-il exactement ce qui est demandé ?\n"
    "   (b) La réponse est-elle scientifiquement/factuellement exacte et vérifiée ?\n"
    "   (c) Cet item a-t-il une VRAIE utilité pédagogique (teste une notion essentielle, un raisonnement ou une "
    "erreur classique — jamais du remplissage, jamais trivial ni flou) ? Si un item échoue un seul critère, "
    "remplace-le immédiatement avant d'écrire le JSON."
)

ANTI_MULTI_ANSWER_RULE = (
    "ANTI-MULTI-RÉPONSE (ZÉRO TOLÉRANCE) :\n"
    "- Il ne doit exister QU'UNE SEULE réponse objectivement juste parmi les 4 choix.\n"
    "- Vérifie chaque distracteur : un élève qui le choisit doit avoir objectivement tort.\n"
    "- Interdiction des équivalences mathématiques ($9$ vs $3^2$ vs $\\sqrt{81}$), des synonymes valides, "
    "des causes secondaires vraies ou des approximations numériques concurrentes ($3,14$ vs $3,14159$).\n"
    "- Évite les formulations négatives piégeuses sauf niveau Concours/Expert.\n"
    "- Place la bonne réponse à l'index 0 de 'choices' (le serveur mélangera automatiquement l'ordre des choix)."
)

TRIPLE_VERIFICATION_GENERATION_RULE = (
    "PROTOCOLE DE TRIPLE RELECTURE & VÉRIFICATION MULTI-MÉTHODES (OBLIGATOIRE) :\n"
    "Avant d'écrire le JSON final, tu DOIS relire 3 FOIS chaque solution et vérifier CHAQUE réponse "
    "par AU MOINS 2 MÉTHODES DIFFÉRENTES :\n"
    "1. Passe 1 (Méthode directe) : résous rigoureusement chaque question (calcul algébrique, lecture "
    "graphique intervalle par intervalle sur la courbe fournie, application de théorème ou règle).\n"
    "2. Passe 2 (Vérification par une 2e méthode indépendante) : contrôle chaque résultat autrement "
    "(substitution d'une valeur test intérieure + vérification aux bornes pour toute équation/inéquation, "
    "calcul inverse, vérification numérique directe sur les coordonnées exactes des points de la courbe, "
    "analyse dimensionnelle/signe/ordre de grandeur).\n"
    "3. Passe 3 (Relecture critique des bornes et notations) : vérifie scrupuleusement les crochets "
    "ouverts `]a ; b[` vs fermés `[a ; b]` selon `<` vs `≤` et le domaine $D_f$, la cohérence exacte entre "
    "l'énoncé, le schéma, `expected_answer`, `accepted_answers` et `solution_markdown`.\n"
    "- FOURNIS SYSTÉMATIQUEMENT pour chaque question la clé de correction complète destinée à la "
    "correction : `expected_answer` (réponse canonique), `accepted_answers` (liste des écritures "
    "équivalentes valides : intervalles avec `;` ou `,`, `U` ou `\\cup`, inégalités, fractions/décimaux), "
    "`solution_markdown` (corrigé complet) et `verification_notes` (résumé des 2 méthodes de contrôle)."
)

TRIPLE_VERIFICATION_QCM_SILENT_RULE = (
    "PROTOCOLE DE TRIPLE VÉRIFICATION INTERNE POUR QCM (SILENCIEUX — ZÉRO FUITE) :\n"
    "- Effectue tes 3 relectures (calcul direct, vérification par une 2e méthode indépendante, contrôle des "
    "crochets/signes et des 3 distracteurs) UNIQUEMENT dans le champ interne `raisonnement`.\n"
    "- INTERDICTION ABSOLUE de faire apparaître ta réflexion, ton monologue, « Passe 1/2/3 », « Vérifions », "
    "« Rectification », « Méthode 2 » ou des notes de vérification dans `stem`, `choices`, `correct_answer` ou `explanation`.\n"
    "- Chaque entrée de `choices` doit être une réponse propre et concise (jamais d'explication ni de parenthèse de vérification).\n"
    "- `explanation` doit être une explication pédagogique directe et finale de 2 à 3 phrases maximum."
)

TRIPLE_VERIFICATION_GRADING_RULE = (
    "PROTOCOLE DE CORRECTION TRIPLE RELECTURE & ÉQUIVALENCE MATHÉMATIQUE (OBLIGATOIRE) :\n"
    "Tu reçois l'énoncé COMPLET (dont courbes/données), la question, le corrigé complet produit par "
    "l'agent générateur (`expected_answer`, `accepted_answers`, `solution_markdown`, `verification_notes`) "
    "et la réponse de l'élève.\n"
    "1. Relis 3 FOIS la solution et vérifie par 2 méthodes différentes (ex. lecture directe sur l'énoncé/"
    "courbe + test d'un point intérieur et des bornes) avant de trancher.\n"
    "2. ACCEPTE TOUTE FORME ÉQUIVALENTE : espaces, `;` vs `,`, `U` vs `\\cup` vs `ou`, `<=` vs `\\le` vs `≤`, "
    "`]a;b[` vs `(a;b)`, fractions équivalentes (`1/2` = `0,5`), ordre des solutions/intervalles, "
    "formulation en français équivalente.\n"
    "3. ARBITRAGE HONNÊTE : si la réponse de l'élève diffère de `expected_answer`, re-vérifie contre "
    "l'énoncé et les points de la courbe par 2 méthodes indépendantes ; si l'élève a mathématiquement "
    "raison et que le corrigé pré-calculé avait une coquille, CRÉDITE L'ÉLÈVE JUSTE (`is_correct: true`, "
    "`ratio: 1.0`) et explique-le clairement.\n"
    "4. Ne déclare JAMAIS une réponse juste comme fausse pour un détail de syntaxe."
)


def difficulty_tier_from_level_10(level_10: int) -> DifficultyTier:
    """Convertit un cran fin 1..10 vers le DifficultyTier canonique (EASY/MEDIUM/HARD)."""
    clamped = max(1, min(10, int(level_10)))
    if clamped <= 3:
        return DifficultyTier.EASY
    if clamped >= 8:
        return DifficultyTier.HARD
    return DifficultyTier.MEDIUM


def build_difficulty_10_directive(level_10: int) -> str:
    """Produit une consigne pédagogique calibrée au cran exact N/10 (1 = découverte, 10 = concours)."""
    lvl = max(1, min(10, int(level_10)))
    if lvl <= 2:
        desc = (
            "Découverte très guidée : vocabulaire limpide, rappels directs, étapes ultra-décomposées, "
            "exemples concrets et zéro piège caché."
        )
    elif lvl <= 4:
        desc = (
            "Bases & application directe : notions fondamentales du cours, exercices guidés à 1–2 étapes, "
            "erreurs classiques évidentes."
        )
    elif lvl <= 6:
        desc = (
            "Maîtrise du cours : compréhension active, mise en lien des propriétés, calculs/raisonnements "
            "standard sans trivialité."
        )
    elif lvl <= 8:
        desc = (
            "Approfondissement exigeant (Bac / Licence) : raisonnement multi-étapes, subtilités de méthode, "
            "cas limites, justifications rigoureuses et pièges classiques réalistes."
        )
    else:
        desc = (
            "Expert / Prépa / Concours / Agrégation : formalisme complet, démonstrations exigeantes, "
            "contre-exemples subtils, transfert inédit et questions à haute valeur discriminante."
        )
    return f"CALIBRAGE DE DIFFICULTÉ ({lvl}/10) : {desc}"


def build_difficulty_directive(
    difficulty: DifficultyTier,
    difficulty_level: int | None = None,
) -> str:
    """Traduit le palier de difficulté (et le cran fin 1..10 s'il est fourni) en consigne cognitive."""
    if difficulty_level is not None:
        return build_difficulty_10_directive(difficulty_level)
    if difficulty == DifficultyTier.EASY:
        return (
            "NIVEAU DÉCOUVERTE (FACILE) : rappel direct de définitions, faits clés et formules de base. "
            "Formulations limpides, distracteurs clairement faux, zéro piège caché."
        )
    if difficulty == DifficultyTier.HARD:
        return (
            "NIVEAU CONCOURS / EXPERT : analyse, synthèse, application multi-étapes, cas limites et contre-exemples. "
            "Distracteurs très plausibles contenant une erreur subtile (signe inversé, hypothèse oubliée, confusion de théorème). "
            "Si une question se répond par simple survol, reformule-la pour exiger un vrai raisonnement."
        )
    return (
        "NIVEAU MAÎTRISE (MOYEN / INTERMÉDIAIRE) : compréhension active et application directe. "
        "Distracteurs plausibles inspirés d'erreurs classiques d'élèves, formulations précises mais non triviales."
    )


def _build_focus_directive(focus_prompt: str | None) -> str:
    cleaned = " ".join((focus_prompt or "").strip().split())
    if not cleaned:
        return ""
    return (
        "\n### CIBLAGE PRIORITAIRE DEMANDÉ PAR L'ÉTUDIANT\n"
        f"Concentre EXCLUSIVEMENT ta génération sur la partie / consigne suivante du cours :\n"
        f"« {cleaned[:600]} »\n"
        "Ne génère aucune carte ni question hors de ce périmètre ciblé.\n\n"
    )


def build_flashcards_generation_prompt(
    *,
    subject_name: str,
    theme_title: str,
    difficulty: DifficultyTier,
    batch_size: int,
    native_language: str,
    target_language: str | None,
    is_language_course: bool,
    excluded_fronts: list[str],
    clean_context: str,
    self_contained_rules: str,
    focus_prompt: str | None = None,
    coverage_directive: str = "",
    include_scientific_diagrams: bool = False,
    difficulty_level: int | None = None,
) -> str:
    """Construit le prompt complet pour la génération de flashcards autonomes
    (porté fidèlement de `FLASHCARD_GENERATION_PROMPT` et `TEXT_TO_FLASHCARDS_LANGUAGE_PROMPT` de `flash`)."""
    excl_block = (
        "\n".join(f"- {q[:110]}" for q in excluded_fronts[:80]) if excluded_fronts else "(aucune)"
    )
    diff_directive = build_difficulty_directive(difficulty, difficulty_level=difficulty_level)
    focus_block = _build_focus_directive(focus_prompt)
    coverage_block = coverage_directive if not focus_block else ""

    if is_language_course and target_language:
        return (
            f"Tu es un Professeur de Langue Expert orienté Immersion Totale ({target_language}).\n"
            f"Thème : {theme_title} · Langue cible : {target_language} · Langue d'explication : {native_language}.\n"
            f"Génère EXACTEMENT {batch_size} flashcards au total (ne jamais dépasser {batch_size}).\n"
            f"{diff_directive}\n"
            f"{focus_block}"
            f"{coverage_block}"
            "### CARTES INVERSÉES (MODE INTENSIF)\n"
            f"Privilégie des paires A/B autour des concepts clés du cours (dans la limite stricte de {batch_size} cartes) :\n"
            f"- Carte A (Reconnaissance) : mot/concept en {target_language} → définition/synonyme en {target_language}.\n"
            f"- Carte B (Production/Inversé) : définition/synonyme en {target_language} → mot/concept en {target_language}.\n"
            "- CAS SPÉCIAL VERBES IRRÉGULIERS : Question « Donner les 3 formes de : [Verbe] » → "
            "Réponse « To [Infinitive] / [Preterit] / [Past Participle] ».\n\n"
            f"{self_contained_rules}\n\n"
            "### RÈGLES DE CRÉATION\n"
            f"- 100 % Immersion : question et réponse exclusivement en {target_language} (traduction {native_language} "
            "entre parenthèses uniquement si terme très technique/rare).\n"
            "- Atomicité : une seule notion par carte, pas de liste à puces, ne jamais commencer par « La réponse est... ».\n\n"
            f"⛔ NE GÉNÈRE PAS ces questions déjà existantes :\n{excl_block}\n\n"
            'Réponds UNIQUEMENT en JSON strict : {"reasoning": "...", "items": [{"front": "...", "back": "...", "anchor_code": "CODE"}]}\n\n'
            f"Contenu du cours :\n{clean_context}"
        )

    return (
        "Tu es un Expert en Ingénierie Pédagogique et Sciences Cognitives, spécialisé dans la conception de flashcards "
        "optimisées pour la mémorisation à long terme (Anki, Répétition Espacée). Ton rôle est de transformer une "
        "matière éducative brute en cartes mémoire ciblées, atomiques et efficaces.\n"
        f"Matière : {subject_name or 'Générale'} · Thème : {theme_title} · Langue des cartes : {native_language}.\n"
        f"CONTRAINTE DE VOLUME STRICTE : génère EXACTEMENT {batch_size} flashcards au total (ne jamais dépasser {batch_size}).\n"
        f"{diff_directive}\n"
        f"{focus_block}"
        f"{coverage_block}"
        "### CARTES INVERSÉES & VARIÉTÉ DES ANGLES\n"
        "- Lorsque c'est pertinent pour la mémorisation, inclus des paires (Question → Réponse et Réponse/Propriété → Concept), "
        f"tout en respectant strictement le total de {batch_size} cartes.\n"
        "- CAS SPÉCIAL VERBES IRRÉGULIERS : Question « Donner les 3 formes de : [Verbe] » → « To [Inf] / [Pret] / [PP] ».\n\n"
        f"{CONTENT_TYPOLOGY_CASES}\n\n"
        f"{UNIVERSAL_AUTONOMY_AND_UTILITY_RULE}\n\n"
        f"{self_contained_rules}\n\n"
        "### CITATIONS & DONNÉES COMPLÈTES (CRITIQUE)\n"
        "- Reproduis intégralement toute formule, hypothèse, point géométrique ou donnée chiffrée nécessaire dans le recto.\n"
        "- N'abrège jamais avec « ... » et ne fais jamais référence à une section (« Partie B », « Les propriétés », « Propriété fondamentale »).\n\n"
        "### INSTRUCTION DE RAISONNEMENT INTERNE (champ 'reasoning')\n"
        "1. Analyse de la typologie du cours (Cas A/B/C/D).\n"
        f"2. Extraction de {batch_size} notions atomiques distinctes et précises.\n"
        "3. Formulation autonome et ajustement au niveau de difficulté.\n"
        f"4. {TRIPLE_VALIDATION_CALCUL}\n\n"
        f"{TRIPLE_VERIFICATION_GENERATION_RULE}\n\n"
        f"{LATEX_RULES_JSON}\n\n"
        + (f"{WORKSHOP_SCIENTIFIC_DIAGRAMS_RULES}\n\n" if include_scientific_diagrams else "")
        + "### GARDE-FOUS\n"
        "- Atomicité : une seule information précise par carte. Pas de longue liste à puces dans la réponse.\n"
        "- Pas de méta-langage : la réponse ne commence jamais par « La réponse est... » ou « C'est... ».\n\n"
        f"⛔ NE GÉNÈRE PAS ces questions déjà existantes :\n{excl_block}\n\n"
        'Réponds UNIQUEMENT en JSON strict : {"reasoning": "...", "items": [{"front": "...", "back": "...", "anchor_code": "CODE"}]}\n\n'
        f"Contenu du cours :\n{clean_context}"
    )


def build_quiz_generation_prompt(
    *,
    subject_name: str,
    theme_title: str,
    difficulty: DifficultyTier,
    batch_size: int,
    native_language: str,
    target_language: str | None,
    is_language_course: bool,
    clean_context: str,
    self_contained_rules: str,
    excluded_stems: list[str] | None = None,
    focus_prompt: str | None = None,
    coverage_directive: str = "",
    include_scientific_diagrams: bool = False,
    difficulty_level: int | None = None,
) -> str:
    """Construit le prompt QCM expert porté fidèlement de `QUIZ_GENERATION_PROMPT`
    et `TEXT_TO_QUIZZ_LANGUAGE_PROMPT` de `flash` (adapté au format 4 choix de flash2)."""
    diff_directive = build_difficulty_directive(difficulty, difficulty_level=difficulty_level)
    focus_block = _build_focus_directive(focus_prompt)
    coverage_block = coverage_directive if not focus_block else ""
    excl_list = [s.strip()[:120] for s in (excluded_stems or []) if s and s.strip()][:60]
    excl_block = (
        "\n⛔ NE REPOSE PAS ces questions déjà présentes dans ce quiz (choisis d'autres notions/angles) :\n"
        + "\n".join(f"- {s}" for s in excl_list)
        + "\n\n"
        if excl_list
        else ""
    )

    if is_language_course and target_language:
        return (
            f"Tu es un Examinateur de Langue Expert ({target_language}). L'élève parle {native_language}.\n"
            f"Thème : {theme_title} · Génère EXACTEMENT {batch_size} questions QCM.\n"
            f"{diff_directive}\n"
            f"{focus_block}"
            f"{coverage_block}"
            f"{self_contained_rules}\n\n"
            f"{ANTI_MULTI_ANSWER_RULE}\n\n"
            "### RÈGLES DE CRÉATION LANGUE\n"
            f"- Questions ('stem') et 4 choix ('choices') rédigés exclusivement en {target_language}.\n"
            f"- Les 4 choix sont de longueur comparable et de même nature grammaticale (bonne réponse en index 0).\n"
            f"- Explication ('explanation') rédigée en {native_language}, brève, claire et autonome.\n\n"
            f"{excl_block}"
            'Réponds UNIQUEMENT en JSON strict : {"raisonnement": "...", "items": [{"id": "q1", "question_type": "mcq", '
            '"stem": "...", "choices": ["Bonne réponse", "Distracteur 1", "Distracteur 2", "Distracteur 3"], '
            '"correct_answer": "Bonne réponse", "explanation": "...", "anchor_code": "CODE"}]}\n\n'
            f"Cours source (pour ta génération uniquement) :\n{clean_context}"
        )

    return (
        "Tu es un Expert en Ingénierie Pédagogique et Didactique, spécialisé dans la conception de QCM "
        "de haute qualité, techniquement irréprochables.\n"
        f"Matière : {subject_name or 'Générale'} · Thème : {theme_title} · Langue : {native_language}.\n"
        f"Génère EXACTEMENT {batch_size} questions QCM couvrant des concepts clés distincts du cours.\n"
        f"{diff_directive}\n"
        f"{focus_block}"
        f"{coverage_block}"
        f"{CONTENT_TYPOLOGY_CASES}\n\n"
        f"{UNIVERSAL_AUTONOMY_AND_UTILITY_RULE}\n\n"
        f"{self_contained_rules}\n\n"
        "### RÈGLES DE CONCEPTION DES QUESTIONS (CRITIQUE)\n"
        "- Les questions portent EXCLUSIVEMENT sur le fond (concepts clés, propriétés, calculs, définitions), "
        "JAMAIS sur la forme du cours (titre, plan, partie B, auteur).\n"
        "- Évite les formulations négatives piégeuses (sauf niveau Concours/Expert).\n"
        "- Les 4 choix doivent être plausibles (tirés des erreurs classiques sur le cours), de longueur similaire "
        "et de même nature grammaticale. Place la bonne réponse à l'index 0.\n\n"
        f"{ANTI_MULTI_ANSWER_RULE}\n\n"
        f"{TRIPLE_VERIFICATION_QCM_SILENT_RULE}\n\n"
        "### INSTRUCTION DE RAISONNEMENT INTERNE (champ 'raisonnement' uniquement — jamais visible par l'élève)\n"
        f"1. Identifie {batch_size} concepts fondamentaux distincts.\n"
        "2. Ajuste la formulation et la subtilité des 3 distracteurs au niveau de difficulté.\n"
        "3. Vérifie pour CHAQUE distracteur : « Si un élève le choisit, a-t-il objectivement tort ? ».\n"
        f"4. {TRIPLE_VALIDATION_CALCUL}\n\n"
        f"{LATEX_RULES_JSON}\n\n"
        + (f"{WORKSHOP_SCIENTIFIC_DIAGRAMS_RULES}\n\n" if include_scientific_diagrams else "")
        + "- L'explication ('explanation') démontre directement pourquoi la bonne réponse est exacte ET précise "
        "en une phrase le piège principal des mauvais choix, sans renvoyer au cours.\n\n"
        f"{excl_block}"
        'Réponds UNIQUEMENT en JSON strict : {"raisonnement": "...", "items": [{"id": "q1", "question_type": "mcq", '
        '"stem": "...", "choices": ["Bonne réponse", "Distracteur 1", "Distracteur 2", "Distracteur 3"], '
        '"correct_answer": "Bonne réponse", "explanation": "...", "anchor_code": "CODE"}]}\n\n'
        f"Cours source (pour ta génération uniquement) :\n{clean_context}"
    )


def build_check_item_prompt(
    *,
    item_kind: str,
    question: str,
    expected_answer: str,
    choices: list[str] | None,
    explanation: str,
    student_note: str,
    course_context: str,
) -> str:
    """Prompt vérificateur IA (inspiré de QUIZ_SCIENCE_VERIFICATION_PROMPT & checkQuestionWithAI)."""
    kind_label = "question de QCM" if item_kind == "quiz" else "flashcard"
    choices_block = (
        f"Choix actuels : {choices}\n" if choices else ""
    )
    return (
        f"Tu es un vérificateur pédagogique et scientifique ultra-rigoureux. L'élève signale un doute sur cette {kind_label}.\n"
        f"{TRIPLE_VALIDATION_CALCUL}\n"
        f"{LATEX_RULES_JSON}\n\n"
        f"Question actuelle : {question}\n"
        f"{choices_block}"
        f"Réponse attendue actuelle : {expected_answer}\n"
        f"Explication actuelle : {explanation or '(aucune)'}\n"
        f"Remarque de l'élève : {student_note or 'Vérifier exactitude, clarté et autonomie complète.'}\n\n"
        "Mission :\n"
        "1. Refais tous les calculs ou raisonnements depuis zéro.\n"
        "2. Vérifie que la question ET la réponse sont 100 % autonomes (sans aucune référence externe) et utiles pédagogiquement.\n"
        "3. S'il s'agit d'un QCM, vérifie qu'il y a EXACTEMENT 1 bonne réponse parmi 4 choix distincts.\n"
        "4. Si tout est exact, autonome et utile pédagogiquement, renvoie status='valid'. Sinon, renvoie status='corrected' avec la version corrigée.\n"
        'Réponds UNIQUEMENT en JSON strict : {"status": "valid"|"corrected", "diagnostic": "...", '
        '"question": "...", "expected_answer": "...", "choices": ["...", "...", "...", "..."], "explanation": "..."}\n\n'
        f"Extrait du cours de référence (interne uniquement) :\n{sample_text_evenly(course_context, 18000)}"
    )


def build_saboteur_challenge_prompt(
    *,
    subject_name: str,
    theme_title: str,
    native_language: str,
    clean_context: str,
) -> str:
    """Construit le prompt de l'atelier 'Trouver l'Erreur' (texte cohérent de 5 à 10 lignes
    contenant exactement UNE erreur subtile mais décisive, 100 % autonome)."""
    return (
        "Tu es un Professeur Expert qui conçoit un défi 'Trouver l'Erreur' (Saboteur Pédagogique).\n"
        f"Matière : {subject_name or 'Générale'} · Thème : {theme_title} · Langue : {native_language}.\n\n"
        f"{UNIVERSAL_AUTONOMY_AND_UTILITY_RULE}\n\n"
        "CONSIGNES STRICTES POUR LE DÉFI SABOTEUR :\n"
        "1. LONGUEUR EXACTE : rédige un texte suivi, fluide et crédible de **5 à 10 lignes** "
        "(mini-démonstration, explication structurée ou résolution d'exercice avec toutes les données explicites).\n"
        "2. ERREUR UNIQUE ET PÉDAGOGIQUE : glisse à l'intérieur **EXACTEMENT UNE erreur subtile mais objectivement fausse** "
        "(erreur de signe, inversion d'une condition nécessaire/suffisante, confusion de formule, sens de vecteur inversé, "
        "date/cause erronée, hypothèse essentielle omise). Tout le reste du texte doit être 100 % juste.\n"
        "3. NE RÉVÈLE PAS L'ERREUR dans `sabotaged_markdown` : le texte doit paraître naturel pour que l'élève réfléchisse.\n"
        "4. `hidden_flaw` : identifie précisément l'erreur cachée en 1 à 2 phrases claires.\n"
        "5. `reference_truth` : donne la version corrigée complète et autonome avec la justification exacte.\n"
        "6. `pedagogical_validation` : vérifie brièvement que le texte fait bien 5 à 10 lignes, est 100 % autonome "
        "sans ouvrir le cours, et teste une erreur classique réellement formatrice.\n\n"
        f"{TRIPLE_VALIDATION_CALCUL}\n\n"
        f"{LATEX_RULES_JSON}\n\n"
        'Réponds UNIQUEMENT en JSON strict : {"pedagogical_validation": "...", "sabotaged_markdown": "...", '
        '"hidden_flaw": "...", "reference_truth": "...", "anchor_code": ""}\n\n'
        f"Contenu source du cours (interne uniquement) :\n{sample_text_evenly(clean_context, 60000)}"
    )


def build_saboteur_verify_prompt(
    *,
    sabotaged_markdown: str,
    hidden_flaw: str,
    reference_truth: str,
    student_diagnosis: str,
    native_language: str,
) -> str:
    """Évalue si l'élève a bien repéré l'erreur cachée et explique clairement la correction."""
    return (
        f"Tu es un Correcteur Pédagogique bienveillant et rigoureux (langue : {native_language}).\n"
        f"Texte saboté soumis à l'élève :\n{sabotaged_markdown}\n\n"
        f"Erreur cachée réelle : {hidden_flaw}\n"
        f"Vérité de référence : {reference_truth}\n\n"
        f"Diagnostic de l'élève :\n{student_diagnosis}\n\n"
        "Mission : évalue si l'élève a identifié l'erreur (même avec ses propres mots) et donne un feedback court (2-3 phrases).\n"
        'Réponds UNIQUEMENT en JSON strict : {"spotted": true|false, "score_pct": 0..100, "feedback": "..."}'
    )


def build_rapid_drill_prompt(
    *,
    subject_name: str,
    theme_title: str,
    native_language: str,
    clean_context: str,
) -> str:
    """Construit le prompt du mode Drill Rapide : 5 questions éclairs 100 % autonomes et utiles."""
    return (
        "Tu es un Coach de Rappel Actif qui conçoit une rafale de **5 questions éclairs** (Drill Rapide).\n"
        f"Matière : {subject_name or 'Générale'} · Thème : {theme_title} · Langue : {native_language}.\n\n"
        f"{UNIVERSAL_AUTONOMY_AND_UTILITY_RULE}\n\n"
        "CONSIGNES STRICTES POUR LES 5 QUESTIONS ÉCLAIRS :\n"
        "- Chaque question ('prompt') est courte (1 à 2 phrases), percutante, précise et 100 % autonome "
        "(contient les points, notations ou valeurs nécessaires ; jamais « ce concept », « cette transformation », "
        "« COURS Kartable » ni titre de section).\n"
        "- Chaque réponse attendue ('expected_summary') donne la réponse exacte, complète et concise (1 à 3 phrases).\n"
        "- Varie les 5 notions testées (définition clé, formule/relation, condition d'application, mini-calcul mental autonome, contre-exemple).\n"
        "- Remplis `pedagogical_validation` en confirmant que les 5 paires sont autonomes et utiles.\n\n"
        f"{TRIPLE_VALIDATION_CALCUL}\n\n"
        f"{LATEX_RULES_JSON}\n\n"
        'Réponds UNIQUEMENT en JSON strict : {"pedagogical_validation": "...", '
        '"items": [{"prompt": "...", "expected_summary": "...", "anchor_code": ""}]}\n\n'
        f"Contenu source du cours (interne uniquement) :\n{sample_text_evenly(clean_context, 60000)}"
    )


# =============================================================================
# DÉDUPLICATION ANTI-MULTI-RÉPONSE & MÉLANGE FISHER-YATES DES OPTIONS QCM
# =============================================================================


_MATH_OPTION_HINT_RE = re.compile(
    r"[\$\\\[\]{}<>=≤≥≠∈∉∪∩∞^_/|±×÷]|(?<![A-Za-zÀ-ÿ])-?\d+(?:[.,]\d+)?",
    re.UNICODE,
)


def _looks_like_math_option(text: str) -> bool:
    s = (text or "").strip()
    if not s:
        return False
    if len(s) <= 3:
        return True
    return bool(_MATH_OPTION_HINT_RE.search(s))


def _normalize_option_for_dedup(text: str) -> str:
    t = text.strip()
    if _looks_like_math_option(t):
        # Préserve strictement les crochets d'intervalles, signes, opérateurs et accolades mathématiques
        t = re.sub(r"\$+", "", t)
        t = t.replace("−", "-").replace("–", "-").replace("—", "-")
        t = re.sub(r"\\leq\b|\\le\b|≤", "<=", t)
        t = re.sub(r"\\geq\b|\\ge\b|≥", ">=", t)
        t = re.sub(r"\\neq\b|\\ne\b|≠", "!=", t)
        t = re.sub(r"\\infty\b|∞", "inf", t)
        t = t.replace("{,}", ",")
        t = re.sub(r"\s+", "", t).lower()
        return t

    t = t.lower()
    t = unicodedata.normalize("NFD", t)
    t = "".join(ch for ch in t if unicodedata.category(ch) != "Mn")
    t = re.sub(r"\$+", "", t)
    t = re.sub(r"[.,;:!?'\"()]+", " ", t)
    t = re.sub(r"\s+", " ", t).strip()
    return t


def validate_and_shuffle_quiz_options(
    *,
    stem: str,
    choices: list[str],
    correct_answer: str,
    seed_hint: str = "",
    allow_generic_fallback: bool = True,
) -> tuple[list[str], str]:
    """Supprime les distracteurs doublons / quasi-identiques à la bonne réponse (math-safe :
    préserve crochets, signes et opérateurs) puis mélange les choix par Fisher-Yates déterministe."""
    clean_correct = correct_answer.strip()
    raw_unique: list[str] = []
    seen_norm: set[str] = set()

    correct_is_math = _looks_like_math_option(clean_correct)
    correct_norm = _normalize_option_for_dedup(clean_correct)
    if clean_correct:
        raw_unique.append(clean_correct)
        seen_norm.add(correct_norm)

    for opt in choices:
        trimmed = opt.strip()
        if not trimmed:
            continue
        opt_norm = _normalize_option_for_dedup(trimmed)
        if not opt_norm or opt_norm in seen_norm:
            continue
        # Écarte les quasi-doublons textuels (>78% de recouvrement), JAMAIS sur des options mathématiques
        if (
            not correct_is_math
            and not _looks_like_math_option(trimmed)
            and len(opt_norm) >= 8
            and len(correct_norm) >= 8
            and (
                (opt_norm in correct_norm and len(opt_norm) / len(correct_norm) > 0.78)
                or (correct_norm in opt_norm and len(correct_norm) / len(opt_norm) > 0.78)
            )
        ):
            continue
        seen_norm.add(opt_norm)
        raw_unique.append(trimmed)
        if len(raw_unique) >= 4:
            break

    # Complète à 4 choix uniquement si explicitement autorisé et hors question purement mathématique déjà >= 3 choix
    if allow_generic_fallback and (len(raw_unique) < 2 or (not correct_is_math and len(raw_unique) < 4)):
        fallback_pool = (
            "Aucune des propositions précédentes n'est systématiquement exacte.",
            "La proposition inverse appliquée sans ses conditions de validité.",
            "Une généralisation abusive ne tenant pas compte des hypothèses requises.",
            "Une formulation partielle omettant un élément déterminant de la règle.",
        )
        for fb in fallback_pool:
            if len(raw_unique) >= 4:
                break
            fb_norm = _normalize_option_for_dedup(fb)
            if fb_norm not in seen_norm:
                seen_norm.add(fb_norm)
                raw_unique.append(fb)

    # Mélange Fisher-Yates avec graine dérivée de l'énoncé (reproductible et équilibré entre A/B/C/D)
    digest = hashlib.sha256(f"{seed_hint}:{stem}".encode("utf-8")).digest()
    rng = random.Random(int.from_bytes(digest[:8], "big"))
    shuffled = list(raw_unique)
    rng.shuffle(shuffled)
    return shuffled, clean_correct

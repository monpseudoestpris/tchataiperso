"""Catalogue des 100 exercices types d'atelier d'écriture (4 niveaux × 25) & postures du Professeur."""

from __future__ import annotations

import random
from typing import Any

PROFESSOR_TONES: dict[str, dict[str, str]] = {
    "benevolent": {
        "label": "Bienveillant & exigeant",
        "instructions": "Tu es chaleureux, encourageant et exigeant : tu valorises ce qui fonctionne puis tu proposes 2-3 pistes très précises pour progresser.",
    },
    "strict": {
        "label": "Éditeur sans concession",
        "instructions": "Tu parles comme un directeur littéraire exigeant : direct, chirurgical, sans flatterie inutile, focalisé sur l'efficacité narrative et le style.",
    },
    "creative": {
        "label": "Coach créatif débloquant",
        "instructions": "Tu es stimulant, curieux et inventif : tu pousses l'auteur hors de sa zone de confort avec des pistes audacieuses et des variantes inattendues.",
    },
}

WORKSHOP_LEVEL_META: dict[int, dict[str, str]] = {
    1: {
        "label": "Niveau 1 · Fondamentaux & déblocage",
        "objective": "Trouver sa voix, oser écrire sans s'autocensurer, travailler l'observation sensorielle et le rythme simple.",
    },
    2: {
        "label": "Niveau 2 · Construction, personnages & dialogues",
        "objective": "Donner de l'épaisseur aux personnages, maîtriser le Show don't tell et rendre les dialogues vivants.",
    },
    3: {
        "label": "Niveau 3 · Contraintes stylistiques, rythme & structure",
        "objective": "Dompter la syntaxe, jouer avec la musique des phrases et maîtriser les structures narratives complexes.",
    },
    4: {
        "label": "Niveau 4 · Maîtrise, critique & réécriture",
        "objective": "S'auto-éditer, critiquer avec rigueur, casser ses habitudes et produire un texte abouti.",
    },
}

# (num, level, title, prompt_md)
_RAW_100_EXERCISES: tuple[tuple[int, int, str, str], ...] = (
    # --- Niveau 1 : Fondamentaux et déblocage (1 à 25) ---
    (1, 1, "L'écriture automatique", "Écrivez pendant 10 minutes sans jamais lever le stylo ni corriger vos fautes, même pour écrire « je ne sais pas quoi écrire »."),
    (2, 1, "Les 5 sens d'un lieu", "Décrivez une pièce banale (cuisine, salle d'attente) en interdisant d'utiliser le sens de la vue."),
    (3, 1, "Le cadavre exquis", "Écrivez un début de phrase inattendu, puis enchaînez en cassant volontairement la logique attendue comme dans un cadavre exquis."),
    (4, 1, "L'inventaire à la Prévert", "Faites la liste de tout ce qui se trouve dans votre poche ou votre sac, puis inventez une histoire absurde reliant trois de ces objets."),
    (5, 1, "La phrase unique", "Racontez une rupture amoureuse ou un braquage en une seule phrase grammaticalement correcte de moins de 20 mots."),
    (6, 1, "Le portrait chinois", "Décrivez un personnage uniquement en répondant à : « S'il était une saison / un bruit / un plat / une arme… »"),
    (7, 1, "L'objet qui parle", "Racontez une scène du quotidien du point de vue d'une brosse à dents, d'un paillasson ou d'une pièce de monnaie."),
    (8, 1, "Chasse au verbe « être »", "Écrivez un paragraphe de 10 lignes décrivant une personne en colère sans utiliser une seule fois les verbes être, avoir ou faire."),
    (9, 1, "La contrainte alphabétique", "Écrivez un dialogue où chaque réplique commence par la lettre suivante de l'alphabet (A, B, C…)."),
    (10, 1, "Le souvenir faux", "Racontez un souvenir d'enfance banal en y glissant subtilement un détail totalement inventé et fantastique."),
    (11, 1, "La carte postale", "Racontez une catastrophe mondiale sur le ton léger d'une carte postale envoyée à sa grand-mère."),
    (12, 1, "Écrire à l'envers", "Commencez un texte par la toute dernière phrase (« Et c'est ainsi qu'il perdit ses chaussures. ») et remontez le fil pour l'expliquer."),
    (13, 1, "Le dialogue muet", "Deux personnages veulent s'embrasser ou se battre, mais ils ne parlent que de la météo."),
    (14, 1, "La photo volée", "Imaginez une photographie prise sur le vif et écrivez ce qui s'est passé exactement 10 secondes avant le déclenchement de l'appareil."),
    (15, 1, "Le monologue de la file d'attente", "Écrivez le flux de pensées intérieures d'une personne bloquée dans une queue interminable à la poste."),
    (16, 1, "Le jeu des adjectifs", "Décrivez un paysage en remplaçant tous les adjectifs par leur contraire exact."),
    (17, 1, "L'éloge d'un défaut", "Faites le portrait positif d'un personnage très antipathique en présentant tous ses défauts comme des qualités."),
    (18, 1, "Le mail jamais envoyé", "Rédigez une lettre ou un email furieux à quelqu'un, en restant d'une politesse glaciale."),
    (19, 1, "La scène en 3 temps", "Décrivez un repas de famille en trois paragraphes de 3 lignes : avant le plat, pendant le plat, après le plat."),
    (20, 1, "Le micro-récit (6 mots)", "Inspirez-vous d'Hemingway (« À vendre : chaussures de bébé, jamais portées ») pour écrire cinq histoires complètes en 6 mots."),
    (21, 1, "L'écoute indiscrète", "Partez d'une phrase saisie au vol dans la rue ou les transports et bâtissez toute une scène autour."),
    (22, 1, "La description en mouvement", "Décrivez une maison sans jamais vous arrêter de marcher dans votre récit (la caméra ne doit pas être fixe)."),
    (23, 1, "La météo émotionnelle", "Décrivez une tempête ou une canicule pour exprimer le chagrin d'un personnage sans jamais utiliser le mot « triste »."),
    (24, 1, "Le changement de prénom", "Réécrivez une scène d'amour en donnant aux personnages des prénoms ridicules ou désuets pour observer le basculement du ton."),
    (25, 1, "La première ligne", "Écrivez 10 phrases d'ouverture (incipit) différentes pour le même roman imaginaire."),
    # --- Niveau 2 : Construction, personnages et dialogues (26 à 50) ---
    (26, 2, "Le « Show, don't tell » strict", "Faites comprendre qu'un personnage est terrifié, jaloux ou ivre sans jamais écrire ces mots ni leurs synonymes."),
    (27, 2, "Le secret du personnage", "Deux personnages discutent dans un café. Le lecteur doit deviner que l'un cache un crime, sans que le mot « crime » soit prononcé."),
    (28, 2, "L'action révélatrice", "Décrivez un personnage en train de faire la vaisselle ou de préparer un café de façon à révéler tout son passé et son caractère."),
    (29, 2, "Le dialogue sans incises", "Écrivez une scène entre trois personnes sans aucun « dit-il », « répondit-elle », ni verbe de parole. Le lecteur doit reconnaître qui parle grâce au style."),
    (30, 2, "L'asymétrie", "Un personnage pose des questions courtes et directes, l'autre répond par de longues digressions poétiques."),
    (31, 2, "La dispute au restaurant", "Écrivez une scène de rupture en public où les deux personnages doivent chuchoter pour ne pas se faire remarquer."),
    (32, 2, "Le mensonge corporel", "Écrivez un dialogue où les paroles disent « Je te fais confiance », mais le langage corporel crie le contraire."),
    (33, 2, "La fiche de personnage inversée", "Créez un personnage uniquement à partir de ses trois plus grandes peurs et de la chose la plus lâche qu'il ait faite."),
    (34, 2, "Le changement de point de vue", "Racontez une gifle donnée dans une rue : d'abord du point de vue de celui qui frappe, puis de celui qui la reçoit, puis du passant qui regarde."),
    (35, 2, "Le narrateur non fiable", "Écrivez le récit d'un accident de voiture où le narrateur prétend être la victime, mais laisse échapper des détails prouvant qu'il est le coupable."),
    (36, 2, "Le personnage absent", "Décrivez un appartement pour faire le portrait complet de la personne qui y vit, sans jamais la faire apparaître."),
    (37, 2, "Le sous-texte amoureux", "Un personnage essaie de réparer une étagère avec son ex-conjoint(e). Ils ne parlent que des vis et du tournevis, mais règlent en fait leurs comptes."),
    (38, 2, "L'ellipse", "Racontez une histoire d'amour qui dure dix ans en ne décrivant que trois courts moments de 2 minutes chacun."),
    (39, 2, "Le choc des cultures", "Mettez en scène un chevalier du Moyen Âge et un ado d'aujourd'hui coincés ensemble dans un ascenseur en panne."),
    (40, 2, "La rupture de ton", "Commencez une scène sur le ton d'un conte de fées pour enfants et faites-la glisser progressivement vers le film d'horreur."),
    (41, 2, "Le dialogue de sourds", "Deux personnages parlent de deux sujets totalement différents tout en croyant parler de la même chose."),
    (42, 2, "Le tic de langage", "Écrivez une scène avec trois personnages ayant chacun un tic verbal ou grammatical très marqué (sans tomber dans la caricature lourde)."),
    (43, 2, "L'antagoniste sympathique", "Écrivez un monologue dans lequel un « méchant » classique (un voleur, un tyran) justifie ses actes de façon totalement logique et émouvante."),
    (44, 2, "La scène d'action au ralenti", "Étirez un événement qui dure 2 secondes (un verre qui tombe, un coup de poing) sur une page entière."),
    (45, 2, "Le résumé express", "Racontez une scène de guerre de 3 heures en un seul paragraphe de 5 lignes (le sommaire narratif)."),
    (46, 2, "L'objet symbole", "Introduisez un objet (une montre, une bague) au début d'un texte, changez son sens émotionnel au milieu, et faites-le disparaître à la fin."),
    (47, 2, "La scène impossible", "Écrivez une scène où un personnage doit absolument obtenir un renseignement d'un autre, qui n'a absolument aucune envie de parler."),
    (48, 2, "Le décor hostile", "Rendez un décor ordinaire (un jardin public, un supermarché) menaçant et angoissant uniquement par le choix du vocabulaire."),
    (49, 2, "La lettre de rupture réécrite", "Écrivez une lettre de rupture en trois versions : furieuse, indifférente, et désespérément amoureuse."),
    (50, 2, "Le témoin gênant", "Racontez un meurtre à travers les yeux d'un enfant de 5 ans qui ne comprend pas la gravité de ce qu'il voit."),
    # --- Niveau 3 : Contraintes stylistiques, rythme et structure (51 à 75) ---
    (51, 3, "La pyramide des phrases", "Écrivez un paragraphe où la 1re phrase a 1 mot, la 2e a 2 mots, la 3e a 3 mots, jusqu'à 10 mots, puis redescendez jusqu'à 1 mot."),
    (52, 3, "Le lipogramme (Oulipo)", "Écrivez un texte cohérent de 150 mots sur l'été ou la mer sans utiliser une seule fois la lettre E (ou la lettre A)."),
    (53, 3, "La phrase marathon", "Écrivez une scène entière de poursuite en une seule phrase fluide et bien ponctuée de 150 mots minimum."),
    (54, 3, "Le staccato", "Racontez une crise de panique uniquement avec des phrases de moins de 5 mots, sans aucun adjectif."),
    (55, 3, "La métonymie", "Décrivez une scène de foule dans un métro en ne nommant que des parties du corps ou des vêtements (jamais « des gens », « un homme », « une femme »)."),
    (56, 3, "Le style télégraphique", "Racontez un voyage initiatique uniquement à travers une suite de SMS échangés entre le voyageur et un ami resté à la maison."),
    (57, 3, "La métaphore filée", "Racontez un entretien d'embauche en n'utilisant que du vocabulaire issu de la boxe ou de la chasse."),
    (58, 3, "Le récit fragmenté", "Racontez une catastrophe en 5 petits fragments dans le désordre chronologique (le lecteur doit reconstituer le puzzle)."),
    (59, 3, "Le changement de temps", "Écrivez une scène au présent, puis réécrivez-la au passé simple, et enfin au futur, en observant comment la tension évolue."),
    (60, 3, "La parodie de genre", "Racontez la recette des pâtes au beurre sur le ton d'un roman noir américain, puis sur le ton d'une épopée médiévale."),
    (61, 3, "Le double sens", "Écrivez un paragraphe qui semble décrire un dîner romantique, mais qui décrit en réalité un empoisonnement."),
    (62, 3, "L'allitération musicale", "Décrivez une forêt la nuit en abusant des sons sifflants (S, Z, Ch), puis un chantier en abusant des sons durs (K, T, P, G)."),
    (63, 3, "Le texte à trous", "Écrivez ou reprenez un texte et supprimez tous les adverbes et tous les mots de liaison (« mais », « donc », « puis ») pour observer le nerf gagné."),
    (64, 3, "L'anaphore", "Écrivez une déclaration d'amour ou de haine en commençant chaque phrase par la même expression (ex. « Je me souviens… », « Il faudra bien… »)."),
    (65, 3, "Le récit en miroir", "Construisez une structure symétrique : Paragraphe 1 = Paragraphe 5, Paragraphe 2 = Paragraphe 4, et le Paragraphe 3 est le point de bascule."),
    (66, 3, "La ponctuation express", "Écrivez un paragraphe sans aucune ponctuation (flux de conscience), puis réécrivez-le en utilisant un maximum de points-virgules et de deux-points."),
    (67, 3, "Le narrateur omniscient", "Racontez une scène de 10 lignes en entrant successivement dans la tête de 4 personnages différents à chaque phrase."),
    (68, 3, "La restriction lexicale", "Racontez une dispute en n'utilisant que des mots d'une ou deux syllabes maximum."),
    (69, 3, "La digression contrôlée", "Faites démarrer un personnage sur une anecdote banale, laissez-le divaguer sur trois sujets différents, puis ramenez-le brillamment au point de départ à la dernière phrase."),
    (70, 3, "L'épistolaire moderne", "Racontez une enquête policière uniquement à travers des documents fictifs : tickets de caisse, rapports de police, emails, post-its."),
    (71, 3, "Le monologue intérieur (Joyce)", "Capturez les pensées brutes, décousues et associatives d'un personnage qui s'endort."),
    (72, 3, "L'effet Rashomon", "Quatre témoins racontent un braquage au commissariat ; aucune version ne correspond, mais toutes doivent sembler crédibles."),
    (73, 3, "La coupe au montage", "Écrivez une scène d'action en alternant une phrase sur un personnage A (qui court) et une phrase sur un personnage B (qui attend)."),
    (74, 3, "L'ironie dramatique", "Écrivez une scène où un personnage se croit en sécurité, alors que le lecteur sait pertinemment qu'un danger est juste derrière la porte."),
    (75, 3, "Le pastiche d'auteur", "Choisissez un auteur au style très marqué (Céline, Proust, Duras, Murakami) et écrivez une scène banale (acheter du pain) en copiant sa syntaxe."),
    # --- Niveau 4 : Maîtrise, critique et réécriture (76 à 100) ---
    (76, 4, "La coupe chirurgicale (-30 %)", "Prenez un texte d'environ 500 mots et réécrivez-le en 350 mots maximum sans perdre une seule information importante ni émotion."),
    (77, 4, "L'autopsie du cliché", "Écrivez ou reprenez une scène en éliminant toute expression toute faite (« silence de plomb », « cœur qui bat la chamade ») pour la remplacer par une image inédite."),
    (78, 4, "La critique à l'aveugle", "Rédigez une note éditoriale de 10 lignes sur un texte : ce qui marche, ce qui coince, et une piste concrète de réécriture."),
    (79, 4, "Le lecteur hostile", "Blinde ton propre récit en anticipant toutes les objections d'un lecteur sceptique (incohérences logiques, longueurs, invraisemblances)."),
    (80, 4, "La réécriture d'un échec", "Reprends une scène qui te paraît ratée et réécris-la en changeant complètement de point de vue ou de décor."),
    (81, 4, "Le test de lecture à voix haute", "Écris une scène taillée pour l'oral (le « gueuloir ») en éliminant toute phrase bancale, essoufflement ou répétition sonore."),
    (82, 4, "L'exercice de l'iceberg", "Écris un récit court puis supprime le premier et le dernier paragraphe pour ne laisser affleurer que le cœur implicite."),
    (83, 4, "Le décentrement", "Prends un personnage qui te ressemble et force-toi à écrire une scène où il a totalement tort et se montre antipathique."),
    (84, 4, "Le changement de rythme", "Transforme une scène lente et contemplative en scène nerveuse et haletante uniquement en modifiant la structure des phrases."),
    (85, 4, "La défense du manuscrit", "Rédige ton pitch de 3 minutes face à un comité de lecture impitoyable : promesse, public, singularité et cohérence."),
    (86, 4, "La note de rejet constructive", "Rédige une lettre de refus d'éditeur bienveillante mais précise, expliquant exactement ce qu'il manque pour rendre un texte publiable."),
    (87, 4, "La chasse aux mots faibles", "Traque tous les mots vagues (truc, chose, beaucoup, très, assez, un peu) sur une page entière et remplace chacun par le mot exact."),
    (88, 4, "La réécriture croisée", "Réécris une même histoire dans deux styles radicalement opposés pour distinguer ce qui tient à l'intrigue de ce qui tient à la voix."),
    (89, 4, "L'exigence de tension", "Prends une scène calme et ordinaire et injectes-y un conflit sous-jacent (un délai, un secret, une peur) sans changer l'intrigue apparente."),
    (90, 4, "Le « so what ? »", "Rédige une scène où chaque paragraphe est strictement indispensable : si on en retire un, toute l'histoire s'effondre."),
    (91, 4, "La critique de la critique", "Compare deux pistes éditoriales contradictoires sur ton texte et tranche en justifiant ton intention d'auteur."),
    (92, 4, "La scène pivot", "Écris uniquement la scène charnière d'un roman — le moment exact où la vie du personnage bascule — en faisant sentir l'avant et l'après."),
    (93, 4, "La réécriture en temps limité", "Condense une histoire ample en un seul paragraphe dense qui en garde toute la moelle épinière et l'émotion."),
    (94, 4, "La polysémie", "Écris une scène traversée par un motif récurrent discret (une couleur, un bruit, un objet) qui lui donne une unité souterraine."),
    (95, 4, "L'atelier des fins", "Écris trois fins totalement différentes pour la même histoire : une tragique, une ouverte/ambiguë et une ironique."),
    (96, 4, "Le test de la logline", "Résume l'intrigue de ton histoire en une seule phrase contenant protagoniste, objectif, obstacle et enjeu, puis développe la scène d'ouverture."),
    (97, 4, "Le miroir des intentions", "Annonce en 2 phrases l'émotion exacte que tu vises, puis écris la scène et laisse la classe te dire ce qu'elle a réellement ressenti."),
    (98, 4, "L'auto-critique sans pitié", "Écris une scène ambitieuse puis joins-y une courte auto-critique lucide identifiant tes propres tics récurrents."),
    (99, 4, "La cohérence thématique", "Écris une scène où chaque détail et réplique répond à une seule grande question morale ou philosophique, sans aucune digression."),
    (100, 4, "La pièce de recueil", "Produis une courte pièce aboutie prête à être publiée, accompagnée d'une courte note d'intention sur tes choix de style et de structure."),
)

WORKSHOP_100_EXERCISES: tuple[dict[str, Any], ...] = tuple(
    {
        "id": f"exo_{num:03d}",
        "num": num,
        "level": level,
        "category": WORKSHOP_LEVEL_META[level]["label"],
        "title": title,
        "technique": f"Niveau {level} · Exo #{num}",
        "target_words": 250 if level == 1 else (350 if level == 2 else (400 if level == 3 else 450)),
        "prompt_md": prompt_md,
    }
    for num, level, title, prompt_md in _RAW_100_EXERCISES
)

# Compatibilité descendante : expose les 100 exercices comme catalogue canonique.
WORKSHOP_CATALOG: tuple[dict[str, Any], ...] = WORKSHOP_100_EXERCISES
WORKSHOP_BY_ID: dict[str, dict[str, Any]] = {w["id"]: w for w in WORKSHOP_100_EXERCISES}

_AUTHOR_LEVEL_TO_WORKSHOP_LEVELS: dict[str, tuple[int, ...]] = {
    "beginner": (1,),
    "novice": (1, 2),
    "intermediate": (2, 3),
    "advanced": (3, 4),
    "confirmed": (4,),
}


def pick_inspiration_exercises(
    *,
    author_level: str = "intermediate",
    level_filter: int | None = None,
    recent_titles: list[str] | None = None,
    count: int = 3,
) -> list[dict[str, Any]]:
    """Tire `count` exercices dans les 100 adaptés au profil auteur ou au niveau choisi."""
    allowed_levels = (
        (level_filter,)
        if level_filter in (1, 2, 3, 4)
        else _AUTHOR_LEVEL_TO_WORKSHOP_LEVELS.get(author_level, (2, 3))
    )
    recent_set = {str(t).strip().lower() for t in (recent_titles or []) if str(t).strip()}
    candidates = [e for e in WORKSHOP_100_EXERCISES if e["level"] in allowed_levels]
    fresh = [e for e in candidates if e["title"].lower() not in recent_set]
    pool = fresh if len(fresh) >= count else candidates
    k = min(max(1, count), len(pool))
    return random.sample(pool, k)


DEMO_STUDENT_POOL: tuple[dict[str, Any], ...] = (
    {
        "id": "stu_clara",
        "name": "Clara",
        "age": 24,
        "background": "Étudiante en cinéma, dévore des polars nordiques",
        "personality": "Enthousiaste, très visuelle, repère vite les plans cinématographiques",
        "literary_taste": "Polar, thriller, scénarios tendus",
        "speech_tics": "Dit souvent « franchement », « j'ai vu la scène comme un plan-séquence »",
        "avatar_color": "#0284c7",
    },
    {
        "id": "stu_henri",
        "name": "Henri",
        "age": 61,
        "background": "Ancien libraire passionné de stylistique",
        "personality": "Tatillon mais bienveillant, adore la précision des mots",
        "literary_taste": "Littérature française, récits historiques, Maupassant",
        "speech_tics": "Utilise « voyez-vous », « à mon humble avis », cite volontiers la musicalité",
        "avatar_color": "#b45309",
    },
    {
        "id": "stu_ines",
        "name": "Inès",
        "age": 31,
        "background": "Infirmière de nuit, écrit de la poésie et des nouvelles sombres",
        "personality": "Sensible, attentive aux émotions tues et aux silences",
        "literary_taste": "Contemporain intime, poésie, réalisme magique",
        "speech_tics": "Commence souvent par « ce qui m'a touchée… », parle de « respiration »",
        "avatar_color": "#7c3aed",
    },
    {
        "id": "stu_lucas",
        "name": "Lucas",
        "age": 28,
        "background": "Développeur et maître de jeu de rôle le week-end",
        "personality": "Cash, drôle, traque les incohérences logiques et les longueurs",
        "literary_taste": "SF, fantasy, comics, récits nerveux",
        "speech_tics": "Glisse « pour le coup », « là j'ai un peu décroché », « super efficace »",
        "avatar_color": "#059669",
    },
    {
        "id": "stu_margaux",
        "name": "Margaux",
        "age": 42,
        "background": "Comédienne de théâtre amateur",
        "personality": "Exubérante, lit toujours les dialogues à voix haute dans sa tête",
        "literary_taste": "Théâtre, satire, dialogues ciselés",
        "speech_tics": "S'exclame « oh j'adore cette réplique ! », « ça sonne vrai en bouche »",
        "avatar_color": "#db2777",
    },
)

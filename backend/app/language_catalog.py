"""Catalogue curé du Studio Langues : langues, variantes régionales, niveaux CECRL, thèmes et situations (ADR-0014).

Données statiques, sans état ni I/O. Les identifiants (`code`, `variant`, `theme.id`, `scenario.id`)
sont des contrats persistés en base : ne jamais les renommer, seulement en ajouter.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from .voice import GOOGLE_TTS_VOICES


@dataclass(frozen=True)
class LanguageVariant:
    id: str  # identifiant persisté, ex. "en-US"
    label: str
    tts_locale: str  # locale BCP-47 envoyée à Gemini TTS / Cloud TTS
    stt_language: str  # code accepté par `voice.transcribe_audio` (`[a-z]{2}`)


@dataclass(frozen=True)
class Language:
    code: str
    name_fr: str
    native_name: str
    flag: str
    variants: tuple[LanguageVariant, ...]
    script: str = "latin"  # latin | cyrillic | greek | arabic | cjk | hangul | kana
    needs_transliteration: bool = False


def _v(id_: str, label: str, tts: str | None = None, stt: str | None = None) -> LanguageVariant:
    return LanguageVariant(id=id_, label=label, tts_locale=tts or id_, stt_language=stt or id_.split("-")[0].lower())


LANGUAGES: tuple[Language, ...] = (
    Language("en", "Anglais", "English", "🇬🇧", (_v("en-US", "Américain"), _v("en-GB", "Britannique"))),
    Language("es", "Espagnol", "Español", "🇪🇸", (_v("es-ES", "Espagne"), _v("es-MX", "Amérique latine", tts="es-US"))),
    Language("de", "Allemand", "Deutsch", "🇩🇪", (_v("de-DE", "Allemagne"),)),
    Language("it", "Italien", "Italiano", "🇮🇹", (_v("it-IT", "Italie"),)),
    Language("pt", "Portugais", "Português", "🇵🇹", (_v("pt-BR", "Brésil"), _v("pt-PT", "Portugal"))),
    Language("nl", "Néerlandais", "Nederlands", "🇳🇱", (_v("nl-NL", "Pays-Bas"),)),
    Language("ja", "Japonais", "日本語", "🇯🇵", (_v("ja-JP", "Japon"),), script="kana", needs_transliteration=True),
    Language("zh", "Chinois (mandarin)", "中文", "🇨🇳", (_v("zh-CN", "Mandarin simplifié", tts="cmn-CN"),), script="cjk", needs_transliteration=True),
    Language("ko", "Coréen", "한국어", "🇰🇷", (_v("ko-KR", "Corée du Sud"),), script="hangul", needs_transliteration=True),
    Language("ar", "Arabe", "العربية", "🇸🇦", (_v("ar-XA", "Arabe standard moderne"),), script="arabic", needs_transliteration=True),
    Language("ru", "Russe", "Русский", "🇷🇺", (_v("ru-RU", "Russie"),), script="cyrillic", needs_transliteration=True),
    Language("pl", "Polonais", "Polski", "🇵🇱", (_v("pl-PL", "Pologne"),)),
    Language("tr", "Turc", "Türkçe", "🇹🇷", (_v("tr-TR", "Turquie"),)),
    Language("sv", "Suédois", "Svenska", "🇸🇪", (_v("sv-SE", "Suède"),)),
    Language("el", "Grec", "Ελληνικά", "🇬🇷", (_v("el-GR", "Grèce"),), script="greek", needs_transliteration=True),
)

_BY_CODE: dict[str, Language] = {lang.code: lang for lang in LANGUAGES}

CEFR_LEVELS: tuple[dict[str, str], ...] = (
    {"id": "A1", "label": "A1 · Débutant", "guidance": "Phrases très courtes (3-6 mots), présent uniquement, vocabulaire de survie très fréquent, débit lent, répétitions bienvenues."},
    {"id": "A2", "label": "A2 · Élémentaire", "guidance": "Phrases simples et courtes, présent et passé simple/composé usuel, vocabulaire du quotidien, débit posé."},
    {"id": "B1", "label": "B1 · Intermédiaire", "guidance": "Phrases liées par des connecteurs simples, passé/futur, opinions simples, expressions courantes."},
    {"id": "B2", "label": "B2 · Avancé", "guidance": "Phrases complexes, nuances, conditionnel/subjonctif, expressions idiomatiques modérées, débit naturel."},
    {"id": "C1", "label": "C1 · Autonome", "guidance": "Registre varié, idiomes, implicite, argumentation fluide, débit naturel rapide."},
    {"id": "C2", "label": "C2 · Maîtrise", "guidance": "Langue native sans simplification : humour, références culturelles, registres soutenu et familier."},
)
_CEFR_IDS = {lvl["id"] for lvl in CEFR_LEVELS}

THEMES: tuple[dict[str, str], ...] = (
    {"id": "greetings", "label": "Salutations & présentations", "emoji": "👋", "min_level": "A1", "max_level": "A1"},
    {"id": "numbers", "label": "Nombres, heure & dates", "emoji": "🔢", "min_level": "A1", "max_level": "A2"},
    {"id": "family", "label": "Famille & relations", "emoji": "👨‍👩‍👧", "min_level": "A1", "max_level": "A2"},
    {"id": "food", "label": "Nourriture & boissons", "emoji": "🍎", "min_level": "A1", "max_level": "A2"},
    {"id": "restaurant", "label": "Au restaurant / café", "emoji": "☕", "min_level": "A1", "max_level": "A2"},
    {"id": "clothes", "label": "Vêtements & couleurs", "emoji": "👕", "min_level": "A1", "max_level": "A2"},
    {"id": "home", "label": "Maison & logement", "emoji": "🏠", "min_level": "A1", "max_level": "A2"},
    {"id": "time", "label": "Routine quotidienne", "emoji": "⏰", "min_level": "A1", "max_level": "A2"},
    {"id": "weather", "label": "Météo & saisons", "emoji": "🌦️", "min_level": "A1", "max_level": "B1"},
    {"id": "verbs", "label": "Verbes essentiels", "emoji": "🏃", "min_level": "A1", "max_level": "B1"},
    {"id": "adjectives", "label": "Adjectifs courants", "emoji": "✨", "min_level": "A1", "max_level": "B1"},
    {"id": "shopping", "label": "Courses & magasins", "emoji": "🛒", "min_level": "A2", "max_level": "B1"},
    {"id": "city", "label": "Ville & directions", "emoji": "🗺️", "min_level": "A2", "max_level": "B1"},
    {"id": "transport", "label": "Transports & voyage", "emoji": "🚆", "min_level": "A2", "max_level": "B1"},
    {"id": "hotel", "label": "Hôtel & hébergement", "emoji": "🏨", "min_level": "A2", "max_level": "B1"},
    {"id": "school", "label": "École & études", "emoji": "🎓", "min_level": "A2", "max_level": "B1"},
    {"id": "hobbies", "label": "Loisirs & sports", "emoji": "⚽", "min_level": "A2", "max_level": "B1"},
    {"id": "health", "label": "Santé & corps", "emoji": "🩺", "min_level": "A2", "max_level": "B2"},
    {"id": "nature", "label": "Nature & animaux", "emoji": "🌳", "min_level": "A2", "max_level": "B2"},
    {"id": "work", "label": "Travail & métiers", "emoji": "💼", "min_level": "B1", "max_level": "C1"},
    {"id": "feelings", "label": "Émotions & caractère", "emoji": "😊", "min_level": "B1", "max_level": "C1"},
    {"id": "tech", "label": "Technologie & internet", "emoji": "💻", "min_level": "B1", "max_level": "C1"},
    {"id": "money", "label": "Argent & banque", "emoji": "💶", "min_level": "B1", "max_level": "C1"},
    {"id": "emergencies", "label": "Urgences & problèmes", "emoji": "🚨", "min_level": "B1", "max_level": "B2"},
    {"id": "culture", "label": "Culture & fêtes", "emoji": "🎉", "min_level": "B1", "max_level": "C2"},
    {"id": "news_media", "label": "Actualités & médias", "emoji": "📰", "min_level": "B2", "max_level": "C2"},
    {"id": "business", "label": "Entreprise & négociation", "emoji": "🤝", "min_level": "B2", "max_level": "C2"},
    {"id": "environment", "label": "Écologie & société", "emoji": "🌍", "min_level": "B2", "max_level": "C2"},
    {"id": "arts_cinema", "label": "Arts, cinéma & littérature", "emoji": "🎭", "min_level": "B2", "max_level": "C2"},
    {"id": "science", "label": "Sciences & innovation", "emoji": "🔬", "min_level": "B2", "max_level": "C2"},
    {"id": "idioms", "label": "Expressions idiomatiques", "emoji": "💬", "min_level": "B2", "max_level": "C2"},
    {"id": "politics_law", "label": "Politique, droit & débat", "emoji": "⚖️", "min_level": "C1", "max_level": "C2"},
    {"id": "nuance_rhetoric", "label": "Nuances & registre soutenu", "emoji": "🎙️", "min_level": "C1", "max_level": "C2"},
    {"id": "humor_slang", "label": "Humour, ironie & familier", "emoji": "😏", "min_level": "C1", "max_level": "C2"},
    {"id": "philosophy_ethics", "label": "Philosophie & éthique", "emoji": "🧠", "min_level": "C1", "max_level": "C2"},
)
_THEME_IDS = {theme["id"] for theme in THEMES}


@dataclass(frozen=True)
class Scenario:
    id: str
    title: str
    emoji: str
    min_level: str
    max_level: str
    bot_role: str  # rôle joué par le bot, décrit en français pour le prompt
    user_role: str
    objectives: tuple[str, ...]
    voice: str  # voix Gemini TTS du personnage
    tags: tuple[str, ...] = field(default_factory=tuple)


SCENARIOS: tuple[Scenario, ...] = (
    Scenario("cafe_order", "Commander au café", "☕", "A1", "A2", "un serveur sympathique dans un café", "un client", ("Saluer", "Commander une boisson", "Demander le prix", "Payer et remercier"), "Puck"),
    Scenario("bakery", "À la boulangerie", "🥐", "A1", "A2", "une boulangère souriante", "un client", ("Saluer", "Acheter deux articles", "Demander combien ça coûte"), "Aoede"),
    Scenario("supermarket", "Au supermarché", "🛒", "A1", "A2", "un employé de supermarché", "un client perdu", ("Demander où se trouve un produit", "Comprendre la direction", "Remercier"), "Umbriel"),
    Scenario("directions", "Demander son chemin", "🗺️", "A1", "B1", "un passant serviable dans la rue", "un touriste", ("Interpeller poliment", "Demander comment aller à un lieu", "Vérifier avoir compris"), "Achird"),
    Scenario("meet_neighbor", "Rencontrer un voisin", "🏡", "A1", "B1", "un nouveau voisin amical", "un habitant de l'immeuble", ("Se présenter", "Dire d'où vous venez", "Parler de votre travail ou loisirs"), "Zephyr"),
    Scenario("restaurant", "Dîner au restaurant", "🍽️", "A2", "B1", "un serveur de restaurant", "un client", ("Demander une table", "Commander entrée et plat", "Poser une question sur un plat", "Demander l'addition"), "Charon"),
    Scenario("market", "Au marché", "🍅", "A2", "B1", "un marchand de fruits et légumes bavard", "un client", ("Demander des fruits de saison", "Préciser une quantité", "Négocier ou commenter le prix"), "Fenrir"),
    Scenario("clothes_shop", "Acheter des vêtements", "👕", "A2", "B1", "une vendeuse en boutique de vêtements", "un client", ("Décrire ce que vous cherchez", "Demander une autre taille", "Demander à essayer", "Payer"), "Leda"),
    Scenario("train_station", "À la gare", "🚆", "A2", "B1", "un agent au guichet de la gare", "un voyageur", ("Demander un billet", "Choisir aller simple ou retour", "Demander l'heure et le quai"), "Orus"),
    Scenario("taxi", "En taxi", "🚕", "A2", "B1", "un chauffeur de taxi", "un passager", ("Donner l'adresse", "Demander la durée du trajet", "Payer et demander un reçu"), "Algenib"),
    Scenario("hotel_checkin", "Arrivée à l'hôtel", "🏨", "A2", "B1", "un réceptionniste d'hôtel", "un client", ("Annoncer la réservation", "Demander l'heure du petit-déjeuner", "Demander le wifi"), "Iapetus"),
    Scenario("pharmacy", "À la pharmacie", "💊", "A2", "B2", "un pharmacien", "un client", ("Décrire un petit problème de santé", "Demander un médicament", "Comprendre la posologie"), "Vindemiatrix"),
    Scenario("airport", "À l'aéroport", "✈️", "B1", "B2", "un agent d'enregistrement", "un voyageur", ("Enregistrer un bagage", "Choisir un siège", "Gérer un retard annoncé"), "Kore"),
    Scenario("hotel_problem", "Problème dans la chambre", "🛎️", "B1", "B2", "un réceptionniste d'hôtel", "un client mécontent", ("Expliquer le problème", "Demander une solution", "Accepter ou refuser la proposition"), "Schedar"),
    Scenario("doctor", "Chez le médecin", "🩺", "B1", "C1", "un médecin généraliste bienveillant", "un patient", ("Décrire les symptômes", "Répondre aux questions", "Comprendre le traitement"), "Gacrux"),
    Scenario("phone_appointment", "Prendre rendez-vous au téléphone", "📞", "B1", "B2", "une secrétaire médicale au téléphone", "un patient", ("Demander un rendez-vous", "Proposer une date", "Épeler votre nom"), "Despina"),
    Scenario("apartment_rental", "Visiter un appartement", "🔑", "B1", "C1", "un agent immobilier", "un futur locataire", ("Poser des questions sur le logement", "Demander le loyer et les charges", "Négocier la date d'emménagement"), "Alnilam"),
    Scenario("lost_item", "Objet perdu", "🎒", "B1", "B2", "un agent au bureau des objets trouvés", "une personne qui a perdu son sac", ("Décrire l'objet", "Dire où et quand", "Laisser vos coordonnées"), "Rasalgethi"),
    Scenario("job_interview", "Entretien d'embauche", "💼", "B2", "C2", "une recruteuse professionnelle", "un candidat", ("Vous présenter", "Parler de vos expériences", "Expliquer vos motivations", "Poser une question sur le poste"), "Sadaltager"),
    Scenario("small_talk_party", "Discuter en soirée", "🎉", "B2", "C1", "un invité curieux à une soirée", "un invité", ("Briser la glace", "Parler de vos centres d'intérêt", "Réagir à une anecdote", "Proposer de se revoir"), "Laomedeia"),
    Scenario("complaint_shop", "Retourner un article", "🧾", "B2", "C1", "un responsable de magasin un peu réticent", "un client", ("Expliquer le défaut", "Demander un remboursement", "Argumenter poliment"), "Pulcherrima"),
    Scenario("salary_negotiation", "Négocier son salaire", "📈", "B2", "C2", "un manager pragmatique", "un collaborateur", ("Présenter vos résultats", "Formuler une demande chiffrée", "Répondre aux objections budgétaires", "Conclure un accord ou un calendrier"), "Orus"),
    Scenario("film_critique", "Critiquer un film ou un livre", "🎬", "B2", "C2", "un ami cinéphile exigeant", "un ami", ("Résumer sans dévoiler la fin", "Analyser les points forts et faibles", "Défendre votre avis face à un désaccord"), "Sulafat"),
    Scenario("debate", "Débat d'idées", "🗣️", "C1", "C2", "un interlocuteur cultivé qui aime contredire", "un débatteur", ("Exposer votre point de vue", "Répondre à une objection", "Nuancer et conclure"), "Sadachbia"),
    Scenario("podcast_interview", "Invité d'un podcast", "🎙️", "C1", "C2", "une animatrice de podcast incisive", "un invité expert", ("Développer une idée complexe", "Illustrer par une anecdote", "Rebondir sur une question inattendue"), "Erinome"),
    Scenario("crisis_meeting", "Réunion de crise au travail", "📊", "C1", "C2", "un directeur sous pression", "un chef de projet", ("Exposer le problème sans paniquer", "Proposer un plan d'action", "Arbitrer les priorités avec diplomatie"), "Alnilam"),
)
_SCENARIO_BY_ID: dict[str, Scenario] = {s.id: s for s in SCENARIOS}

CUSTOM_SCENARIO_ID = "custom"
DEFAULT_TEACHER_VOICE = "Kore"


def get_language(code: str | None) -> Language | None:
    return _BY_CODE.get((code or "").strip().lower())


def resolve_variant(language: Language, variant_id: str | None) -> LanguageVariant:
    wanted = (variant_id or "").strip()
    for variant in language.variants:
        if variant.id.lower() == wanted.lower():
            return variant
    return language.variants[0]


def is_valid_level(level: str | None) -> bool:
    return (level or "").strip().upper() in _CEFR_IDS


def level_guidance(level: str) -> str:
    wanted = (level or "").strip().upper()
    for lvl in CEFR_LEVELS:
        if lvl["id"] == wanted:
            return lvl["guidance"]
    return CEFR_LEVELS[0]["guidance"]


def get_theme(theme_id: str | None) -> dict[str, str] | None:
    wanted = (theme_id or "").strip()
    return next((t for t in THEMES if t["id"] == wanted), None) if wanted in _THEME_IDS else None


def get_scenario(scenario_id: str | None) -> Scenario | None:
    return _SCENARIO_BY_ID.get((scenario_id or "").strip())


def catalog_payload() -> dict[str, Any]:
    """Sérialisation JSON du catalogue pour `GET /api/language/catalog`."""
    return {
        "languages": [
            {
                "code": lang.code,
                "name_fr": lang.name_fr,
                "native_name": lang.native_name,
                "flag": lang.flag,
                "script": lang.script,
                "needs_transliteration": lang.needs_transliteration,
                "variants": [
                    {"id": v.id, "label": v.label, "tts_locale": v.tts_locale, "stt_language": v.stt_language}
                    for v in lang.variants
                ],
            }
            for lang in LANGUAGES
        ],
        "levels": [dict(lvl) for lvl in CEFR_LEVELS],
        "themes": [dict(t) for t in THEMES],
        "voices": [{**v, "provider": "Gemini"} for v in GOOGLE_TTS_VOICES],
        "default_voice": DEFAULT_TEACHER_VOICE,
        "scenarios": [
            {
                "id": s.id,
                "title": s.title,
                "emoji": s.emoji,
                "min_level": s.min_level,
                "max_level": s.max_level,
                "bot_role": s.bot_role,
                "user_role": s.user_role,
                "objectives": list(s.objectives),
            }
            for s in SCENARIOS
        ],
    }

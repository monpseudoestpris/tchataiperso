"""Catalogue de 100 auteurs célèbres pour l'option « Écrit à la façon de… » (Mode 3, 100 % hors-ligne)."""

from __future__ import annotations

from typing import Any

# (id, nom, genre, signature stylistique courte injectée dans le prompt Neon)
_RAW_STYLE_AUTHORS: tuple[tuple[str, str, str, str], ...] = (
    # --- Polar & Enquête (18) ---
    ("agatha_christie", "Agatha Christie", "Polar & Enquête", "Huis clos élégant, indices loyaux, psychologie acérée et révélation finale en salon."),
    ("arthur_conan_doyle", "Arthur Conan Doyle", "Polar & Enquête", "Déduction logique implacable, Londres brumeux et narration méthodique à la Watson."),
    ("georges_simenon", "Georges Simenon", "Polar & Enquête", "Atmosphère pluvieuse, phrases sobres, humanité grise et enquête psychologique."),
    ("pierre_lemaitre", "Pierre Lemaitre", "Polar & Enquête", "Construction implacable, rythme cinématographique, ironie noire et tension soutenue."),
    ("franck_thilliez", "Franck Thilliez", "Polar & Enquête", "Suspense scientifique et psychologique, engrenages sombres et rebondissements précis."),
    ("fred_vargas", "Fred Vargas", "Polar & Enquête", "Enquête poétique et érudite, personnages excentriques, dialogues savoureux et mystères anciens."),
    ("joel_dicker", "Joël Dicker", "Polar & Enquête", "Page-turner addictif, allers-retours temporels, secrets de petite ville et chapitres à crochets."),
    ("raymond_chandler", "Raymond Chandler", "Polar & Enquête", "Roman noir californien, métaphores cyniques et voix de détective désabusé."),
    ("dashiell_hammett", "Dashiell Hammett", "Polar & Enquête", "Prose sèche et comportementale, dialogues coupants et ambiguïté morale totale."),
    ("stieg_larsson", "Stieg Larsson", "Polar & Enquête", "Polar nordique documenté, critique sociale, héroïne marginale et tension glaciale."),
    ("jo_nesbo", "Jo Nesbø", "Polar & Enquête", "Noirceur scandinave, anti-héros cabossé, fausses pistes cruelles et rythme haletant."),
    ("dennis_lehane", "Dennis Lehane", "Polar & Enquête", "Quartiers populaires, tragédie morale, dialogues rugueux et secrets enfouis."),
    ("gillian_flynn", "Gillian Flynn", "Polar & Enquête", "Thriller psychologique venimeux, narrateurs manipulateurs et twists dérangeants."),
    ("tana_french", "Tana French", "Polar & Enquête", "Enquête atmosphérique irlandaise, profondeur psychologique et mémoire trouble."),
    ("maurice_leblanc", "Maurice Leblanc", "Polar & Enquête", "Panache, énigmes ludiques, déguisements et espièglerie à la Arsène Lupin."),
    ("gaston_leroux", "Gaston Leroux", "Polar & Enquête", "Mystère de chambre close, théâtralité gothique et sens feuilletonesque du suspense."),
    ("jean_christophe_grange", "Jean-Christophe Grangé", "Polar & Enquête", "Thriller sombre et viscéral, voyages inquiétants et rituels macabres."),
    ("henning_mankell", "Henning Mankell", "Polar & Enquête", "Mélancolie sociale, enquête patiente et paysages suédois hivernaux."),
    # --- Horreur & Fantastique (14) ---
    ("stephen_king", "Stephen King", "Horreur & Fantastique", "Voix directe et chaleureuse, personnages du quotidien incarnés, terreur progressive et zéro adverbe inutile."),
    ("hp_lovecraft", "H. P. Lovecraft", "Horreur & Fantastique", "Horreur cosmique, érudition inquiétante, indicible et adjectifs baroques oppressants."),
    ("edgar_allan_poe", "Edgar Allan Poe", "Horreur & Fantastique", "Obsession intérieure, unité d'effet, cadence hypnotique et atmosphère macabre."),
    ("shirley_jackson", "Shirley Jackson", "Horreur & Fantastique", "Inquiétante étrangeté domestique, politesse glaçante et paranoïa subtile."),
    ("mary_shelley", "Mary Shelley", "Horreur & Fantastique", "Tragédie gothique, éloquence romantique et vertige prométhéen."),
    ("bram_stoker", "Bram Stoker", "Horreur & Fantastique", "Récit épistolaire/journal intime, terreur nocturne et contrastes archaïques/modernes."),
    ("clive_barker", "Clive Barker", "Horreur & Fantastique", "Fantastique charnel et baroque, beauté inquiétante et imaginaire transgressif."),
    ("neil_gaiman", "Neil Gaiman", "Horreur & Fantastique", "Conte sombre moderne, mythologie urbaine, humour discret et merveilles inquiétantes."),
    ("anne_rice", "Anne Rice", "Horreur & Fantastique", "Sensualité gothique, mélancolie baroque et confessions nocturnes."),
    ("guy_de_maupassant", "Guy de Maupassant", "Horreur & Fantastique", "Clarté implacable, glissement rationnel vers la folie et chute sèche."),
    ("theophile_gautier", "Théophile Gautier", "Horreur & Fantastique", "Fantastique pictural, luxe des descriptions sensorielles et charme onirique."),
    ("maxime_chattam", "Maxime Chattam", "Horreur & Fantastique", "Tension cinématographique, noirceur urbaine et frisson efficace."),
    ("joe_hill", "Joe Hill", "Horreur & Fantastique", "Horreur contemporaine nerveuse, idées visuelles fortes et émotion familiale."),
    ("silvia_moreno_garcia", "Silvia Moreno-Garcia", "Horreur & Fantastique", "Gothique atmosphérique, huis clos vénéneux et tension sensuelle."),
    # --- Science-Fiction (16) ---
    ("frank_herbert", "Frank Herbert", "Science-Fiction", "Écologie, géopolitique galactique, pensées intérieures et gravité mythique."),
    ("isaac_asimov", "Isaac Asimov", "Science-Fiction", "Idées limpides, énigmes logiques, dialogues intellectuels et vertige de l'Histoire."),
    ("philip_k_dick", "Philip K. Dick", "Science-Fiction", "Réalité fissurée, paranoïa existentielle, humour absurde et humanité fragile."),
    ("ursula_k_le_guin", "Ursula K. Le Guin", "Science-Fiction", "Anthropologie poétique, sobriété lumineuse, altérité et profondeur philosophique."),
    ("alain_damasio", "Alain Damasio", "Science-Fiction", "Souffle, musicalité percussive, inventions lexicales et prose physique vibrante."),
    ("liu_cixin", "Liu Cixin", "Science-Fiction", "Vertige cosmique hard-SF, idées vertigineuses et échelle civilisationnelle."),
    ("william_gibson", "William Gibson", "Science-Fiction", "Cyberpunk nerveux, néons, argot high-tech et densité sensorielle urbaine."),
    ("dan_simmons", "Dan Simmons", "Science-Fiction", "Ampleur littéraire, récits enchâssés, érudition et suspense implacable."),
    ("octavia_butler", "Octavia E. Butler", "Science-Fiction", "Prose directe et incisive, survie, rapports de pouvoir et empathie lucide."),
    ("ray_bradbury", "Ray Bradbury", "Science-Fiction", "Lyrisme nostalgique, métaphores lumineuses et poésie de l'enfance ou du futur."),
    ("jules_verne", "Jules Verne", "Science-Fiction", "Merveilleux scientifique, sens de l'expédition, précision technique et entrain."),
    ("hg_wells", "H. G. Wells", "Science-Fiction", "Anticipation limpide, regard de témoin concret et fable sociale."),
    ("margaret_atwood", "Margaret Atwood", "Science-Fiction", "Précision chirurgicale, ironie froide et dystopie sociale crédible."),
    ("ted_chiang", "Ted Chiang", "Science-Fiction", "Rigueur conceptuelle cristalline, émotion retenue et élégance de la démonstration."),
    ("becky_chambers", "Becky Chambers", "Science-Fiction", "Space opera chaleureux, attention aux relations, cultures alien et douceur lucide."),
    ("andy_weir", "Andy Weir", "Science-Fiction", "Ingénierie concrète, résolution de problèmes pas à pas et humour pragmatique."),
    # --- Fantasy & Aventure (16) ---
    ("jrr_tolkien", "J. R. R. Tolkien", "Fantasy & Aventure", "Souffle épique et légendaire, paysages anciens, noblesse de la langue et chansons."),
    ("george_rr_martin", "George R. R. Martin", "Fantasy & Aventure", "Intrigues politiques, personnages gris, conséquences réelles et richesse sensorielle."),
    ("brandon_sanderson", "Brandon Sanderson", "Fantasy & Aventure", "Systèmes cohérents, promesses/payoffs maîtrisés, clarté et climax explosifs."),
    ("robin_hobb", "Robin Hobb", "Fantasy & Aventure", "Intimité psychologique bouleversante, loyauté, blessures et patience narrative."),
    ("patrick_rothfuss", "Patrick Rothfuss", "Fantasy & Aventure", "Prose musicale et lyrique, art du conteur, mystères et mélancolie."),
    ("joe_abercrombie", "Joe Abercrombie", "Fantasy & Aventure", "Grimdark mordant, humour noir, anti-héros cyniques et combats viscéraux."),
    ("jean_philippe_jaworski", "Jean-Philippe Jaworski", "Fantasy & Aventure", "Langue somptueuse et archaïsante, intrigues machiavéliques et verve picaresque."),
    ("andrzej_sapkowski", "Andrzej Sapkowski", "Fantasy & Aventure", "Contes détournés, dialogues ironiques, dilemmes moraux sans bonne réponse."),
    ("robert_e_howard", "Robert E. Howard", "Fantasy & Aventure", "Sword & sorcery brûlant, énergie brute, paysages sauvages et action haletante."),
    ("alexandre_dumas", "Alexandre Dumas", "Fantasy & Aventure", "Panache, duels, dialogues étincelants, camaraderie et sens du feuilleton."),
    ("robert_louis_stevenson", "Robert Louis Stevenson", "Fantasy & Aventure", "Aventure maritime ou nocturne, clarté vive et personnages ambigus inoubliables."),
    ("jack_london", "Jack London", "Fantasy & Aventure", "Nature sauvage impitoyable, instinct de survie et prose musculaire."),
    ("joseph_conrad", "Joseph Conrad", "Fantasy & Aventure", "Voyage intérieur vers les ténèbres, brumes maritimes et gravité morale."),
    ("christelle_dabos", "Christelle Dabos", "Fantasy & Aventure", "Univers baroque et poétique, mystères d'arches et héroïne singulière."),
    ("pierre_bottero", "Pierre Bottero", "Fantasy & Aventure", "Élan lumineux, imagination pure, amitié et rythme fluide."),
    ("scott_lynch", "Scott Lynch", "Fantasy & Aventure", "Casse de haut vol, cité baroque, dialogues truculents et rebondissements."),
    # --- Littérature Contemporaine (14) ---
    ("haruki_murakami", "Haruki Murakami", "Littérature Contemporaine", "Simplicité limpide, jazz, mélancolie douce et glissement onirique du quotidien."),
    ("virginie_despentes", "Virginie Despentes", "Littérature Contemporaine", "Nerf, oralité brute, énergie rock et lucidité sociale sans filtre."),
    ("amelie_nothomb", "Amélie Nothomb", "Littérature Contemporaine", "Formules étincelantes, dialogues théâtraux, économie et goût du bizarre."),
    ("elena_ferrante", "Elena Ferrante", "Littérature Contemporaine", "Intensité psychologique crue, ambivalence des liens et souffle émotionnel."),
    ("sally_rooney", "Sally Rooney", "Littérature Contemporaine", "Dialogues épurés, tensions relationnelles implicites et justesse générationnelle."),
    ("kazuo_ishiguro", "Kazuo Ishiguro", "Littérature Contemporaine", "Retenue bouleversante, non-dits, mémoire fragile et politesse mélancolique."),
    ("donna_tartt", "Donna Tartt", "Littérature Contemporaine", "Atmosphère envoûtante, érudition sombre, obsession et ampleur romanesque."),
    ("carlos_ruiz_zafon", "Carlos Ruiz Zafón", "Littérature Contemporaine", "Barcelone gothique et brumeuse, secrets de livres, romantisme sombre."),
    ("emmanuel_carrere", "Emmanuel Carrère", "Littérature Contemporaine", "Récit tendu au scalpel, voix incarnée, enquête humaine et clarté implacable."),
    ("delphine_de_vigan", "Delphine de Vigan", "Littérature Contemporaine", "Justesse émotionnelle, tension psychologique feutrée et langue limpide."),
    ("mathias_enard", "Mathias Énard", "Littérature Contemporaine", "Érudition sensuelle, souffle méditerranéen et beauté des correspondances."),
    ("paul_auster", "Paul Auster", "Littérature Contemporaine", "Hasards vertigineux, New York, mises en abyme et mélancolie élégante."),
    ("cormac_mccarthy", "Cormac McCarthy", "Littérature Contemporaine", "Prose biblique et minérale, économie de ponctuation et paysages crépusculaires."),
    ("alessandro_baricco", "Alessandro Baricco", "Littérature Contemporaine", "Cadence musicale, légèreté poétique et images mémorables."),
    # --- Classiques (12) ---
    ("victor_hugo", "Victor Hugo", "Classiques", "Souffle monumental, antithèses grandioses, compassion et fresque dramatique."),
    ("emile_zola", "Émile Zola", "Classiques", "Naturalisme sensoriel, précision documentaire, foules vivantes et fatalité."),
    ("gustave_flaubert", "Gustave Flaubert", "Classiques", "Mot juste, ironie impassible, cadence parfaite et réalisme psychologique."),
    ("honore_de_balzac", "Honoré de Balzac", "Classiques", "Portraits saisissants, décors révélateurs, ambitions sociales et énergie vitale."),
    ("fiodor_dostoievski", "Fiodor Dostoïevski", "Classiques", "Fièvre morale, dialogues philosophiques haletants et abîmes de la conscience."),
    ("leon_tolstoi", "Léon Tolstoï", "Classiques", "Vérité humaine panoramique, détails révélateurs et grâce narrative."),
    ("jane_austen", "Jane Austen", "Classiques", "Ironie fine, comédie sociale, dialogues spirituels et observation acérée."),
    ("charles_dickens", "Charles Dickens", "Classiques", "Personnages pittoresques inoubliables, Londres vivant, humour et émotion."),
    ("franz_kafka", "Franz Kafka", "Classiques", "Absurde administratif, clarté glaciale et angoisse labyrinthique."),
    ("albert_camus", "Albert Camus", "Classiques", "Phrases courtes et solaires, lucidité dépouillée et gravité méditerranéenne."),
    ("ernest_hemingway", "Ernest Hemingway", "Classiques", "Théorie de l'iceberg, phrases sèches, dialogues sous-tendus et vérité physique."),
    ("gabriel_garcia_marquez", "Gabriel García Márquez", "Classiques", "Réalisme magique luxuriant, souffle généalogique et merveilles racontées comme banales."),
    # --- Humour & Satire (10) ---
    ("terry_pratchett", "Terry Pratchett", "Humour & Satire", "Satire humaniste étincelante, notes d'esprit, ironie tendre et univers burlesque cohérent."),
    ("douglas_adams", "Douglas Adams", "Humour & Satire", "Absurde britannique cosmique, comparaisons hilarantes et décalage permanent."),
    ("roald_dahl", "Roald Dahl", "Humour & Satire", "Humour noir jubilatoire, cruauté espiègle et chutes diaboliques."),
    ("boris_vian", "Boris Vian", "Humour & Satire", "Jeux de mots poétiques, surréalisme tendre, jazz et mélancolie douce-amère."),
    ("daniel_pennac", "Daniel Pennac", "Humour & Satire", "Tendresse burlesque, familles improbables, rythme enlevé et oralité joyeuse."),
    ("raymond_queneau", "Raymond Queneau", "Humour & Satire", "Fantaisie verbale, oralité malicieuse et espièglerie oulipienne."),
    ("pierre_desproges", "Pierre Desproges", "Humour & Satire", "Élégance lexicale impeccable mise au service d'un humour noir féroce."),
    ("oscar_wilde", "Oscar Wilde", "Humour & Satire", "Aphorismes étincelants, esprit mondain, paradoxe et grâce ironique."),
    ("itale_calvino", "Italo Calvino", "Humour & Satire", "Légèreté ludique, inventivité géométrique et charme de fable moderne."),
    ("marcel_ayme", "Marcel Aymé", "Humour & Satire", "Merveilleux quotidien, satire bonhomme et fraîcheur narrative."),
)

STYLE_AUTHORS_CATALOG: tuple[dict[str, str], ...] = tuple(
    {"id": aid, "name": name, "genre": genre, "signature": sig}
    for aid, name, genre, sig in _RAW_STYLE_AUTHORS
)

STYLE_AUTHORS_BY_ID: dict[str, dict[str, str]] = {a["id"]: a for a in STYLE_AUTHORS_CATALOG}
STYLE_AUTHORS_BY_NAME: dict[str, dict[str, str]] = {a["name"].lower(): a for a in STYLE_AUTHORS_CATALOG}


def resolve_style_author_directive(style_author: str) -> str:
    """Construit la directive stylistique pure (sans imposer le genre habituel de l'auteur)."""
    raw = str(style_author or "").strip()
    if not raw:
        return ""
    found = STYLE_AUTHORS_BY_ID.get(raw) or STYLE_AUTHORS_BY_NAME.get(raw.lower())
    if found:
        return (
            f"Style d'écriture demandé — « À la façon de {found['name']} » : "
            f"adopte UNIQUEMENT sa patte littéraire, sa voix narrative, son rythme, sa façon de typer les personnages et ses dialogues "
            f"(repères stylistiques : {found['signature']}). "
            "RÈGLE IMPÉRATIVE : respecte strictement le genre, l'univers et le ton demandés dans le brief utilisateur ; "
            f"ne dévie PAS vers le genre habituel de {found['name']} s'il diffère du brief (ex. de la SF à la façon de Stephen King doit rester 100 % SF)."
        )
    return (
        f"Style d'écriture demandé — « À la façon de {raw[:120]} » : "
        "adopte uniquement sa patte littéraire, son rythme, sa voix et sa manière de construire les scènes, "
        "tout en respectant strictement le genre et l'univers du brief utilisateur."
    )

"""Catalogue des langages informatiques, technologies web, gaming, data et DevOps du Studio Code (ADR-0015)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

TechCategory = Literal["language", "web", "gaming", "data", "devops"]
CodeLevel = Literal["L1", "L2", "L3", "L4", "L5"]
ExerciseKind = Literal["write", "debug", "fill", "refactor"]


@dataclass(frozen=True)
class LevelSpec:
    id: CodeLevel
    label: str
    short_label: str
    description: str


@dataclass(frozen=True)
class ExerciseKindSpec:
    id: ExerciseKind
    label: str
    short_label: str
    description: str


@dataclass(frozen=True)
class CategorySpec:
    id: TechCategory
    label: str


@dataclass(frozen=True)
class TechSpec:
    id: str
    name: str
    category: TechCategory
    editor_lang: str
    file_ext: str
    badge: str
    description: str
    themes: tuple[str, ...]


CATEGORIES: tuple[CategorySpec, ...] = (
    CategorySpec(id="language", label="Langages à la mode"),
    CategorySpec(id="web", label="Web & Frameworks"),
    CategorySpec(id="gaming", label="Gaming & 3D"),
    CategorySpec(id="data", label="Data, IA & SQL"),
    CategorySpec(id="devops", label="DevOps & Outils"),
)

LEVELS: tuple[LevelSpec, ...] = (
    LevelSpec(
        id="L1",
        label="L1 — Découverte",
        short_label="Découverte",
        description="Syntaxe de base, variables, conditions, boucles et fonctions courtes.",
    ),
    LevelSpec(
        id="L2",
        label="L2 — Junior",
        short_label="Junior",
        description="Structures de données, gestion d'erreurs, modules et patterns courants.",
    ),
    LevelSpec(
        id="L3",
        label="L3 — Confirmé",
        short_label="Confirmé",
        description="Asynchrone, typage avancé, tests unitaires, refactoring et idiomes.",
    ),
    LevelSpec(
        id="L4",
        label="L4 — Senior",
        short_label="Senior",
        description="Architecture, concurrence, performances, sécurité et cas limites.",
    ),
    LevelSpec(
        id="L5",
        label="L5 — Expert",
        short_label="Expert",
        description="Internals, optimisation poussée et conception système.",
    ),
)

LEVEL_IDS: frozenset[str] = frozenset(spec.id for spec in LEVELS)

EXERCISE_KINDS: tuple[ExerciseKindSpec, ...] = (
    ExerciseKindSpec(
        id="write",
        label="Implémentation guidée",
        short_label="Écrire",
        description="Compléter un squelette pour répondre à l'énoncé et aux cas de test.",
    ),
    ExerciseKindSpec(
        id="debug",
        label="Chasse au bug",
        short_label="Debug",
        description="Repérer et corriger 1 à 3 bugs subtils dans un code réaliste.",
    ),
    ExerciseKindSpec(
        id="fill",
        label="Code à trous (TODO)",
        short_label="À trous",
        description="Compléter des zones TODO ciblées dans un bloc structuré.",
    ),
    ExerciseKindSpec(
        id="refactor",
        label="Refactoring idiomatique",
        short_label="Refactor",
        description="Réécrire un code qui marche en version plus propre, lisible et idiomatique.",
    ),
)

EXERCISE_KIND_IDS: frozenset[str] = frozenset(spec.id for spec in EXERCISE_KINDS)

TECHS: tuple[TechSpec, ...] = (
    # --- Langages à la mode ---
    TechSpec(
        id="python",
        name="Python",
        category="language",
        editor_lang="python",
        file_ext=".py",
        badge="PY",
        description="Scripts, backend, IA, data, automatisation et typage moderne.",
        themes=(
            "Variables & compréhensions",
            "Fonctions, closures & décorateurs",
            "Collections, dicts & dataclasses",
            "Gestion d'erreurs & context managers",
            "Asyncio & concurrence",
            "Typage strict & Protocol",
        ),
    ),
    TechSpec(
        id="typescript",
        name="TypeScript",
        category="language",
        editor_lang="typescript",
        file_ext=".ts",
        badge="TS",
        description="JavaScript typé pour le web moderne, Node.js, Bun et React.",
        themes=(
            "Types, unions & narrowing",
            "Génériques & Utility Types",
            "Promesses & async/await",
            "Immutabilité & méthodes de tableaux",
            "Typage d'API & validation",
        ),
    ),
    TechSpec(
        id="javascript",
        name="JavaScript",
        category="language",
        editor_lang="javascript",
        file_ext=".js",
        badge="JS",
        description="ES2024+, DOM, événements, closures et asynchrone.",
        themes=(
            "Closures, portée & hoisting",
            "Tableaux, Map & Set",
            "Event loop, Promises & async",
            "Manipulation d'objets & destructuring",
        ),
    ),
    TechSpec(
        id="rust",
        name="Rust",
        category="language",
        editor_lang="rust",
        file_ext=".rs",
        badge="RS",
        description="Sûreté mémoire sans GC, ownership, traits et haute performance.",
        themes=(
            "Ownership, borrowing & slices",
            "Enums, Option & Result",
            "Traits & génériques",
            "Itérateurs & closures",
            "Lifetimes & pointeurs intelligents",
        ),
    ),
    TechSpec(
        id="go",
        name="Go",
        category="language",
        editor_lang="go",
        file_ext=".go",
        badge="GO",
        description="Services réseau rapides, goroutines, channels et interfaces.",
        themes=(
            "Slices, maps & structs",
            "Interfaces & composition",
            "Gestion explicite des erreurs",
            "Goroutines, channels & select",
            "Context & timeouts",
        ),
    ),
    TechSpec(
        id="zig",
        name="Zig",
        category="language",
        editor_lang="cpp",
        file_ext=".zig",
        badge="ZIG",
        description="Langage système moderne, comptime, allocateurs explicites.",
        themes=(
            "Slices, optionnels & unions d'erreur",
            "Allocateurs & defer/errdefer",
            "Comptime & génériques",
            "Interopérabilité C",
        ),
    ),
    TechSpec(
        id="csharp",
        name="C# / .NET",
        category="language",
        editor_lang="java",
        file_ext=".cs",
        badge="C#",
        description="C# moderne : LINQ, records, async/await, pattern matching.",
        themes=(
            "Classes, records & pattern matching",
            "LINQ & collections",
            "Async/await & Task",
            "Interfaces & injection de dépendances",
        ),
    ),
    TechSpec(
        id="cpp",
        name="C / C++",
        category="language",
        editor_lang="cpp",
        file_ext=".cpp",
        badge="C++",
        description="C++ moderne : RAII, STL, smart pointers, move semantics.",
        themes=(
            "Références, pointeurs & RAII",
            "Conteneurs STL & algorithmes",
            "Smart pointers (unique/shared)",
            "Templates & move semantics",
        ),
    ),
    TechSpec(
        id="kotlin",
        name="Kotlin",
        category="language",
        editor_lang="java",
        file_ext=".kt",
        badge="KT",
        description="Android moderne, backend concis, null-safety et coroutines.",
        themes=(
            "Null-safety, data classes & sealed classes",
            "Fonctions d'extension & lambdas",
            "Coroutines & Flow",
            "Collections idiomatiques",
        ),
    ),
    TechSpec(
        id="swift",
        name="Swift",
        category="language",
        editor_lang="cpp",
        file_ext=".swift",
        badge="SW",
        description="iOS, macOS, SwiftUI, structs valeur et async/await.",
        themes=(
            "Optionals, guard & if-let",
            "Structs, enums & protocoles",
            "Closures & map/filter/reduce",
            "Concurrence async/await & actors",
        ),
    ),
    TechSpec(
        id="java",
        name="Java",
        category="language",
        editor_lang="java",
        file_ext=".java",
        badge="JV",
        description="Java moderne : records, Stream API, Optional et Spring.",
        themes=(
            "Classes, records & interfaces",
            "Collections & Stream API",
            "Optional & exceptions",
            "Génériques & patterns",
        ),
    ),
    TechSpec(
        id="lua",
        name="Lua",
        category="language",
        editor_lang="python",
        file_ext=".lua",
        badge="LUA",
        description="Scripting léger pour jeux, Neovim, mods et moteurs embarqués.",
        themes=(
            "Tables, tableaux & dictionnaires",
            "Fonctions, closures & retours multiples",
            "Metatables & POO légère",
            "Coroutines & boucles de script",
        ),
    ),
    # --- Web & Frameworks ---
    TechSpec(
        id="react",
        name="React / Next.js",
        category="web",
        editor_lang="tsx",
        file_ext=".tsx",
        badge="JSX",
        description="Composants, hooks, App Router, état dérivé et rendu moderne.",
        themes=(
            "Composants, props & composition",
            "useState, useMemo & état dérivé",
            "useEffect & nettoyage propre",
            "Hooks personnalisés",
            "Formulaires & états asynchrones",
        ),
    ),
    TechSpec(
        id="html_css",
        name="HTML / CSS",
        category="web",
        editor_lang="html",
        file_ext=".html",
        badge="WEB",
        description="HTML sémantique, Flexbox, CSS Grid, responsive et accessibilité.",
        themes=(
            "HTML sémantique & accessibilité",
            "Flexbox & alignements",
            "CSS Grid & mises en page",
            "Variables CSS & thèmes clair/sombre",
        ),
    ),
    TechSpec(
        id="tailwind",
        name="Tailwind CSS",
        category="web",
        editor_lang="html",
        file_ext=".html",
        badge="TW",
        description="Styling utilitaire, layouts responsives, dark mode et états.",
        themes=(
            "Flexbox & Grid utilitaires",
            "Responsive breakpoints & container queries",
            "États hover/focus/group & accessibilité",
            "Design system & variantes dark",
        ),
    ),
    TechSpec(
        id="svelte",
        name="Svelte 5",
        category="web",
        editor_lang="tsx",
        file_ext=".svelte",
        badge="SVL",
        description="Runes ($state, $derived, $effect), composants ultra-rapides.",
        themes=(
            "Runes $state & $derived",
            "Props, snippets & composition",
            "Effets $effect & cycle de vie",
            "Formulaires & stores réactifs",
        ),
    ),
    TechSpec(
        id="vue",
        name="Vue 3 / Nuxt",
        category="web",
        editor_lang="tsx",
        file_ext=".vue",
        badge="VUE",
        description="Composition API (ref, computed, watch) et composants typés.",
        themes=(
            "ref, reactive & computed",
            "Props, emits & slots",
            "Watchers & composables réutilisables",
            "Gestion d'état Pinia",
        ),
    ),
    TechSpec(
        id="fastapi",
        name="FastAPI",
        category="web",
        editor_lang="python",
        file_ext=".py",
        badge="API",
        description="APIs Python typées avec Pydantic, Depends et sécurité.",
        themes=(
            "Routes, paramètres & statuts HTTP",
            "Schémas Pydantic & validation",
            "Injection de dépendances (Depends)",
            "Authentification & isolation tenant",
        ),
    ),
    TechSpec(
        id="nodejs",
        name="Node.js / Bun",
        category="web",
        editor_lang="typescript",
        file_ext=".ts",
        badge="NOD",
        description="Serveurs HTTP, streams, middlewares, WebSockets et APIs.",
        themes=(
            "Routes REST & middlewares",
            "Streams, buffers & fichiers",
            "Concurrence, workers & timeouts",
            "Validation & gestion d'erreurs",
        ),
    ),
    TechSpec(
        id="graphql",
        name="GraphQL",
        category="web",
        editor_lang="javascript",
        file_ext=".graphql",
        badge="GQL",
        description="Schémas typés, queries, mutations, resolvers et DataLoader.",
        themes=(
            "Schémas, types & relations",
            "Queries, fragments & variables",
            "Mutations & gestion d'erreurs",
            "Résoudre le problème N+1 (DataLoader)",
        ),
    ),
    # --- Gaming & 3D ---
    TechSpec(
        id="gdscript",
        name="Godot 4 (GDScript)",
        category="gaming",
        editor_lang="python",
        file_ext=".gd",
        badge="GDT",
        description="Moteur indie open-source : scènes, nœuds, signaux, physique 2D/3D.",
        themes=(
            "Mouvements CharacterBody2D & _physics_process",
            "Signaux, découplage & scènes",
            "Machine à états (Idle/Run/Jump/Attack)",
            "Resources, inventaires & sauvegarde",
            "Timers, Tweens & juice",
        ),
    ),
    TechSpec(
        id="unity",
        name="Unity (C#)",
        category="gaming",
        editor_lang="java",
        file_ext=".cs",
        badge="UNI",
        description="MonoBehaviour, physique, ScriptableObjects, coroutines et événements.",
        themes=(
            "Update vs FixedUpdate & déplacement",
            "Collisions, Raycasts & triggers",
            "Coroutines, Events & découplage",
            "ScriptableObjects & architecture data-driven",
            "Object Pooling & performances",
        ),
    ),
    TechSpec(
        id="unreal",
        name="Unreal Engine (C++)",
        category="gaming",
        editor_lang="cpp",
        file_ext=".cpp",
        badge="UE5",
        description="Actors, Components, UPROPERTY/UFUNCTION, gameplay AAA.",
        themes=(
            "AActor, UActorComponent & cycle de vie",
            "UPROPERTY, UFUNCTION & exposition Blueprint",
            "Delegates, Timers & collisions",
            "Enhanced Input & contrôleur joueur",
        ),
    ),
    TechSpec(
        id="glsl",
        name="GLSL / Shaders",
        category="gaming",
        editor_lang="cpp",
        file_ext=".glsl",
        badge="SHD",
        description="Vertex & fragment shaders, SDF, bruit procédural et éclairage.",
        themes=(
            "Coordonnées UV, couleurs & dégradés",
            "Formes 2D avec SDF (Signed Distance Fields)",
            "Animations temporelles & vagues sinusoïdales",
            "Éclairage Phong / Fresnel & effets post-process",
        ),
    ),
    TechSpec(
        id="threejs",
        name="Three.js / WebGL",
        category="gaming",
        editor_lang="typescript",
        file_ext=".ts",
        badge="3JS",
        description="3D temps réel dans le navigateur : scènes, caméras, lumières, raycasting.",
        themes=(
            "Scène, caméra, géométries & matériaux",
            "Boucle d'animation & delta time",
            "Raycasting & interactions souris 3D",
            "Lumières, ombres & performances instancing",
        ),
    ),
    TechSpec(
        id="roblox",
        name="Roblox (Luau)",
        category="gaming",
        editor_lang="python",
        file_ext=".luau",
        badge="RBX",
        description="Luau typé, architecture Client/Serveur, RemoteEvents et DataStores.",
        themes=(
            "Luau typé, tables & ModuleScripts",
            "Client vs Serveur & RemoteEvents sécurisés",
            "Boucle de jeu, spawns & leaderstats",
            "Sauvegarde DataStoreService & anti-triche",
        ),
    ),
    # --- Data, IA & SQL ---
    TechSpec(
        id="sql",
        name="SQL / PostgreSQL",
        category="data",
        editor_lang="sql",
        file_ext=".sql",
        badge="SQL",
        description="Requêtes analytiques, jointures, CTE, fenêtrage et index.",
        themes=(
            "SELECT, filtres & agrégations",
            "Jointures INNER/LEFT/ANTI",
            "CTE & sous-requêtes",
            "Fonctions de fenêtrage (OVER)",
            "Indexation & optimisation",
        ),
    ),
    TechSpec(
        id="pytorch",
        name="PyTorch / IA",
        category="data",
        editor_lang="python",
        file_ext=".py",
        badge="TOR",
        description="Tenseurs, broadcasting, autograd, modules nn.Module et entraînement.",
        themes=(
            "Tenseurs, shapes & broadcasting",
            "Autograd & descente de gradient",
            "Architecture nn.Module & forward",
            "Dataset, DataLoader & boucle d'entraînement",
        ),
    ),
    TechSpec(
        id="polars",
        name="Polars / Pandas",
        category="data",
        editor_lang="python",
        file_ext=".py",
        badge="DF",
        description="Manipulation rapide de DataFrames, expressions lazy et agrégations.",
        themes=(
            "Sélection, filtres & colonnes dérivées",
            "GroupBy, agrégations & fenêtres",
            "Jointures & nettoyage de valeurs manquantes",
            "Pipelines LazyFrame & performance",
        ),
    ),
    TechSpec(
        id="regex",
        name="Expressions Régulières",
        category="data",
        editor_lang="javascript",
        file_ext=".txt",
        badge="RE",
        description="Groupes, lookarounds, quantificateurs et extraction de texte.",
        themes=(
            "Classes de caractères & ancres",
            "Quantificateurs gourmands vs paresseux",
            "Groupes de capture & nommés",
            "Lookahead & lookbehind",
        ),
    ),
    # --- DevOps & Outils ---
    TechSpec(
        id="docker",
        name="Docker & Compose",
        category="devops",
        editor_lang="yaml",
        file_ext=".yml",
        badge="DKR",
        description="Dockerfiles multi-stage, réseaux, volumes et healthchecks.",
        themes=(
            "Dockerfile multi-stage & cache",
            "Utilisateur non-root & sécurité",
            "Docker Compose & dépendances",
            "Healthchecks & variables",
        ),
    ),
    TechSpec(
        id="bash",
        name="Bash / Shell",
        category="devops",
        editor_lang="bash",
        file_ext=".sh",
        badge="SH",
        description="Scripts robustes, pipes, redirections et automatisation Linux.",
        themes=(
            "Variables, quoting & set -euo pipefail",
            "Conditions, boucles & fonctions",
            "Pipes, grep, sed & awk",
            "Traitement de fichiers & logs",
        ),
    ),
    TechSpec(
        id="git",
        name="Git",
        category="devops",
        editor_lang="bash",
        file_ext=".sh",
        badge="GIT",
        description="Branches, rebase interactif, bisect, stash et récupération.",
        themes=(
            "Index, commits atomiques & diff",
            "Branches, merge & conflits",
            "Rebase, cherry-pick & reflog",
            "Bisect & diagnostic d'historique",
        ),
    ),
    TechSpec(
        id="kubernetes",
        name="Kubernetes",
        category="devops",
        editor_lang="yaml",
        file_ext=".yaml",
        badge="K8S",
        description="Deployments, Services, Ingress, probes, ConfigMaps et ressources.",
        themes=(
            "Pods, Deployments & replicas",
            "Services, Ingress & réseau",
            "Readiness/Liveness probes & limites CPU/RAM",
            "ConfigMaps, Secrets & sécurité",
        ),
    ),
)

TECHS_BY_ID: dict[str, TechSpec] = {spec.id: spec for spec in TECHS}


def get_tech_spec(tech_id: str) -> TechSpec | None:
    return TECHS_BY_ID.get((tech_id or "").strip().lower())


def resolve_editor_lang(tech_id: str, custom_label: str = "") -> str:
    spec = get_tech_spec(tech_id)
    if spec is not None:
        return spec.editor_lang
    probe = f"{tech_id} {custom_label}".lower()
    if any(k in probe for k in ("python", "django", "flask", "polars", "pandas", "fastapi", "pytorch", "gdscript", "godot", "lua", "luau")):
        return "python"
    if any(k in probe for k in ("tsx", "jsx", "react", "next", "solid", "svelte", "vue")):
        return "tsx"
    if any(k in probe for k in ("typescript", "angular", "deno", "bun", "three")):
        return "typescript"
    if any(k in probe for k in ("javascript", "node", "express", "graphql")):
        return "javascript"
    if "rust" in probe:
        return "rust"
    if any(k in probe for k in ("golang", " go")):
        return "go"
    if any(k in probe for k in ("sql", "postgres", "sqlite", "mysql", "duckdb")):
        return "sql"
    if any(k in probe for k in ("html", "xml", "svg", "tailwind")):
        return "html"
    if any(k in probe for k in ("css", "scss")):
        return "css"
    if any(k in probe for k in ("c++", "cpp", "clang", "zig", "unreal", "glsl", "shader", "hlsl", "swift")):
        return "cpp"
    if any(k in probe for k in ("java", "kotlin", "scala", "c#", "csharp", "unity", "dotnet")):
        return "java"
    if any(k in probe for k in ("yaml", "yml", "kubernetes", "k8s", "helm", "ansible", "docker")):
        return "yaml"
    if "json" in probe:
        return "json"
    return "markdown"


def catalog_payload() -> dict[str, object]:
    return {
        "categories": [{"id": c.id, "label": c.label} for c in CATEGORIES],
        "levels": [
            {
                "id": lv.id,
                "label": lv.label,
                "short_label": lv.short_label,
                "description": lv.description,
            }
            for lv in LEVELS
        ],
        "exercise_kinds": [
            {
                "id": k.id,
                "label": k.label,
                "short_label": k.short_label,
                "description": k.description,
            }
            for k in EXERCISE_KINDS
        ],
        "techs": [
            {
                "id": t.id,
                "name": t.name,
                "category": t.category,
                "editor_lang": t.editor_lang,
                "file_ext": t.file_ext,
                "badge": t.badge,
                "description": t.description,
                "themes": list(t.themes),
            }
            for t in TECHS
        ],
    }

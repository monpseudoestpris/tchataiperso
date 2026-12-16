from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.flashback.ai.clair_adapter import strip_thinking_tags
from app.flashback.ai.contracts import DifficultyTier
from app.flashback.ai.json_utils import parse_llm_json_object
from app.flashback.models import Subject, Theme
from app.flashback.models_learning import PracticeSession
from app.flashback.pedagogical_prompts import (
    build_quiz_generation_prompt,
    validate_and_shuffle_quiz_options,
)
from app.flashback.workshop_text_hygiene import (
    is_polluted_or_fragmentary_choice,
    sanitize_quiz_question_dict,
    strip_llm_reasoning_leaks,
)
from app.main import create_app
from app.models import Base, User
from app.auth import hash_password


def test_validate_and_shuffle_quiz_options_preserves_math_intervals_and_sets() -> None:
    intervals = [
        r"$x \in [-3 ; 4[$",
        r"$x \in [-3 ; 4]$",
        r"$x \in ]-3 ; 4[$",
        r"$x \in ]-3 ; 4]$",
    ]
    shuffled, correct = validate_and_shuffle_quiz_options(
        stem="Quel ensemble correspond à $-3 \\le x < 4$ ?",
        choices=intervals,
        correct_answer=intervals[0],
        seed_hint="t1a-intervals",
    )
    assert len(shuffled) == 4
    assert set(shuffled) == set(intervals)
    assert correct == intervals[0]
    assert not any("généralisation abusive" in c.lower() for c in shuffled)
    assert not any("proposition inverse" in c.lower() for c in shuffled)

    sets = [
        r"$\{-1{,}5 ; 0\}$",
        r"$\{0 ; 1\}$",
        r"$\{1 ; 1{,}5\}$",
        r"$\{-1 ; 1{,}5\}$",
    ]
    shuffled_sets, correct_set = validate_and_shuffle_quiz_options(
        stem="Antécédents de 0 par $f$",
        choices=sets,
        correct_answer=sets[2],
        seed_hint="t1a-sets",
    )
    assert len(shuffled_sets) == 4
    assert set(shuffled_sets) == set(sets)
    assert correct_set == sets[2]


def test_single_character_math_choices_are_not_treated_as_polluted() -> None:
    for valid_short in ("0", "1", "2", "-1", "x", "a", "∞"):
        assert is_polluted_or_fragmentary_choice(valid_short) is False

    assert is_polluted_or_fragmentary_choice("") is True
    assert is_polluted_or_fragmentary_choice("   ") is True
    assert is_polluted_or_fragmentary_choice("COURS Les vecteurs Kartable") is True

    sanitized = sanitize_quiz_question_dict(
        {
            "stem": "Quelle est la valeur de $f(0)$ ?",
            "choices": ["0", "1", "2", "-1"],
            "correct_answer": "0",
            "explanation": "On remplace $x$ par $0$, donc $f(0) = 0$.",
        }
    )
    assert sanitized["choices"] == ["0", "1", "2", "-1"]
    assert sanitized["correct_answer"] == "0"


def test_reasoning_leaks_stripped_from_choices_and_explanation() -> None:
    assert strip_thinking_tags("<think>Calcul interne 2+2=4</think>Réponse finale") == "Réponse finale"
    assert strip_thinking_tags("Texte utile<think>reste non fermé") == "Texte utile"

    raw_choice = "x ∈ [-3 ; 4[\nPasse 1 (Méthode directe) : on vérifie les bornes -3 inclus et 4 exclu."
    cleaned_choice = strip_llm_reasoning_leaks(raw_choice, is_choice=True)
    assert cleaned_choice == "x ∈ [-3 ; 4["

    raw_q = {
        "stem": "<think>Je dois poser une question claire.</think>Quel est le signe de $-2x^2+5x-3$ ?",
        "choices": [
            r"$\{1 ; 1{,}5\}$ — Vérification interne : $f(1)=0$ et $f(1,5)=0$",
            r"$\{0 ; 1\}$",
            r"$\{-1{,}5 ; 0\}$",
            r"$\{-1 ; 1{,}5\}$",
        ],
        "correct_answer": r"$\{1 ; 1{,}5\}$ — Vérification interne : $f(1)=0$ et $f(1,5)=0$",
        "explanation": (
            "<think>Vérifions le discriminant Delta = 25 - 24 = 1.</think>\n"
            "Passe 1 (Méthode directe) : $\\Delta = 25 - 24 = 1$.\n"
            "Passe 2 (Vérification par une 2e méthode) : on teste $x = 1$ et $x = 1,5$.\n"
            "Conclusion : Les racines sont $x_1 = 1$ et $x_2 = 1,5$ car le discriminant vaut $1$."
        ),
    }
    sanitized = sanitize_quiz_question_dict(raw_q)
    assert "<think>" not in sanitized["stem"]
    assert "Vérification interne" not in sanitized["correct_answer"]
    assert sanitized["correct_answer"] in sanitized["choices"]
    assert "Passe 1" not in sanitized["explanation"]
    assert "Passe 2" not in sanitized["explanation"]
    assert "racines sont" in sanitized["explanation"]


def test_quiz_prompt_has_single_silent_verification_rule_and_no_exercise_fields() -> None:
    prompt = build_quiz_generation_prompt(
        subject_name="Mathématiques",
        theme_title="Fonctions",
        difficulty=DifficultyTier.MEDIUM,
        batch_size=5,
        native_language="fr",
        target_language=None,
        is_language_course=False,
        clean_context="Fonctions affines et second degré.",
        self_contained_rules="Questions autonomes.",
    )
    assert "PROTOCOLE DE TRIPLE VÉRIFICATION INTERNE POUR QCM" in prompt
    assert "verification_notes" not in prompt
    assert "solution_markdown" not in prompt
    assert prompt.count("PROTOCOLE DE TRIPLE") == 1


def test_json_utils_preserves_latex_control_prefixes() -> None:
    raw = (
        '{"expr": "$\\left]-\\infty ; 2\\right]$ et $\\forall x \\in \\mathbb{R}, '
        'x \\to +\\infty, \\tilde{x} \\neq 0, \\begin{cases} a \\end{cases}, \\boxed{1}, \\neg P$"}'
    )
    parsed = parse_llm_json_object(raw)
    expr = parsed["expr"]
    assert "\\right]" in expr
    assert "\\forall" in expr
    assert "\\to" in expr
    assert "\\tilde{x}" in expr
    assert "\\begin{cases}" in expr
    assert "\\boxed{1}" in expr
    assert "\\neg" in expr


def test_saved_quiz_sessions_are_retroactively_cleaned_on_read(tmp_path: Path) -> None:
    settings = Settings(
        _env_file=None,
        demo_mode=True,
        database_url=f"sqlite:///{tmp_path / 'quiz_retro.db'}",
        app_data_dir=tmp_path / "data",
        uploads_dir=tmp_path / "uploads",
        finance_data_dir=tmp_path / "finance",
        brain_data_dir=tmp_path / "brain",
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)

    with app.state.sessions() as db:
        user = User(username="bob", password_hash=hash_password("SecretPass123!"), is_admin=True)
        db.add(user)
        db.flush()
        subj = Subject(user_id=user.id, name="Mathématiques")
        db.add(subj)
        db.flush()
        theme = Theme(user_id=user.id, subject_id=subj.id, title="Fonctions")
        db.add(theme)
        db.flush()
        sess = PracticeSession(
            user_id=user.id,
            theme_id=theme.id,
            workshop_kind="quiz",
            difficulty_tier="medium",
            items_json=[
                {
                    "id": "b0-q1",
                    "stem": "<think>réflexion cachée</think>Quelle est la racine ?",
                    "choices": ["1 — Vérification interne : 1-1=0", "2", "3", "0"],
                    "correct_answer": "1 — Vérification interne : 1-1=0",
                    "explanation": "Passe 1 : calcul.\nConclusion : Car $1 - 1 = 0$.",
                }
            ],
        )
        db.add(sess)
        db.commit()
        theme_id = theme.id

    with TestClient(app) as client:
        login = client.post(
            "/api/auth/login",
            json={"username": "bob", "password": "SecretPass123!"},
            headers={"Origin": "http://localhost:3001"},
        )
        assert login.status_code == 200
        resp = client.get(f"/api/flashback/workshops/themes/{theme_id}/quiz/sessions")
        assert resp.status_code == 200
        data = resp.json()
        sessions = data["sessions"] if isinstance(data, dict) else data
        q = sessions[0]["questions"][0]
        assert "<think>" not in q["stem"]
        assert "Quelle est la racine" in q["stem"]
        assert q["correct_answer"] == "1"
        assert "0" in q["choices"]
        assert "1" in q["choices"]
        assert "Passe 1" not in q["explanation"]
        assert "$1 - 1 = 0$" in q["explanation"]

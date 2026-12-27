"""Tests du module central Mode Premium (`IA+`, `app.ai_tier`) et de la bascule Helium par défaut."""

from __future__ import annotations

from pathlib import Path

from app.ai_models_config import (
    get_task_model,
    get_task_reasoning,
    get_tier_model,
    get_tier_reasoning,
    reset_ai_models_config_cache,
    save_ai_models_config,
)
from app.ai_tier import (
    PREMIUM_GOOGLE_MODEL,
    STANDARD_GOOGLE_MODEL,
    apply_request_ai_effort,
    apply_request_ai_tier,
    get_request_ai_effort,
    get_request_ai_tier,
    is_premium_ai_tier,
    request_ai_tier_scope,
)
from app.config import Settings
from app.flashback.ai.clair_adapter import _vertex_fallback_models
from app.flashback.config_adapter import FlashbackSettingsAdapter


def test_default_settings_use_38_flash_chat_and_helium_reasoning() -> None:
    s = Settings(_env_file=None, demo_mode=True)
    assert s.default_model == "google/gemini-3.8-flash"
    assert s.blog_model == "google/gemini-3.8-flash"
    assert s.deep_search_plan_model == "google/gemini-helium"
    assert s.deep_search_audit_model == "google/gemini-helium"
    assert s.presentation_model == "google/gemini-helium"
    assert s.hermes_default_model == "google/gemini-helium"

    fb = FlashbackSettingsAdapter(s)
    assert fb.fast_lite_model == "google/gemini-3.8-flash"
    assert fb.standard_flash_model == "google/gemini-helium"
    assert fb.reasoning_pro_model == "google/gemini-helium"
    assert fb.chat_fast_model == "google/gemini-3.8-flash"
    assert fb.ocr_google_model == "google/gemini-3.8-flash"
    assert "neon" not in fb.stt_google_model.lower()


def test_ai_models_yaml_loads_and_hot_reloads(tmp_path: Path, monkeypatch) -> None:
    cfg = tmp_path / "ai_models.yaml"
    cfg.write_text(
        "tiers:\n  premium: google/gemini-4-argon\ntasks:\n  finance_slides: google/gemini-2.5-flash\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("CLAIR_AI_MODELS_CONFIG", str(cfg))
    reset_ai_models_config_cache()
    try:
        assert get_task_model("finance_slides") == "google/gemini-2.5-flash"
        assert get_tier_model("premium") == "google/gemini-4-argon"
        with request_ai_tier_scope("premium"):
            assert apply_request_ai_tier("google/gemini-3.8-flash") == "google/gemini-4-argon"

        # Modification à chaud sur disque
        cfg.write_text(
            "tiers:\n  premium: google/gemini-4-neon\ntasks:\n  finance_slides: google/gemini-helium\n",
            encoding="utf-8",
        )
        # Force un mtime différent
        st = cfg.stat()
        import os

        os.utime(cfg, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))
        assert get_task_model("finance_slides") == "google/gemini-helium"
        assert get_tier_model("premium") == "google/gemini-4-neon"
    finally:
        reset_ai_models_config_cache()


def test_flashback_fallback_chain_never_escalates_to_neon_or_carbon() -> None:
    for model in ("google/gemini-helium", "google/gemini-3.8-flash", "google/gemini-4-neon"):
        chain = _vertex_fallback_models(model)
        fallbacks = chain[1:]
        for fb in fallbacks:
            assert "neon" not in fb.lower(), f"Repli interdit vers Neon pour {model}: {chain}"
            assert "carbon" not in fb.lower(), f"Repli interdit vers Carbon pour {model}: {chain}"
            assert "argon" not in fb.lower(), f"Repli interdit vers Argon pour {model}: {chain}"
    assert _vertex_fallback_models("google/gemini-3.8-flash") == [
        "google/gemini-3.8-flash",
        "google/gemini-helium",
        "google/gemini-3.5-flash-lite",
    ]


def test_ai_tier_standard_leaves_helium_untouched() -> None:
    assert get_request_ai_tier() == ("standard", "")
    assert not is_premium_ai_tier()
    assert apply_request_ai_tier("google/gemini-helium") == "google/gemini-helium"
    assert apply_request_ai_tier("gemini-helium") == "gemini-helium"


def test_ai_tier_premium_promotes_helium_to_neon_by_default() -> None:
    with request_ai_tier_scope("premium"):
        assert is_premium_ai_tier()
        assert apply_request_ai_tier("google/gemini-helium") == PREMIUM_GOOGLE_MODEL
        assert apply_request_ai_tier("gemini-helium") == "gemini-4-neon"
        assert apply_request_ai_tier("google/gemini-4-hydrogen") == PREMIUM_GOOGLE_MODEL
        # Micro-tâches flash-lite et modèles non-Google restent intacts
        assert apply_request_ai_tier("google/gemini-3.5-flash-lite") == "google/gemini-3.5-flash-lite"
        assert apply_request_ai_tier("openai/gpt-4o-mini") == "openai/gpt-4o-mini"

    # Le contexte est proprement réinitialisé après sortie
    assert not is_premium_ai_tier()
    assert apply_request_ai_tier("google/gemini-helium") == "google/gemini-helium"


def test_ai_tier_allows_explicit_google_model_and_rejects_unlisted_models() -> None:
    with request_ai_tier_scope("premium", "google/gemini-4-argon"):
        assert apply_request_ai_tier("google/gemini-helium") == "google/gemini-4-argon"

    with request_ai_tier_scope(None, "gemini-2.5-pro"):
        assert is_premium_ai_tier()
        assert apply_request_ai_tier("google/gemini-helium") == "google/gemini-2.5-pro"

    # Modèle hors allowlist : ignoré en mode standard, repli sur Neon si tier=premium
    with request_ai_tier_scope(None, "openai/gpt-5-evil"):
        assert not is_premium_ai_tier()
        assert apply_request_ai_tier("google/gemini-helium") == "google/gemini-helium"

    with request_ai_tier_scope("premium", "../secret-model"):
        assert is_premium_ai_tier()
        assert apply_request_ai_tier("google/gemini-helium") == PREMIUM_GOOGLE_MODEL


def test_ai_tier_and_admin_config_reasoning_effort(tmp_path: Path, monkeypatch) -> None:
    cfg = tmp_path / "ai_models.yaml"
    cfg.write_text("tiers:\n  premium: google/gemini-4-neon\n", encoding="utf-8")
    monkeypatch.setenv("CLAIR_AI_MODELS_CONFIG", str(cfg))
    reset_ai_models_config_cache()
    try:
        saved = save_ai_models_config(
            tier_reasoning={"premium": "high", "standard": "low"},
            task_reasoning={"chat_default": "minimal", "finance_strategist": "high"},
        )
        assert saved["tier_reasoning"]["premium"] == "high"
        assert get_tier_reasoning("standard") == "low"
        assert get_task_reasoning("chat_default") == "minimal"
        assert get_task_reasoning("finance_strategist") == "high"

        # En-tête X-Clair-Ai-Effort explicite sur un modèle Google
        with request_ai_tier_scope("standard", None, "medium"):
            assert get_request_ai_effort() == "medium"
            out = apply_request_ai_effort({"model": "google/gemini-3.8-flash", "messages": []})
            assert out["reasoning_effort"] == "medium"
            # Ne touche pas aux modèles sans réflexion (flash-lite, non-Google)
            flash_lite = apply_request_ai_effort({"model": "google/gemini-3.5-flash-lite", "messages": []})
            assert "reasoning_effort" not in flash_lite
            non_google = apply_request_ai_effort({"model": "openai/gpt-4o-mini", "messages": []})
            assert "reasoning_effort" not in non_google

        # Mode premium applique le niveau de réflexion du palier premium si non précisé
        with request_ai_tier_scope("premium"):
            out_prem = apply_request_ai_effort({"model": "google/gemini-4-neon", "messages": []})
            assert out_prem["reasoning_effort"] == "high"

        # En mode standard, `task_reasoning` de ai_models.yaml est appliqué automatiquement par tâche
        from app.ai_usage import usage_context

        with usage_context(component="chat", operation="conversations/messages"):
            out_chat = apply_request_ai_effort({"model": "google/gemini-3.8-flash", "messages": []})
            assert out_chat["reasoning_effort"] == "minimal"
        with usage_context(component="finance", operation="finance/portfolio/strategist"):
            out_fin = apply_request_ai_effort({"model": "google/gemini-helium", "messages": []})
            assert out_fin["reasoning_effort"] == "high"
    finally:
        reset_ai_models_config_cache()

import pytest
from starlette.testclient import TestClient

from app.config import Settings
from app.base_prompt import BASE_USER_PROMPT
from app.context import SYSTEM_PROMPT, build_context
from app.main import create_app
from app.models import User
from app.providers import prepare_messages_for_caching
from app.serializers import user_json


def test_prepare_messages_for_caching_injects_ephemeral_cache_control():
    messages = [
        {"role": "system", "content": "You are a helpful assistant."},
        {"role": "user", "content": "Hello!"},
    ]

    # OpenRouter endpoint
    cached_or = prepare_messages_for_caching(
        messages,
        model="openai/gpt-4o",
        base_url="https://openrouter.ai/api/v1",
        enable_cache=True,
    )
    assert cached_or[0]["role"] == "system"
    assert isinstance(cached_or[0]["content"], list)
    assert cached_or[0]["content"][0]["type"] == "text"
    assert cached_or[0]["content"][0]["text"] == "You are a helpful assistant."
    assert cached_or[0]["content"][0]["cache_control"] == {"type": "ephemeral"}
    assert cached_or[1]["content"] == "Hello!"

    # Claude direct model
    cached_claude = prepare_messages_for_caching(
        messages,
        model="anthropic/claude-3.5-sonnet",
        base_url="https://api.anthropic.com/v1",
        enable_cache=True,
    )
    assert cached_claude[0]["content"][0]["cache_control"] == {"type": "ephemeral"}

    # Disabled cache
    uncached = prepare_messages_for_caching(
        messages,
        model="anthropic/claude-3.5-sonnet",
        base_url="https://openrouter.ai/api/v1",
        enable_cache=False,
    )
    assert isinstance(uncached[0]["content"], str)
    assert "cache_control" not in uncached[0]


def test_prepare_messages_for_caching_handles_multi_turn_history():
    messages = [
        {"role": "system", "content": "System prompt"},
        {"role": "user", "content": "Question 1"},
        {"role": "assistant", "content": "Answer 1"},
        {"role": "user", "content": "Question 2"},
    ]

    cached = prepare_messages_for_caching(
        messages,
        model="anthropic/claude-3.5-sonnet",
        base_url="https://openrouter.ai/api/v1",
        enable_cache=True,
    )
    # Breakpoint 1 on system prompt
    assert cached[0]["content"][0]["cache_control"] == {"type": "ephemeral"}
    # Breakpoint 2 on penultimate turn (Answer 1)
    assert cached[2]["role"] == "assistant"
    assert isinstance(cached[2]["content"], list)
    assert cached[2]["content"][0]["text"] == "Answer 1"
    assert cached[2]["content"][0]["cache_control"] == {"type": "ephemeral"}
    # Latest turn remains uncached
    assert cached[3]["role"] == "user"
    assert cached[3]["content"] == "Question 2"


def test_build_context_with_user_system_prompt():
    settings = Settings(_env_file=None, max_context_chars=20000)
    custom_prompt = "Sois toujours direct, réponds en minuscules."
    context = build_context(
        settings,
        summary="",
        memories=[],
        messages=[{"role": "user", "content": "Bonjour"}],
        sources=[],
        vision=False,
        user_system_prompt=custom_prompt,
    )
    assert context[0]["role"] == "system"
    assert custom_prompt in context[0]["content"]
    assert SYSTEM_PROMPT in context[0]["content"]

    # When passing BASE_USER_PROMPT as resolved by messages router / serializers
    base_context = build_context(
        settings,
        summary="",
        memories=[],
        messages=[{"role": "user", "content": "Bonjour"}],
        sources=[],
        vision=False,
        user_system_prompt=BASE_USER_PROMPT,
    )
    assert BASE_USER_PROMPT in base_context[0]["content"]
    assert "chaleureux, curieux et naturel" in base_context[0]["content"]


def test_user_json_serialization_includes_settings():
    user = User(
        username="alice",
        password_hash="hash",
        system_prompt="Mon prompt custom",
        prompt_cache_enabled=True,
        default_voice="Kore",
    )
    serialized = user_json(user)
    assert serialized["username"] == "alice"
    assert serialized["system_prompt"] == "Mon prompt custom"
    assert serialized["prompt_cache_enabled"] is True
    assert serialized["default_voice"] == "Kore"
    assert serialized["disabled_modules"] == []

    user_with_disabled = User(
        username="bob",
        password_hash="hash",
        disabled_modules=["hermes", "finance", "finance", "inconnu"],
    )
    assert user_json(user_with_disabled)["disabled_modules"] == ["finance", "hermes"]


def test_settings_api_get_and_patch(tmp_path):
    database_url = f"sqlite:///{tmp_path / 'settings_test.db'}"
    settings = Settings(_env_file=None, app_data_dir=tmp_path, database_url=database_url, demo_mode=True)
    app = create_app(settings)
    origin = settings.origins[0]

    from app.auth import hash_password
    from app.models import Base

    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        user = User(
            username="testadmin",
            password_hash=hash_password("adminpassword123"),
            is_admin=True,
            active=True,
            system_prompt="Initial prompt",
            prompt_cache_enabled=True,
        )
        db.add(user)
        db.commit()

    with TestClient(app, base_url=origin, headers={"Origin": origin}) as client:
        login_res = client.post("/api/auth/login", json={"username": "testadmin", "password": "adminpassword123"})
        assert login_res.status_code == 200
        assert login_res.json()["default_voice"] is None

        # GET /api/settings
        res = client.get("/api/settings")
        assert res.status_code == 200
        data = res.json()
        assert data["system_prompt"] == "Initial prompt"
        assert data["prompt_cache_enabled"] is True
        assert data["default_voice"] == "Aoede"
        assert len(data["prompt_presets"]) >= 4

        # PATCH /api/settings with valid default_voice
        patch_res = client.patch(
            "/api/settings",
            json={
                "system_prompt": "Nouveau prompt général : réponds en français et concis.",
                "prompt_cache_enabled": False,
                "default_voice": "Sulafat",
            },
        )
        assert patch_res.status_code == 200
        updated = patch_res.json()
        assert updated["system_prompt"] == "Nouveau prompt général : réponds en français et concis."
        assert updated["prompt_cache_enabled"] is False
        assert updated["default_voice"] == "Sulafat"

        # Verify GET reflects update
        verify_res = client.get("/api/settings")
        assert verify_res.json()["system_prompt"] == "Nouveau prompt général : réponds en français et concis."
        assert verify_res.json()["prompt_cache_enabled"] is False
        assert verify_res.json()["default_voice"] == "Sulafat"

        # Invalid voice is rejected
        bad_voice_res = client.patch("/api/settings", json={"default_voice": "VoixInexistante"})
        assert bad_voice_res.status_code == 400

        # Empty string resets to server default
        reset_voice_res = client.patch("/api/settings", json={"default_voice": ""})
        assert reset_voice_res.status_code == 200
        assert reset_voice_res.json()["default_voice"] == "Aoede"


def test_settings_llm_timeout_seconds_default_and_bounds():
    default_settings = Settings(_env_file=None)
    assert default_settings.llm_timeout_seconds == 480

    custom_settings = Settings(_env_file=None, llm_timeout_seconds=600)
    assert custom_settings.llm_timeout_seconds == 600

    with pytest.raises(ValueError, match="LLM_TIMEOUT_SECONDS"):
        Settings(_env_file=None, llm_timeout_seconds=29)

    with pytest.raises(ValueError, match="LLM_TIMEOUT_SECONDS"):
        Settings(_env_file=None, llm_timeout_seconds=1801)


def test_settings_disabled_modules_per_user_and_validation(tmp_path):
    database_url = f"sqlite:///{tmp_path / 'modules_test.db'}"
    settings = Settings(_env_file=None, app_data_dir=tmp_path, database_url=database_url, demo_mode=True)
    app = create_app(settings)
    origin = settings.origins[0]

    from app.auth import hash_password
    from app.models import Base

    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        db.add(User(username="ado", password_hash=hash_password("adopassword123"), is_admin=False, active=True))
        db.add(User(username="parent", password_hash=hash_password("parentpass123"), is_admin=True, active=True))
        db.commit()

    with TestClient(app, base_url=origin, headers={"Origin": origin}) as ado_client:
        assert ado_client.post("/api/auth/login", json={"username": "ado", "password": "adopassword123"}).status_code == 200
        assert ado_client.get("/api/settings").json()["disabled_modules"] == []

        # Rejet 400 sur module inconnu
        bad = ado_client.patch("/api/settings", json={"disabled_modules": ["finance", "module_inconnu"]})
        assert bad.status_code == 400

        # Mise à jour valide avec doublons et ordre quelconque -> dédupliqué & ordonné canoniquement
        upd = ado_client.patch("/api/settings", json={"disabled_modules": ["hermes", "finance", "finance"]})
        assert upd.status_code == 200
        assert upd.json()["disabled_modules"] == ["finance", "hermes"]

        # Reflété dans GET /api/auth/session et conservé si omis dans un autre PATCH
        assert ado_client.get("/api/auth/session").json()["disabled_modules"] == ["finance", "hermes"]
        other_patch = ado_client.patch("/api/settings", json={"prompt_cache_enabled": False})
        assert other_patch.status_code == 200
        assert other_patch.json()["disabled_modules"] == ["finance", "hermes"]

    # Isolation stricte : le compte parent garde tous les modules actifs
    with TestClient(app, base_url=origin, headers={"Origin": origin}) as parent_client:
        login_p = parent_client.post("/api/auth/login", json={"username": "parent", "password": "parentpass123"})
        assert login_p.status_code == 200
        assert login_p.json()["disabled_modules"] == []
        assert parent_client.get("/api/settings").json()["disabled_modules"] == []


def test_alembic_0051_disabled_modules_roundtrip(tmp_path):
    import importlib
    from alembic.operations import Operations
    from alembic.runtime.migration import MigrationContext
    from sqlalchemy import create_engine, inspect

    mig_0051 = importlib.import_module("migrations.versions.0051_add_user_disabled_modules")
    assert mig_0051.revision == "0051_add_user_disabled_modules"
    assert mig_0051.down_revision == "0050_add_flashback_learning_studio"

    db_path = tmp_path / "mig_0051.db"
    engine = create_engine(f"sqlite:///{db_path}")
    with engine.begin() as conn:
        conn.exec_driver_sql("CREATE TABLE users (id VARCHAR(36) PRIMARY KEY, username VARCHAR(48) UNIQUE NOT NULL)")

    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            mig_0051.upgrade()
    assert "disabled_modules" in {c["name"] for c in inspect(engine).get_columns("users")}

    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            mig_0051.downgrade()
    assert "disabled_modules" not in {c["name"] for c in inspect(engine).get_columns("users")}

    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            mig_0051.upgrade()
    assert "disabled_modules" in {c["name"] for c in inspect(engine).get_columns("users")}
    engine.dispose()

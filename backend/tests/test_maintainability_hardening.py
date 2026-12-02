"""Tests de régression pour le durcissement runtime Lot 2 (T2a + T2b)."""

from __future__ import annotations

import asyncio
from pathlib import Path

import pytest

from app import finance_funds, finance_warehouse, hermes_leases, model_profiles, openrouter, providers
from app.google_cloud import ProviderError
from app.routers import hermes_mcp


def test_provider_fallback_errors_do_not_mask_programming_bugs() -> None:
    assert TypeError not in providers._PROVIDER_FALLBACK_ERRORS
    assert KeyError not in providers._PROVIDER_FALLBACK_ERRORS
    assert IndexError not in providers._PROVIDER_FALLBACK_ERRORS
    assert ProviderError in providers._PROVIDER_FALLBACK_ERRORS


@pytest.mark.parametrize(
    "payload",
    [
        None,
        [],
        {},
        {"choices": []},
        {"choices": [{}]},
        {"choices": [{"message": {}}]},
        {"choices": [{"message": {"content": 123}}]},
    ],
)
def test_extract_choice_content_rejects_malformed_payloads_with_provider_error(payload: object) -> None:
    with pytest.raises(ProviderError):
        providers._extract_choice_content(payload)


def test_extract_choice_content_returns_valid_string() -> None:
    assert providers._extract_choice_content({"choices": [{"message": {"content": "ok"}}]}) == "ok"


def test_hermes_leases_bounded_and_reexported(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(hermes_leases, "_MAX_ACTIVE_LEASES", 3)
    monkeypatch.setattr(hermes_leases, "_ACTIVE_LEASES", {})
    assert hermes_mcp.register_gateway_mission_lease is hermes_leases.register_gateway_mission_lease

    for i in range(5):
        hermes_leases.register_gateway_mission_lease(f"sess-{i}", f"user-{i}", set())

    assert len(hermes_leases._ACTIVE_LEASES) <= 3
    assert "sess-4" in hermes_leases._ACTIVE_LEASES


def test_openrouter_model_params_cache_is_bounded(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(openrouter, "_MAX_MODEL_PARAMS_CACHE", 4)
    monkeypatch.setattr(openrouter, "_MODEL_PARAMS_CACHE", {})

    for i in range(10):
        openrouter._set_model_params_cache(f"model-{i}", 1000.0 + i, ["temperature"])

    assert len(openrouter._MODEL_PARAMS_CACHE) == 4
    assert "model-9" in openrouter._MODEL_PARAMS_CACHE


def test_model_profiles_disk_cache_is_bounded(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(model_profiles, "_MAX_DISK_CACHE_MEM", 3)
    monkeypatch.setattr(model_profiles, "_DISK_CACHE_MEM", {})

    for i in range(6):
        model_profiles._put_disk_cache_mem(f"path-{i}", i, {"m": {"summary_fr": "ok"}})

    assert len(model_profiles._DISK_CACHE_MEM) == 3
    assert "path-5" in model_profiles._DISK_CACHE_MEM


def test_daily_sync_lock_is_scoped_per_event_loop() -> None:
    async def acquire_lock() -> asyncio.Lock:
        lock = finance_funds._get_daily_sync_lock()
        async with lock:
            assert lock.locked()
        return lock

    lock_a = asyncio.run(acquire_lock())
    lock_b = asyncio.run(acquire_lock())
    assert lock_a is not lock_b


def test_warehouse_init_and_checkpoint_close_cleanly(tmp_path: Path) -> None:
    db_path = tmp_path / "finance_warehouse.db"
    finance_warehouse.init_warehouse(db_path)
    res = finance_warehouse.checkpoint_warehouse(db_path)
    assert res["exists"] is True
    assert res["checkpointed"] is True

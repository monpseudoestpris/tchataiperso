"""Dépendances FastAPI communes à tous les routeurs `/api/flashback/*`."""

from __future__ import annotations

from dataclasses import dataclass

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from ..deps import current_user as clair_current_user
from ..models import User
from .ai import MistralOcrSttAdapter, VertexGenAiAdapter
from .config_adapter import FlashbackSettingsAdapter, get_fb_settings
from .db_compat import FlashbackDbAdapter, get_fb_db_adapter, get_fb_db_session
from .legacy_clair_migrator import ensure_legacy_courses_migrated_once
from .models import FbStudentProfile
from .vault import RawVault


@dataclass(frozen=True)
class CurrentUser:
    id: str
    email: str
    username: str
    is_admin: bool
    family_group_id: str | None


def get_fb_raw_vault(
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
) -> RawVault:
    return RawVault(settings.raw_vault_dir, max_upload_bytes=settings.max_upload_bytes)


def get_fb_vertex(
    request: Request,
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
) -> VertexGenAiAdapter:
    override: VertexGenAiAdapter | None = getattr(request.app.state, "fb_vertex_adapter", None)
    if override is not None:
        return override
    legacy_override: VertexGenAiAdapter | None = getattr(request.app.state, "vertex_adapter", None)
    if legacy_override is not None:
        return legacy_override
    return VertexGenAiAdapter(settings)


def get_fb_mistral(
    request: Request,
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
) -> MistralOcrSttAdapter:
    override: MistralOcrSttAdapter | None = getattr(request.app.state, "fb_mistral_adapter", None)
    if override is not None:
        return override
    return MistralOcrSttAdapter(settings)


def require_current_user(
    request: Request,
    user: User = Depends(clair_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db_adapter: FlashbackDbAdapter = Depends(get_fb_db_adapter),
) -> CurrentUser:
    """Authentifie via le cookie de session monClair et assure l'initialisation profil + migration idempotente."""
    raw_vault = RawVault(settings.raw_vault_dir, max_upload_bytes=settings.max_upload_bytes)
    with db_adapter.session_scope() as s:
        profile = s.get(FbStudentProfile, user.id)
        if profile is None:
            s.add(
                FbStudentProfile(
                    user_id=user.id,
                    display_name=user.username[:120],
                    native_language="fr",
                )
            )
            s.flush()
        ensure_legacy_courses_migrated_once(s, user_id=user.id, raw_vault=raw_vault)

    pseudo_email = f"{user.username}@clair.local" if "@" not in user.username else user.username
    return CurrentUser(
        id=user.id,
        email=pseudo_email,
        username=user.username,
        is_admin=bool(user.is_admin),
        family_group_id=user.family_group_id,
    )


__all__ = [
    "CurrentUser",
    "FlashbackDbAdapter",
    "FlashbackSettingsAdapter",
    "get_fb_db_adapter",
    "get_fb_db_session",
    "get_fb_mistral",
    "get_fb_raw_vault",
    "get_fb_settings",
    "get_fb_vertex",
    "require_current_user",
]

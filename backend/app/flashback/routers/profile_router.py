"""Routeur `/api/flashback` pour l'identité session monClair (`GET /auth/me`) et le profil élève (`GET/PUT /profile`)."""

from __future__ import annotations

from datetime import datetime
import html
import re

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy.orm import Session

from app.flashback.deps import CurrentUser, get_fb_db_session, require_current_user
from app.flashback.models import FbStudentProfile, utc_now

router = APIRouter(prefix="/api/flashback", tags=["flashback-profile"])

_LANG_CODE_RE = re.compile(r"^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$")
_CONTROL_OR_TAG_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f<>]")


def _clean_safe_text(value: str, *, max_len: int) -> str:
    cleaned = _CONTROL_OR_TAG_RE.sub("", value).strip()
    if len(cleaned) > max_len:
        raise ValueError(f"Champ trop long (maximum {max_len} caractères).")
    return cleaned


def _clean_tag_list(
    items: list[str], *, max_items: int = 20, item_max_len: int = 60
) -> list[str]:
    if len(items) > max_items:
        raise ValueError(f"Maximum {max_items} éléments autorisés.")
    deduped: list[str] = []
    seen: set[str] = set()
    for raw in items:
        item = _clean_safe_text(raw, max_len=item_max_len)
        if not item:
            continue
        lowered = item.casefold()
        if lowered not in seen:
            seen.add(lowered)
            deduped.append(item)
    return deduped


class UserProfileUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    display_name: str = Field(default="", max_length=120)
    native_language: str = Field(default="fr", min_length=2, max_length=16)
    hobbies: list[str] = Field(default_factory=list)
    interests: list[str] = Field(default_factory=list)
    tastes: str = Field(default="", max_length=500)

    @field_validator("display_name")
    @classmethod
    def _clean_display_name(cls, value: str) -> str:
        return _clean_safe_text(value, max_len=120)

    @field_validator("native_language")
    @classmethod
    def _validate_lang(cls, value: str) -> str:
        normalized = value.strip()
        if not _LANG_CODE_RE.match(normalized):
            raise ValueError("Code de langue invalide (ex. 'fr', 'en', 'es', 'ja').")
        return normalized

    @field_validator("hobbies", "interests")
    @classmethod
    def _validate_lists(cls, value: list[str]) -> list[str]:
        return _clean_tag_list(value)

    @field_validator("tastes")
    @classmethod
    def _clean_tastes(cls, value: str) -> str:
        return _clean_safe_text(value, max_len=500)


class UserProfileResponse(BaseModel):
    user_id: str
    display_name: str
    native_language: str
    hobbies: list[str]
    interests: list[str]
    tastes: str
    updated_at: datetime


class FlashbackMeResponse(BaseModel):
    id: str
    email: str
    username: str
    is_admin: bool
    family_group_id: str | None
    profile: UserProfileResponse


def format_isolated_profile_for_prompt(profile: UserProfileResponse) -> str:
    """Encapsule le profil élève dans une balise de données échappée contre l'injection de prompt."""
    hobbies_txt = ", ".join(html.escape(x) for x in profile.hobbies) or "aucun renseigné"
    interests_txt = ", ".join(html.escape(x) for x in profile.interests) or "aucun renseigné"
    tastes_txt = html.escape(profile.tastes) or "aucun renseigné"
    lang_txt = html.escape(profile.native_language)
    return (
        "<student_profile_data>\n"
        f"  <native_language>{lang_txt}</native_language>\n"
        f"  <hobbies>{hobbies_txt}</hobbies>\n"
        f"  <interests>{interests_txt}</interests>\n"
        f"  <tastes>{tastes_txt}</tastes>\n"
        "</student_profile_data>"
    )


def _serialize_profile(profile: FbStudentProfile) -> UserProfileResponse:
    return UserProfileResponse(
        user_id=profile.user_id,
        display_name=profile.display_name,
        native_language=profile.native_language,
        hobbies=list(profile.hobbies or []),
        interests=list(profile.interests or []),
        tastes=profile.tastes,
        updated_at=profile.updated_at,
    )


def _ensure_student_profile(
    db: Session, *, user_id: str, fallback_display_name: str = ""
) -> FbStudentProfile:
    profile = db.get(FbStudentProfile, user_id)
    if profile is None:
        profile = FbStudentProfile(
            user_id=user_id,
            display_name=fallback_display_name[:120],
            native_language="fr",
            hobbies=[],
            interests=[],
            tastes="",
        )
        db.add(profile)
        db.flush()
    return profile


@router.get("/auth/me", response_model=FlashbackMeResponse)
def get_flashback_current_user(
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> FlashbackMeResponse:
    profile = _ensure_student_profile(
        db,
        user_id=current_user.id,
        fallback_display_name=current_user.username,
    )
    return FlashbackMeResponse(
        id=current_user.id,
        email=current_user.email,
        username=current_user.username,
        is_admin=current_user.is_admin,
        family_group_id=current_user.family_group_id,
        profile=_serialize_profile(profile),
    )


@router.get("/profile", response_model=UserProfileResponse)
def read_own_student_profile(
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> UserProfileResponse:
    profile = _ensure_student_profile(
        db,
        user_id=current_user.id,
        fallback_display_name=current_user.username,
    )
    return _serialize_profile(profile)


@router.put("/profile", response_model=UserProfileResponse)
def update_own_student_profile(
    payload: UserProfileUpdateRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> UserProfileResponse:
    profile = _ensure_student_profile(
        db,
        user_id=current_user.id,
        fallback_display_name=current_user.username,
    )
    profile.display_name = payload.display_name
    profile.native_language = payload.native_language
    profile.hobbies = payload.hobbies
    profile.interests = payload.interests
    profile.tastes = payload.tastes
    profile.updated_at = utc_now()
    db.flush()
    return _serialize_profile(profile)

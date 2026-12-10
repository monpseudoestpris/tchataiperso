from datetime import timedelta
from time import monotonic
from typing import Any

from fastapi import APIRouter, Body, Depends, HTTPException, Request, Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from ..auth import hash_password, new_token, resolve_cookie_secure, token_digest, verify_password
from ..config import Settings
from ..deps import current_user, get_sessions, get_settings
from ..models import AuthSession, FamilyGroup, User, now
from ..schemas import (
    CreateFamilyGroup,
    CreateFamilyMember,
    FamilyGroupResponse,
    FamilyMemberItem,
    LinkFamilyMember,
    UpdateFamilyGroup,
)
from ..serializers import user_json

router = APIRouter(tags=["family"])


MAX_FAMILY_MEMBERS = 12


def _require_family_manager(db_user: User, family: FamilyGroup) -> None:
    if not (db_user.is_admin or family.created_by_user_id == db_user.id):
        raise HTTPException(
            403,
            "Seul le créateur du foyer ou un administrateur peut modifier le groupe familial.",
        )


def _check_and_record_family_auth_failure(
    request: Request,
    bucket_key: str,
    *,
    clear: bool = False,
) -> None:
    if not hasattr(request.app.state, "login_failures"):
        request.app.state.login_failures = {}
    login_failures: dict[str, tuple[int, float]] = request.app.state.login_failures
    now_mono = monotonic()
    if len(login_failures) > 1024:
        for k, (_, started_at) in list(login_failures.items()):
            if now_mono - started_at >= 60:
                login_failures.pop(k, None)
    if clear:
        login_failures.pop(bucket_key, None)
        return
    attempts, window_start = login_failures.get(bucket_key, (0, now_mono))
    if now_mono - window_start >= 60:
        attempts, window_start = 0, now_mono
    if attempts >= 8:
        raise HTTPException(429, "Trop de tentatives. Réessayez dans une minute.")


def _increment_family_auth_failure(request: Request, bucket_key: str) -> None:
    login_failures: dict[str, tuple[int, float]] = request.app.state.login_failures
    now_mono = monotonic()
    attempts, window_start = login_failures.get(bucket_key, (0, now_mono))
    if now_mono - window_start >= 60:
        attempts, window_start = 0, now_mono
    login_failures[bucket_key] = (attempts + 1, window_start)


def _build_family_response(family: FamilyGroup | None, current_user_id: str, db: Session) -> dict:
    if not family:
        return {"id": None, "name": None, "members": []}
    members = db.scalars(
        select(User).where(User.family_group_id == family.id, User.active.is_(True)).order_by(User.username)
    ).all()
    return {
        "id": family.id,
        "name": family.name,
        "members": [
            {
                "id": member.id,
                "username": member.username,
                "is_admin": member.is_admin,
                "active": member.active,
                "is_current": member.id == current_user_id,
            }
            for member in members
        ],
    }


@router.get("/api/family", response_model=FamilyGroupResponse)
def get_family(
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        family = db.get(FamilyGroup, user.family_group_id) if user.family_group_id else None
        return _build_family_response(family, user.id, db)


@router.post("/api/family", response_model=FamilyGroupResponse)
def create_or_update_family(
    body: CreateFamilyGroup,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    name = body.name.strip()
    if not name:
        raise HTTPException(400, "Le nom du groupe familial ne peut pas être vide.")
    with sessions() as db:
        db_user = db.get(User, user.id)
        if not db_user:
            raise HTTPException(404, "Utilisateur introuvable.")

        if db_user.family_group_id:
            family = db.get(FamilyGroup, db_user.family_group_id)
            if family:
                _require_family_manager(db_user, family)
                family.name = name
                db.commit()
                return _build_family_response(family, user.id, db)

        family = FamilyGroup(name=name, created_by_user_id=db_user.id)
        db.add(family)
        db.flush()
        db_user.family_group_id = family.id
        db.commit()
        return _build_family_response(family, user.id, db)


@router.patch("/api/family", response_model=FamilyGroupResponse)
def update_family(
    body: UpdateFamilyGroup,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    name = body.name.strip()
    if not name:
        raise HTTPException(400, "Le nom du groupe familial ne peut pas être vide.")
    with sessions() as db:
        db_user = db.get(User, user.id)
        if not db_user or not db_user.family_group_id:
            raise HTTPException(404, "Vous n'appartenez à aucun groupe familial.")
        family = db.get(FamilyGroup, db_user.family_group_id)
        if not family:
            raise HTTPException(404, "Groupe familial introuvable.")
        _require_family_manager(db_user, family)
        family.name = name
        db.commit()
        return _build_family_response(family, user.id, db)


@router.post("/api/family/members", response_model=FamilyGroupResponse, status_code=201)
def create_family_member(
    body: CreateFamilyMember,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        db_user = db.get(User, user.id)
        if not db_user:
            raise HTTPException(404, "Utilisateur introuvable.")
        if not db_user.is_admin:
            raise HTTPException(403, "Seul un administrateur peut créer directement un nouveau compte membre.")

        # Vérifier si l'identifiant est déjà pris
        existing = db.scalar(select(User).where(User.username == body.username))
        if existing:
            raise HTTPException(409, f"L'identifiant « {body.username} » est déjà utilisé.")

        # S'assurer que l'utilisateur courant a un groupe familial
        if not db_user.family_group_id:
            family = FamilyGroup(name=f"Famille {db_user.username}", created_by_user_id=db_user.id)
            db.add(family)
            db.flush()
            db_user.family_group_id = family.id
        else:
            family = db.get(FamilyGroup, db_user.family_group_id)
            if not family:
                family = FamilyGroup(name=f"Famille {db_user.username}", created_by_user_id=db_user.id)
                db.add(family)
                db.flush()
                db_user.family_group_id = family.id
            else:
                _require_family_manager(db_user, family)

        member_count = db.scalar(select(func.count()).select_from(User).where(User.family_group_id == family.id)) or 0
        if member_count >= MAX_FAMILY_MEMBERS:
            raise HTTPException(400, f"Nombre maximal de membres atteint ({MAX_FAMILY_MEMBERS}).")

        new_member = User(
            username=body.username,
            password_hash=hash_password(body.password),
            is_admin=False,
            active=True,
            family_group_id=family.id,
        )
        db.add(new_member)
        db.commit()
        return _build_family_response(family, user.id, db)


@router.post("/api/family/link", response_model=FamilyGroupResponse)
def link_existing_member(
    body: LinkFamilyMember,
    request: Request,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    bucket_key = f"family_link:{user.id}:{body.username.strip().lower()}"
    _check_and_record_family_auth_failure(request, bucket_key)

    with sessions() as db:
        db_user = db.get(User, user.id)
        if not db_user:
            raise HTTPException(404, "Utilisateur introuvable.")
        if db_user.family_group_id:
            existing_family = db.get(FamilyGroup, db_user.family_group_id)
            if existing_family:
                _require_family_manager(db_user, existing_family)

        target = db.scalar(select(User).where(User.username == body.username, User.active.is_(True)))
        if not target or not verify_password(body.password, target.password_hash):
            _increment_family_auth_failure(request, bucket_key)
            raise HTTPException(401, "Identifiant ou mot de passe incorrect.")
        _check_and_record_family_auth_failure(request, bucket_key, clear=True)

        if target.id == db_user.id:
            raise HTTPException(400, "Vous ne pouvez pas rattacher votre propre compte à lui-même.")
        if target.is_admin and not db_user.is_admin:
            raise HTTPException(403, "Seul un administrateur peut rattacher un compte administrateur.")

        # S'assurer que l'utilisateur courant a un groupe familial
        if not db_user.family_group_id:
            family = FamilyGroup(name=f"Famille {db_user.username}", created_by_user_id=db_user.id)
            db.add(family)
            db.flush()
            db_user.family_group_id = family.id
        else:
            family = db.get(FamilyGroup, db_user.family_group_id)
            if not family:
                family = FamilyGroup(name=f"Famille {db_user.username}", created_by_user_id=db_user.id)
                db.add(family)
                db.flush()
                db_user.family_group_id = family.id

        if target.family_group_id == family.id:
            raise HTTPException(400, f"« {target.username} » fait déjà partie de ce groupe familial.")
        if target.family_group_id is not None:
            raise HTTPException(409, f"« {target.username} » appartient déjà à un autre groupe familial.")

        member_count = db.scalar(select(func.count()).select_from(User).where(User.family_group_id == family.id)) or 0
        if member_count >= MAX_FAMILY_MEMBERS:
            raise HTTPException(400, f"Nombre maximal de membres atteint ({MAX_FAMILY_MEMBERS}).")

        target.family_group_id = family.id
        db.commit()
        return _build_family_response(family, user.id, db)


@router.delete("/api/family/members/{member_id}", response_model=FamilyGroupResponse)
def remove_family_member(
    member_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        db_user = db.get(User, user.id)
        if not db_user or not db_user.family_group_id:
            raise HTTPException(404, "Vous n'appartenez à aucun groupe familial.")

        family = db.get(FamilyGroup, db_user.family_group_id)
        if not family:
            raise HTTPException(404, "Groupe familial introuvable.")
        _require_family_manager(db_user, family)

        target = db.get(User, member_id)
        if not target or target.family_group_id != db_user.family_group_id:
            raise HTTPException(404, "Membre introuvable dans ce groupe familial.")
        if target.is_admin and not db_user.is_admin:
            raise HTTPException(403, "Impossible de détacher un administrateur depuis un compte standard.")

        target.family_group_id = None
        db.commit()
        return _build_family_response(family, user.id, db)


@router.post("/api/family/switch/{target_user_id}")
def switch_account(
    target_user_id: str,
    request: Request,
    response: Response,
    body: dict[str, Any] | None = Body(default=None),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        db_user = db.get(User, user.id)
        if not db_user or not db_user.family_group_id:
            raise HTTPException(403, "Vous ne faites partie d'aucun groupe familial.")

        target = db.get(User, target_user_id)
        if not target or not target.active or target.family_group_id != db_user.family_group_id:
            raise HTTPException(403, "Basculement non autorisé : cet utilisateur n'appartient pas à votre groupe familial.")

        if target.is_admin and not db_user.is_admin:
            raw_pwd = str((body or {}).get("password") or "")
            if not raw_pwd:
                raise HTTPException(
                    403,
                    "Mot de passe requis pour basculer vers un compte administrateur.",
                )
            bucket_key = f"family_switch:{db_user.id}:{target.id}"
            _check_and_record_family_auth_failure(request, bucket_key)
            if not verify_password(raw_pwd, target.password_hash):
                _increment_family_auth_failure(request, bucket_key)
                raise HTTPException(401, "Mot de passe administrateur incorrect.")
            _check_and_record_family_auth_failure(request, bucket_key, clear=True)

        prev_token = request.cookies.get(settings.session_cookie_name)
        if prev_token:
            prev_session = db.scalar(
                select(AuthSession).where(AuthSession.token_hash == token_digest(prev_token))
            )
            if prev_session and not prev_session.revoked_at:
                prev_session.revoked_at = now()

        token = new_token()
        expires_at = now() + timedelta(days=settings.session_days)
        db.add(AuthSession(user_id=target.id, token_hash=token_digest(token), expires_at=expires_at))
        db.commit()
        result = user_json(target)

    cookie_secure = resolve_cookie_secure(
        configured_secure=settings.session_cookie_secure,
        url_scheme=request.url.scheme,
        forwarded_proto_header=request.headers.get("x-forwarded-proto"),
    )
    response.set_cookie(
        settings.session_cookie_name,
        token,
        max_age=settings.session_days * 86400,
        httponly=True,
        secure=cookie_secure,
        samesite="lax",
        path="/",
    )
    return result


from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload

from app.api.dependencies import DatabaseSession, get_current_user
from app.core.config import settings
from app.core.security import (
    create_access_token,
    create_refresh_token,
    hash_password,
    hash_token,
    verify_password,
)
from app.models.audit_log import AuditLog
from app.models.auth_session import AuthSession
from app.models.department import Department
from app.models.enums import UserRole
from app.models.user import User
from app.schemas.auth import LoginRequest, RefreshRequest, TokenResponse, UserCreate, UserRead
from app.services.audit_service import record_audit

router = APIRouter(prefix="/auth", tags=["autenticación"])


def serialize_user(user: User) -> UserRead:
    return UserRead(
        id=str(user.id),
        full_name=user.full_name,
        email=user.email,
        department=user.department.slug,
        department_name=user.department.name,
        availability_status=user.availability_status,
        role=user.role.value,
        lunch_limit_minutes=user.lunch_limit_minutes,
        break_limit_minutes=user.break_limit_minutes,
        pause_started_at=user.pause_started_at,
    )


@router.post("/register", status_code=status.HTTP_201_CREATED, response_model=UserRead)
async def register(payload: UserCreate, db: DatabaseSession) -> UserRead:
    department = await db.scalar(select(Department).where(Department.slug == payload.department, Department.is_active.is_(True)))
    if department is None:
        raise HTTPException(status_code=404, detail="El departamento seleccionado no existe")

    user = User(
        full_name=payload.full_name,
        email=payload.email,
        password_hash=hash_password(payload.password),
        department_id=department.id,
    )
    db.add(user)
    try:
        await db.commit()
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(status_code=409, detail="Ya existe una cuenta con ese correo") from error

    await db.refresh(user)
    user.department = department
    record_audit(db, "user.registered", actor_user_id=user.id, target_type="user", target_id=str(user.id))
    await db.commit()
    return serialize_user(user)


@router.post("/login", response_model=TokenResponse)
async def login(payload: LoginRequest, db: DatabaseSession) -> TokenResponse:
    result = await db.execute(
        select(User).options(selectinload(User.department)).where(User.email == payload.email)
    )
    user = result.scalar_one_or_none()
    if user is None or not user.is_active or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Correo o contraseña incorrectos",
            headers={"WWW-Authenticate": "Bearer"},
        )
    refresh_token = create_refresh_token()
    auth_session = AuthSession(
        user_id=user.id,
        refresh_token_hash=hash_token(refresh_token),
        expires_at=datetime.now(UTC) + timedelta(days=settings.refresh_token_expire_days),
    )
    db.add(auth_session)
    await db.flush()
    record_audit(db, "auth.login", actor_user_id=user.id, target_type="auth_session", target_id=str(auth_session.id))
    await db.commit()
    return TokenResponse(
        access_token=create_access_token(str(user.id), str(auth_session.id)),
        refresh_token=refresh_token,
        user=serialize_user(user),
    )


@router.post("/refresh", response_model=TokenResponse)
async def refresh_tokens(payload: RefreshRequest, db: DatabaseSession) -> TokenResponse:
    auth_session = await db.scalar(
        select(AuthSession).where(AuthSession.refresh_token_hash == hash_token(payload.refresh_token))
    )
    if auth_session is None or auth_session.revoked_at is not None:
        raise HTTPException(status_code=401, detail="Refresh token inválido o revocado")
    if auth_session.expires_at.replace(tzinfo=UTC) <= datetime.now(UTC):
        auth_session.revoked_at = datetime.now(UTC)
        await db.commit()
        raise HTTPException(status_code=401, detail="La sesión expiró; inicia sesión nuevamente")

    user = await db.scalar(
        select(User).options(selectinload(User.department)).where(User.id == auth_session.user_id)
    )
    if user is None or not user.is_active:
        auth_session.revoked_at = datetime.now(UTC)
        await db.commit()
        raise HTTPException(status_code=401, detail="La cuenta no está activa")

    new_refresh_token = create_refresh_token()
    auth_session.refresh_token_hash = hash_token(new_refresh_token)
    auth_session.expires_at = datetime.now(UTC) + timedelta(days=settings.refresh_token_expire_days)
    await db.commit()
    return TokenResponse(
        access_token=create_access_token(str(user.id), str(auth_session.id)),
        refresh_token=new_refresh_token,
        user=serialize_user(user),
    )


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(
    db: DatabaseSession,
    user: User = Depends(get_current_user),
) -> None:
    return await revoke_user_sessions(db, user)


async def revoke_user_sessions(db: DatabaseSession, user: User) -> None:
    sessions = await db.scalars(
        select(AuthSession).where(AuthSession.user_id == user.id, AuthSession.revoked_at.is_(None))
    )
    now = datetime.now(UTC)
    for auth_session in sessions:
        auth_session.revoked_at = now
    record_audit(db, "auth.logout", actor_user_id=user.id, target_type="user", target_id=str(user.id))
    await db.commit()
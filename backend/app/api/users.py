from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.api.auth import serialize_user
from app.api.dependencies import DatabaseSession, get_current_user
from app.models.conversation import Conversation
from app.models.enums import AvailabilityStatus, ConversationStatus
from app.models.user import User
from app.models.direct_conversation import DirectConversation
from app.models.direct_message import DirectMessage
from app.schemas.auth import AvailabilityUpdate, UserRead
from app.services.audit_service import record_audit
from app.services.conversation_service import assign_next_queued

router = APIRouter(prefix="/users", tags=["usuarios"])


@router.get("/directory")
async def employee_directory(
    db: DatabaseSession,
    user: User = Depends(get_current_user),
) -> list[dict]:
    users = await db.scalars(
        select(User)
        .options(selectinload(User.department))
        .where(User.is_active.is_(True), User.id != user.id)
        .order_by(User.full_name)
    )
    return [{
        "id": str(employee.id),
        "full_name": employee.full_name,
        "email": employee.email,
        "department": employee.department.name,
        "role": employee.role.value,
        "availability_status": employee.availability_status.value,
    } for employee in users.all()]


@router.get("/me", response_model=UserRead)
async def read_current_user(user: User = Depends(get_current_user)) -> UserRead:
    return serialize_user(user)


@router.patch("/me/availability")
async def update_availability(
    payload: AvailabilityUpdate,
    db: DatabaseSession,
    user: User = Depends(get_current_user),
) -> dict[str, str | None]:
    if payload.status != AvailabilityStatus.BUSY:
        active_conversation = await db.scalar(
            select(Conversation.id).where(
                Conversation.agent_id == user.id,
                Conversation.status == ConversationStatus.ACTIVE,
            )
        )
        if active_conversation is not None:
            raise HTTPException(status_code=409, detail="Finaliza tu conversación activa antes de cambiar tu disponibilidad")

    previous_status = user.availability_status
    user.availability_status = payload.status
    if payload.status in {AvailabilityStatus.LUNCH, AvailabilityStatus.BREAK}:
        if previous_status != payload.status:
            user.pause_started_at = datetime.now(UTC)
    else:
        user.pause_started_at = None
    record_audit(
        db,
        "user.availability_changed",
        actor_user_id=user.id,
        target_type="user",
        target_id=str(user.id),
        details={"from": previous_status.value, "to": payload.status.value},
    )
    await db.commit()
    if payload.status == AvailabilityStatus.AVAILABLE:
        await assign_next_queued(db, user.department_id, preferred_agent_id=user.id)
        await db.refresh(user)
    return {
        "status": user.availability_status.value,
        "pause_started_at": user.pause_started_at.isoformat() if user.pause_started_at else None,
    }
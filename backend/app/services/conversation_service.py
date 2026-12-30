import hashlib
import secrets
import uuid
from datetime import UTC, datetime

from sqlalchemy import exists, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.audit_log import AuditLog
from app.models.conversation import Conversation
from app.models.conversation_assignment import ConversationAssignment
from app.models.department import Department
from app.models.enums import AvailabilityStatus, ConversationStatus, UserRole
from app.models.queue_request import QueueRequest
from app.models.user import User
from app.schemas.conversation import ConversationCreate
from app.services.audit_service import record_audit
from app.websockets.manager import manager


class DepartmentNotFoundError(Exception):
    pass


class NoAvailableAgentError(Exception):
    pass


async def create_conversation(
    db: AsyncSession,
    payload: ConversationCreate,
) -> tuple[Conversation | None, QueueRequest | None, str, int | None]:
    try:
        department = await db.scalar(select(Department).where(Department.slug == payload.department, Department.is_active.is_(True)))
        if department is None:
            raise DepartmentNotFoundError

        has_active_conversation = exists(
            select(Conversation.id).where(
                Conversation.agent_id == User.id,
                Conversation.status == ConversationStatus.ACTIVE,
            )
        )
        participant_token = secrets.token_urlsafe(32)
        agent = await find_available_agent(db, department.id)
        if agent is None:
            queue_request = QueueRequest(
                department_id=department.id,
                requester_name=payload.full_name,
                reason=payload.reason,
                participant_token_hash=hashlib.sha256(participant_token.encode()).hexdigest(),
            )
            db.add(queue_request)
            record_audit(db, "conversation.queued", target_type="queue_request", details={"department": department.slug})
            await db.commit()
            await db.refresh(queue_request)
            position = await queue_position(db, queue_request)
            assignment = await assign_next_queued(db, department.id)
            if assignment and assignment[0].id == queue_request.id:
                return assignment[1], queue_request, participant_token, position
            return None, queue_request, participant_token, position

        conversation = Conversation(
            department_id=department.id,
            agent_id=agent.id,
            requester_name=payload.full_name,
            reason=payload.reason,
            participant_token_hash=hashlib.sha256(participant_token.encode()).hexdigest(),
            status=ConversationStatus.ACTIVE,
            assigned_at=datetime.now(UTC),
        )
        agent.availability_status = AvailabilityStatus.BUSY
        db.add(conversation)
        await db.commit()
        await db.refresh(conversation)
        conversation.department = department
        conversation.agent = agent
        db.add(ConversationAssignment(conversation_id=conversation.id, agent_id=agent.id))
        record_audit(
            db,
            "conversation.started",
            actor_user_id=agent.id,
            target_type="conversation",
            target_id=str(conversation.id),
        )
        await db.commit()
        return conversation, None, participant_token, None
    except Exception:
        await db.rollback()
        raise


async def find_available_agent(
    db: AsyncSession,
    department_id: uuid.UUID,
    *,
    preferred_agent_id: uuid.UUID | None = None,
    excluded_agent_id: uuid.UUID | None = None,
) -> User | None:
    online_agent_ids = {uuid.UUID(agent_id) for agent_id in manager.online_agent_ids()}
    if not online_agent_ids:
        return None

    has_active_conversation = exists(
        select(Conversation.id).where(
            Conversation.agent_id == User.id,
            Conversation.status == ConversationStatus.ACTIVE,
        )
    )
    return await db.scalar(
        select(User)
        .options(selectinload(User.department))
        .where(
            User.department_id == department_id,
            User.department.has(Department.is_active.is_(True)),
            User.availability_status == AvailabilityStatus.AVAILABLE,
            User.role == UserRole.AGENT,
            User.is_active.is_(True),
            User.id.in_(online_agent_ids),
            User.id == preferred_agent_id if preferred_agent_id else True,
            User.id != excluded_agent_id if excluded_agent_id else True,
            ~has_active_conversation,
        )
        .order_by(func.random())
        .limit(1)
        .with_for_update(skip_locked=True)
    )
    if agent is not None and not manager.is_agent_online(str(agent.id)):
        return None
    return agent


async def queue_position(db: AsyncSession, queue_request: QueueRequest) -> int:
    return int(await db.scalar(
        select(func.count(QueueRequest.id)).where(
            QueueRequest.department_id == queue_request.department_id,
            QueueRequest.status == "waiting",
            QueueRequest.created_at <= queue_request.created_at,
        )
    ) or 1)


async def assign_next_queued(
    db: AsyncSession,
    department_id: uuid.UUID,
    preferred_agent_id: uuid.UUID | None = None,
    excluded_agent_id: uuid.UUID | None = None,
) -> tuple[QueueRequest, Conversation] | None:
    agent = await find_available_agent(
		db,
		department_id,
        preferred_agent_id=preferred_agent_id,
        excluded_agent_id=excluded_agent_id,
	)
    if agent is None:
        return None
    queue_request = await db.scalar(
        select(QueueRequest)
        .where(QueueRequest.department_id == department_id, QueueRequest.status == "waiting")
        .order_by(QueueRequest.created_at.asc(), QueueRequest.id.asc())
        .limit(1)
        .with_for_update(skip_locked=True)
    )
    if queue_request is None:
        return None

    conversation = Conversation(
        department_id=department_id,
        agent_id=agent.id,
        requester_name=queue_request.requester_name,
        reason=queue_request.reason,
        participant_token_hash=queue_request.participant_token_hash,
        status=ConversationStatus.ACTIVE,
        assigned_at=datetime.now(UTC),
    )
    agent.availability_status = AvailabilityStatus.BUSY
    queue_request.status = "assigned"
    queue_request.assigned_at = datetime.now(UTC)
    db.add(conversation)
    await db.flush()
    db.add(ConversationAssignment(conversation_id=conversation.id, agent_id=agent.id))
    queue_request.conversation_id = conversation.id
    record_audit(
        db,
        "conversation.assigned",
        actor_user_id=agent.id,
        target_type="conversation",
        target_id=str(conversation.id),
        details={"queue_request_id": str(queue_request.id)},
    )
    await db.commit()
    await db.refresh(conversation)
    conversation.agent = agent
    conversation.department = agent.department
    await manager.notify_agent(str(agent.id), {
        "type": "conversation_assigned",
        "conversation": {
            "conversation_id": str(conversation.id),
            "requester_name": conversation.requester_name,
            "reason": conversation.reason,
            "department_name": agent.department.name,
        },
    })
    await manager.notify_queue(str(queue_request.id), {
        "type": "conversation_assigned",
        "queue_request_id": str(queue_request.id),
        "conversation_id": str(conversation.id),
        "agent": {"full_name": agent.full_name},
    })
    return queue_request, conversation
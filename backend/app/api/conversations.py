from fastapi import APIRouter, Depends, Header, HTTPException, Response
from datetime import UTC, datetime
import hashlib
import hmac
import uuid

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.dependencies import DatabaseSession, get_current_user
from app.models.conversation import Conversation
from app.models.conversation_feedback import ConversationFeedback
from app.models.conversation_assignment import ConversationAssignment
from app.models.enums import ConversationStatus
from app.models.enums import AvailabilityStatus
from app.models.message import Message
from app.models.queue_request import QueueRequest
from app.models.user import User
from app.schemas.conversation import (
    ActiveConversationRead,
    AgentSummary,
    ConversationCreate,
    ConversationCreateResponse,
    ConversationFeedbackCreate,
    TransferRequest,
)
from app.services.conversation_service import (
    DepartmentNotFoundError,
    create_conversation,
)
from app.websockets.manager import manager
from app.services.audit_service import record_audit
from app.services.conversation_service import assign_next_queued
from app.models.enums import UserRole
from app.models.direct_conversation import DirectConversation
from app.models.direct_message import DirectMessage

router = APIRouter(prefix="/conversations", tags=["conversaciones"])


@router.post("/{conversation_id}/feedback", status_code=201)
async def submit_conversation_feedback(
    conversation_id: uuid.UUID,
    payload: ConversationFeedbackCreate,
    db: DatabaseSession,
    participant_token: str = Header(alias="X-Participant-Token"),
) -> dict[str, str]:
    conversation = await db.get(Conversation, conversation_id)
    token_hash = hashlib.sha256(participant_token.encode()).hexdigest()
    if conversation is None or not hmac.compare_digest(token_hash, conversation.participant_token_hash):
        raise HTTPException(status_code=404, detail="Conversación no encontrada")
    if conversation.status != ConversationStatus.CLOSED or conversation.agent_id is None:
        raise HTTPException(status_code=409, detail="La encuesta estará disponible cuando termine la conversación")

    db.add(ConversationFeedback(
        conversation_id=conversation.id,
        agent_id=conversation.agent_id,
        department_id=conversation.department_id,
        rating=payload.rating,
        comment=payload.comment,
    ))
    try:
        await db.commit()
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(status_code=409, detail="Ya se recibió una encuesta para esta conversación") from error
    return {"status": "received"}


@router.get("/transfer-agents")
async def available_transfer_agents(
    db: DatabaseSession,
    agent: User = Depends(get_current_user),
) -> list[dict]:
    if agent.role != UserRole.AGENT:
        raise HTTPException(status_code=403, detail="Solo agentes pueden consultar transferencias")
    online_agent_ids = {uuid.UUID(agent_id) for agent_id in manager.online_agent_ids()}
    if not online_agent_ids:
        return []
    active_assignment = select(Conversation.id).where(
        Conversation.agent_id == User.id,
        Conversation.status == ConversationStatus.ACTIVE,
    )
    users = await db.scalars(
        select(User)
        .where(
            User.id != agent.id,
            User.department_id == agent.department_id,
            User.is_active.is_(True),
            User.availability_status == AvailabilityStatus.AVAILABLE,
            User.role == UserRole.AGENT,
            User.id.in_(online_agent_ids),
            ~active_assignment,
        )
        .order_by(User.full_name)
    )
    return [{"id": str(user.id), "full_name": user.full_name} for user in users.all()]


@router.post("/direct/{target_user_id}")
async def start_direct_conversation(
    target_user_id: uuid.UUID,
    db: DatabaseSession,
    user: User = Depends(get_current_user),
) -> dict:
    target = await db.scalar(
        select(User).options(selectinload(User.department)).where(User.id == target_user_id)
    )
    if target is None or not target.is_active:
        raise HTTPException(status_code=404, detail="Empleado no encontrado")
    if target.id == user.id:
        raise HTTPException(status_code=409, detail="No puedes iniciar un chat contigo mismo")

    first_id, second_id = sorted((user.id, target.id), key=str)
    direct = await db.scalar(
        select(DirectConversation).where(
            DirectConversation.participant_a_id == first_id,
            DirectConversation.participant_b_id == second_id,
        )
    )
    if direct is None:
        direct = DirectConversation(
            participant_a_id=first_id,
            participant_b_id=second_id,
        )
        db.add(direct)
        await db.flush()
        record_audit(db, "direct_chat.started", actor_user_id=user.id, target_type="direct_conversation", target_id=str(direct.id), details={"with_user_id": str(target.id)})
        await db.commit()
    return {
        "conversation_id": str(direct.id),
        "peer": {
            "id": str(target.id),
            "full_name": target.full_name,
            "department": target.department.name if target.department else "",
            "role": target.role.value,
        },
    }


@router.get("/direct")
async def list_direct_conversations(
    db: DatabaseSession,
    user: User = Depends(get_current_user),
) -> list[dict]:
    conversations = await db.scalars(
        select(DirectConversation).where(
            (DirectConversation.participant_a_id == user.id) |
            (DirectConversation.participant_b_id == user.id)
        ).order_by(DirectConversation.updated_at.desc())
    )
    result = []
    for direct in conversations.all():
        peer_id = direct.participant_b_id if direct.participant_a_id == user.id else direct.participant_a_id
        peer = await db.scalar(select(User).options(selectinload(User.department)).where(User.id == peer_id))
        if peer is None:
            continue
        unread_count = await db.scalar(
            select(func.count(DirectMessage.id)).where(
                DirectMessage.conversation_id == direct.id,
                DirectMessage.sender_id != user.id,
                DirectMessage.read_at.is_(None),
            )
        )
        latest = await db.scalar(
            select(DirectMessage).where(DirectMessage.conversation_id == direct.id).order_by(DirectMessage.created_at.desc()).limit(1)
        )
        latest_sender_name = None
        if latest:
            latest_sender = await db.get(User, latest.sender_id)
            latest_sender_name = latest_sender.full_name if latest_sender else "Empleado"
        result.append({
            "conversation_id": str(direct.id),
            "unread_count": int(unread_count or 0),
            "peer": {
                "id": str(peer.id),
                "full_name": peer.full_name,
                "department": peer.department.name,
                "role": peer.role.value,
                "availability_status": peer.availability_status.value,
            },
            "latest_message": latest.content if latest else None,
            "latest_sender_name": latest_sender_name,
            "updated_at": latest.created_at.isoformat() if latest else direct.updated_at.isoformat(),
        })
    return result


@router.post("/direct/{conversation_id}/read")
async def mark_direct_conversation_read(
    conversation_id: uuid.UUID,
    db: DatabaseSession,
    user: User = Depends(get_current_user),
) -> dict:
    direct = await db.get(DirectConversation, conversation_id)
    if direct is None or user.id not in {direct.participant_a_id, direct.participant_b_id}:
        raise HTTPException(status_code=404, detail="Conversación no encontrada")
    await db.execute(
        update(DirectMessage)
        .where(
            DirectMessage.conversation_id == conversation_id,
            DirectMessage.sender_id != user.id,
            DirectMessage.read_at.is_(None),
        )
        .values(read_at=datetime.now(UTC))
    )
    await db.commit()
    return {"status": "read"}


@router.get("/direct/{conversation_id}/messages")
async def direct_messages(
    conversation_id: uuid.UUID,
    db: DatabaseSession,
    user: User = Depends(get_current_user),
) -> list[dict]:
    direct = await db.get(DirectConversation, conversation_id)
    if direct is None or user.id not in {direct.participant_a_id, direct.participant_b_id}:
        raise HTTPException(status_code=404, detail="Conversación no encontrada")
    messages = await db.scalars(
        select(DirectMessage).where(DirectMessage.conversation_id == conversation_id).order_by(DirectMessage.created_at.asc())
    )
    result = []
    for message in messages.all():
        sender = await db.get(User, message.sender_id)
        result.append({
            "id": str(message.id),
            "sender_id": str(message.sender_id),
            "sender_name": sender.full_name if sender else "Empleado",
            "content": message.content,
            "created_at": message.created_at.isoformat(),
            "client_message_id": message.client_message_id,
        })
    return result


@router.post("", response_model=ConversationCreateResponse, status_code=201)
async def request_conversation(
    payload: ConversationCreate,
    db: DatabaseSession,
    response: Response,
) -> ConversationCreateResponse:
    try:
        conversation, queue_request, participant_token, position = await create_conversation(db, payload)
    except DepartmentNotFoundError as error:
        raise HTTPException(status_code=404, detail="El departamento seleccionado no existe") from error

    if conversation is None:
        response.status_code = 202
        return ConversationCreateResponse(
            queue_request_id=str(queue_request.id),
            participant_token=participant_token,
            waiting=True,
            queue_position=position,
        )

    await manager.notify_agent(
        str(conversation.agent_id),
        {
            "type": "conversation_assigned",
            "conversation": {
                "conversation_id": str(conversation.id),
                "requester_name": conversation.requester_name,
                "reason": conversation.reason,
                "department_name": conversation.department.name,
            },
        },
    )

    return ConversationCreateResponse(
        conversation_id=str(conversation.id),
        participant_token=participant_token,
        agent=AgentSummary(full_name=conversation.agent.full_name),
    )


@router.get("/active", response_model=ActiveConversationRead | None)
async def active_conversation(
    db: DatabaseSession,
    user: User = Depends(get_current_user),
) -> ActiveConversationRead | None:
    result = await db.execute(
        select(Conversation)
        .options(selectinload(Conversation.department))
        .where(
            Conversation.agent_id == user.id,
            Conversation.status == ConversationStatus.ACTIVE,
        )
        .order_by(Conversation.created_at.desc())
        .limit(1)
    )
    conversation = result.scalar_one_or_none()
    if conversation is None:
        return None
    return ActiveConversationRead(
        conversation_id=str(conversation.id),
        requester_name=conversation.requester_name,
        reason=conversation.reason,
        department_name=conversation.department.name,
    )


@router.get("/history")
async def conversation_history(
    db: DatabaseSession,
    user: User = Depends(get_current_user),
) -> list[dict]:
    query = select(Conversation).options(selectinload(Conversation.department), selectinload(Conversation.agent))
    if user.role == UserRole.AGENT:
        query = query.where(Conversation.id.in_(select(ConversationAssignment.conversation_id).where(ConversationAssignment.agent_id == user.id)))
    conversations = await db.scalars(query.order_by(Conversation.created_at.desc()))
    items = []
    for conversation in conversations.all():
        unread_by_agent = await db.scalar(select(func.count(Message.id)).where(
            Message.conversation_id == conversation.id,
            Message.sender_role == "requester",
            Message.read_by_agent_at.is_(None),
        ))
        items.append({
            "conversation_id": str(conversation.id),
            "requester_name": conversation.requester_name,
            "agent_name": conversation.agent.full_name,
            "department": conversation.department.name,
            "reason": conversation.reason,
            "status": conversation.status.value,
            "created_at": conversation.created_at,
            "closed_at": conversation.closed_at,
            "unread_count": int(unread_by_agent or 0),
        })
    return items


@router.get("/history/requester")
async def requester_conversation_history(
    db: DatabaseSession,
    participant_token: str = Header(alias="X-Participant-Token"),
) -> list[dict]:
    token_hash = hashlib.sha256(participant_token.encode()).hexdigest()
    conversations = await db.scalars(
        select(Conversation).options(selectinload(Conversation.department), selectinload(Conversation.agent))
        .where(Conversation.participant_token_hash == token_hash)
        .order_by(Conversation.created_at.desc())
    )
    return [{
        "conversation_id": str(conversation.id),
        "requester_name": conversation.requester_name,
        "agent_name": conversation.agent.full_name,
        "department": conversation.department.name,
        "reason": conversation.reason,
        "status": conversation.status.value,
        "created_at": conversation.created_at,
        "closed_at": conversation.closed_at,
    } for conversation in conversations.all()]


async def serialize_messages(db: AsyncSession, conversation: Conversation) -> list[dict]:
    messages = await db.scalars(
        select(Message).where(Message.conversation_id == conversation.id).order_by(Message.created_at.asc())
    )
    return [{
        "id": str(message.id),
        "sender_role": message.sender_role.value,
        "sender_name": message.sender_name,
        "content": message.content,
        "created_at": message.created_at,
        "is_read": message.read_by_requester_at is not None if message.sender_role.value == "agent" else message.read_by_agent_at is not None,
    } for message in messages.all()]


@router.get("/history/{conversation_id}/messages")
async def agent_historical_messages(
    conversation_id: uuid.UUID,
    db: DatabaseSession,
    agent: User = Depends(get_current_user),
) -> list[dict]:
    conversation = await db.get(Conversation, conversation_id)
    assignment = await db.scalar(select(ConversationAssignment.id).where(
        ConversationAssignment.conversation_id == conversation_id,
        ConversationAssignment.agent_id == agent.id,
    )) if conversation is not None else None
    if conversation is None or (assignment is None and agent.role != UserRole.ADMIN):
        raise HTTPException(status_code=404, detail="Conversación no encontrada")
    return await serialize_messages(db, conversation)


@router.get("/history/requester/{conversation_id}/messages")
async def requester_historical_messages(
    conversation_id: uuid.UUID,
    db: DatabaseSession,
    participant_token: str = Header(alias="X-Participant-Token"),
) -> list[dict]:
    conversation = await db.get(Conversation, conversation_id)
    token_hash = hashlib.sha256(participant_token.encode()).hexdigest()
    if conversation is None or not hmac.compare_digest(token_hash, conversation.participant_token_hash):
        raise HTTPException(status_code=404, detail="Conversación no encontrada")
    return await serialize_messages(db, conversation)


@router.post("/{conversation_id}/reject")
async def reject_conversation(
    conversation_id: uuid.UUID,
    db: DatabaseSession,
    agent: User = Depends(get_current_user),
) -> dict:
    if agent.role != UserRole.AGENT:
        raise HTTPException(status_code=403, detail="Solo un agente puede rechazar una conversación")
    conversation = await db.get(Conversation, conversation_id)
    if conversation is None or conversation.status != ConversationStatus.ACTIVE or conversation.agent_id != agent.id:
        raise HTTPException(status_code=404, detail="No hay una conversación activa asignada")
    queue_request = QueueRequest(
        department_id=conversation.department_id,
        conversation_id=conversation.id,
        requester_name=conversation.requester_name,
        reason=conversation.reason,
        participant_token_hash=conversation.participant_token_hash,
    )
    assignment = await db.scalar(select(ConversationAssignment).where(
        ConversationAssignment.conversation_id == conversation.id,
        ConversationAssignment.agent_id == agent.id,
        ConversationAssignment.ended_at.is_(None),
    ))
    if assignment is not None:
        assignment.ended_at = datetime.now(UTC)
    conversation.status = ConversationStatus.REJECTED
    conversation.closed_at = datetime.now(UTC)
    agent.availability_status = AvailabilityStatus.AVAILABLE
    db.add(queue_request)
    record_audit(db, "conversation.rejected", actor_user_id=agent.id, target_type="conversation", target_id=str(conversation.id))
    await db.commit()
    await db.refresh(queue_request)
    await manager.broadcast_conversation(str(conversation.id), {
        "type": "request_requeued",
        "queue_request_id": str(queue_request.id),
        "message": "El agente no pudo atenderte. Buscaremos a otra persona.",
    })
    await manager.disconnect_role(str(conversation.id), "agent")
    assignment = await assign_next_queued(db, conversation.department_id, excluded_agent_id=agent.id)
    position = await db.scalar(select(func.count(QueueRequest.id)).where(
        QueueRequest.department_id == queue_request.department_id,
        QueueRequest.status == "waiting",
        QueueRequest.created_at <= queue_request.created_at,
    ))
    return {"status": "waiting" if assignment is None else "assigned", "queue_position": int(position or 1)}


@router.post("/{conversation_id}/close")
async def finish_conversation(
    conversation_id: uuid.UUID,
    db: DatabaseSession,
    agent: User = Depends(get_current_user),
) -> dict:
    conversation = await db.get(Conversation, conversation_id)
    if conversation is None or conversation.status != ConversationStatus.ACTIVE or conversation.agent_id != agent.id:
        raise HTTPException(status_code=404, detail="No hay una conversación activa asignada")
    department_id = conversation.department_id
    conversation.status = ConversationStatus.CLOSED
    conversation.closed_at = datetime.now(UTC)
    assignment = await db.scalar(select(ConversationAssignment).where(
        ConversationAssignment.conversation_id == conversation.id,
        ConversationAssignment.agent_id == agent.id,
        ConversationAssignment.ended_at.is_(None),
    ))
    if assignment is not None:
        assignment.ended_at = datetime.now(UTC)
    agent.availability_status = AvailabilityStatus.AVAILABLE
    record_audit(db, "conversation.closed", actor_user_id=agent.id, target_type="conversation", target_id=str(conversation.id))
    await db.commit()
    await manager.close_conversation(str(conversation.id), {
        "type": "conversation_closed",
        "content": "La conversación ha finalizado.",
    })
    assignment = await assign_next_queued(db, department_id, preferred_agent_id=agent.id)
    return {"status": "closed", "next_request_assigned": assignment is not None}


@router.post("/{conversation_id}/transfer")
async def transfer_conversation(
    conversation_id: uuid.UUID,
    payload: TransferRequest,
    db: DatabaseSession,
    agent: User = Depends(get_current_user),
) -> dict:
    if agent.role != UserRole.AGENT:
        raise HTTPException(status_code=403, detail="Solo un agente puede transferir conversaciones")
    try:
        target_id = uuid.UUID(payload.target_agent_id)
    except ValueError as error:
        raise HTTPException(status_code=422, detail="Identificador de agente no válido") from error
    conversation = await db.get(Conversation, conversation_id)
    if conversation is None or conversation.status != ConversationStatus.ACTIVE or conversation.agent_id != agent.id:
        raise HTTPException(status_code=404, detail="No hay una conversación activa asignada")
    target = await db.scalar(select(User).options(selectinload(User.department)).where(User.id == target_id).with_for_update())
    if target is None or not target.is_active or target.role != UserRole.AGENT or target.department_id != conversation.department_id:
        raise HTTPException(status_code=409, detail="El agente destino debe pertenecer al mismo departamento")
    if not manager.is_agent_online(str(target.id)):
        raise HTTPException(status_code=409, detail="El agente destino no está conectado")
    if target.availability_status != AvailabilityStatus.AVAILABLE:
        raise HTTPException(status_code=409, detail="El agente destino no está disponible")
    active = await db.scalar(select(Conversation.id).where(
        Conversation.agent_id == target.id,
        Conversation.status == ConversationStatus.ACTIVE,
    ))
    if active:
        raise HTTPException(status_code=409, detail="El agente destino ya tiene una conversación activa")
    old_agent_id = agent.id
    old_assignment = await db.scalar(select(ConversationAssignment).where(
        ConversationAssignment.conversation_id == conversation.id,
        ConversationAssignment.agent_id == old_agent_id,
        ConversationAssignment.ended_at.is_(None),
    ).with_for_update())
    if old_assignment is not None:
        old_assignment.ended_at = datetime.now(UTC)
    db.add(ConversationAssignment(conversation_id=conversation.id, agent_id=target.id))
    agent.availability_status = AvailabilityStatus.AVAILABLE
    target.availability_status = AvailabilityStatus.BUSY
    conversation.agent_id = target.id
    conversation.assigned_at = datetime.now(UTC)
    record_audit(db, "conversation.transferred", actor_user_id=agent.id, target_type="conversation", target_id=str(conversation.id), details={"from_agent": str(agent.id), "to_agent": str(target.id)})
    await db.commit()
    await manager.broadcast_conversation(str(conversation.id), {
        "type": "conversation_transferred",
        "agent": {"full_name": target.full_name},
    })
    await manager.disconnect_role(str(conversation.id), "agent")
    await manager.notify_agent(str(target.id), {
        "type": "conversation_assigned",
        "conversation": {
            "conversation_id": str(conversation.id),
            "requester_name": conversation.requester_name,
            "reason": conversation.reason,
            "department_name": target.department.name,
        },
    })
    await assign_next_queued(db, conversation.department_id, preferred_agent_id=agent.id)
    return {"status": "transferred", "agent": target.full_name, "released_agent_id": str(old_agent_id)}
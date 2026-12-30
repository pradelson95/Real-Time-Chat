import asyncio
import hashlib
import hmac
import uuid
from datetime import UTC, datetime

import jwt
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from sqlalchemy import func, select, update
from sqlalchemy.orm import selectinload

from app.core.security import decode_access_token
from app.db.session import SessionFactory
from app.models.conversation import Conversation
from app.models.conversation_assignment import ConversationAssignment
from app.models.auth_session import AuthSession
from app.models.enums import AvailabilityStatus, ConversationStatus, SenderRole, UserRole
from app.models.message import Message
from app.models.queue_request import QueueRequest
from app.models.user import User
from app.models.direct_conversation import DirectConversation
from app.models.direct_message import DirectMessage
from app.services.audit_service import record_audit
from app.services.conversation_service import assign_next_queued
from app.websockets.manager import ConnectedParticipant, manager

router = APIRouter(prefix="/ws", tags=["websockets"])
AUTH_TIMEOUT_SECONDS = 10
MAX_MESSAGE_LENGTH = 4000


async def read_authentication(websocket: WebSocket) -> str | None:
    try:
        payload = await asyncio.wait_for(websocket.receive_json(), timeout=AUTH_TIMEOUT_SECONDS)
    except (TimeoutError, ValueError, WebSocketDisconnect):
        return None
    if not isinstance(payload, dict) or payload.get("type") != "authenticate":
        return None
    token = payload.get("token")
    return token if isinstance(token, str) else None


async def authenticate_agent(token: str) -> User | None:
    try:
        claims = decode_access_token(token)
        if claims.get("type") != "access":
            return None
        user_id = uuid.UUID(claims["sub"])
        session_id = uuid.UUID(claims["sid"])
    except (jwt.InvalidTokenError, KeyError, ValueError):
        return None

    async with SessionFactory() as session:
        auth_session = await session.get(AuthSession, session_id)
        if auth_session is None or auth_session.user_id != user_id or auth_session.revoked_at is not None:
            return None
        if auth_session.expires_at.replace(tzinfo=UTC) <= datetime.now(UTC):
            return None
        result = await session.execute(
            select(User).options(selectinload(User.department)).where(User.id == user_id, User.is_active.is_(True))
        )
        return result.scalar_one_or_none()


async def get_conversation_peer(conversation_id: uuid.UUID, token: str) -> tuple[Conversation, ConnectedParticipant] | None:
    async with SessionFactory() as session:
        conversation = await session.scalar(
            select(Conversation)
            .options(selectinload(Conversation.agent))
            .where(Conversation.id == conversation_id)
        )
        if conversation is None or conversation.status not in {ConversationStatus.ACTIVE, ConversationStatus.CLOSED}:
            return None

        try:
            claims = decode_access_token(token)
            user_id = uuid.UUID(claims["sub"])
            session_id = uuid.UUID(claims["sid"])
            if (
                conversation.status == ConversationStatus.ACTIVE
                and claims.get("type") == "access"
                and user_id == conversation.agent_id
            ):
                auth_session = await session.get(AuthSession, session_id)
                agent = await session.get(User, user_id)
                if (
                    agent is not None
                    and agent.is_active
                    and auth_session is not None
                    and auth_session.user_id == user_id
                    and auth_session.revoked_at is None
                    and auth_session.expires_at.replace(tzinfo=UTC) > datetime.now(UTC)
                ):
                    return conversation, ConnectedParticipant(role="agent", user_id=str(user_id))
        except (jwt.InvalidTokenError, KeyError, ValueError):
            pass

        token_hash = hashlib.sha256(token.encode()).hexdigest()
        if hmac.compare_digest(token_hash, conversation.participant_token_hash):
            return conversation, ConnectedParticipant(role="requester", user_id=None)
        return None


async def conversation_history(conversation_id: uuid.UUID) -> list[dict]:
    async with SessionFactory() as session:
        result = await session.scalars(
            select(Message)
            .where(Message.conversation_id == conversation_id)
            .order_by(Message.created_at.desc())
            .limit(100)
        )
        return [message_event(message) for message in reversed(result.all())]


async def unread_message_count(conversation_id: uuid.UUID, role: str) -> int:
    read_column = Message.read_by_agent_at if role == "agent" else Message.read_by_requester_at
    sender_role = SenderRole.REQUESTER if role == "agent" else SenderRole.AGENT
    async with SessionFactory() as session:
        return int(await session.scalar(
            select(func.count(Message.id)).where(
                Message.conversation_id == conversation_id,
                Message.sender_role == sender_role,
                read_column.is_(None),
            )
        ) or 0)


async def mark_messages_read(conversation_id: uuid.UUID, role: str) -> int:
    read_column = Message.read_by_agent_at if role == "agent" else Message.read_by_requester_at
    other_role = SenderRole.REQUESTER if role == "agent" else SenderRole.AGENT
    now = datetime.now(UTC)
    async with SessionFactory.begin() as session:
        await session.execute(
            update(Message)
            .where(
                Message.conversation_id == conversation_id,
                Message.sender_role == other_role,
                read_column.is_(None),
            )
            .values({read_column.key: now})
        )
        return int(await session.scalar(
            select(func.count(Message.id)).where(
                Message.conversation_id == conversation_id,
                Message.sender_role == other_role,
                read_column.is_(None),
            )
        ) or 0)


def message_event(message: Message) -> dict:
    return {
        "type": "message",
        "id": str(message.id),
        "sender_role": message.sender_role.value,
        "sender_name": message.sender_name,
        "content": message.content,
        "client_message_id": message.client_message_id,
        "created_at": message.created_at.isoformat(),
        "is_read": (
            message.read_by_requester_at is not None
            if message.sender_role == SenderRole.AGENT
            else message.read_by_agent_at is not None
        ),
    }


async def persist_message(
    conversation_id: uuid.UUID,
    participant: ConnectedParticipant,
    content: str,
    client_message_id: str | None,
) -> dict | None:
    async with SessionFactory() as session:
        conversation = await session.get(Conversation, conversation_id)
        if conversation is None or conversation.status != ConversationStatus.ACTIVE:
            return None

        if client_message_id:
            existing = await session.scalar(
                select(Message).where(
                    Message.conversation_id == conversation_id,
                    Message.client_message_id == client_message_id,
                )
            )
            if existing is not None:
                return message_event(existing)

        if participant.role == "agent":
            user_id = uuid.UUID(participant.user_id or "")
            if conversation.agent_id != user_id:
                return None
            sender = await session.get(User, user_id)
            if sender is None or not sender.is_active:
                return None
            sender_role = SenderRole.AGENT
            sender_user_id = user_id
            sender_name = sender.full_name
        else:
            sender_role = SenderRole.REQUESTER
            sender_user_id = None
            sender_name = conversation.requester_name

        message = Message(
            conversation_id=conversation_id,
            sender_user_id=sender_user_id,
            sender_role=sender_role,
            sender_name=sender_name,
            client_message_id=client_message_id,
            content=content,
        )
        session.add(message)
        await session.commit()
        await session.refresh(message)
        return message_event(message)


async def close_conversation(conversation_id: uuid.UUID) -> bool:
    async with SessionFactory.begin() as session:
        conversation = await session.get(Conversation, conversation_id)
        if conversation is None or conversation.status != ConversationStatus.ACTIVE:
            return False
        conversation.status = ConversationStatus.CLOSED
        conversation.closed_at = datetime.now(UTC)
        agent = await session.get(User, conversation.agent_id)
        department_id = conversation.department_id
        if agent is not None:
            agent.availability_status = AvailabilityStatus.AVAILABLE
            assignment = await session.scalar(
                select(ConversationAssignment).where(
                    ConversationAssignment.conversation_id == conversation.id,
                    ConversationAssignment.agent_id == agent.id,
                    ConversationAssignment.ended_at.is_(None),
                )
            )
            if assignment is not None:
                assignment.ended_at = datetime.now(UTC)
            record_audit(
                session,
                "conversation.closed",
                actor_user_id=agent.id,
                target_type="conversation",
                target_id=str(conversation.id),
            )
    if agent is not None:
        async with SessionFactory() as session:
            await assign_next_queued(session, department_id, preferred_agent_id=agent.id)
    return True


@router.websocket("/agents")
async def agent_notifications(websocket: WebSocket) -> None:
    await websocket.accept()
    token = await read_authentication(websocket)
    user = await authenticate_agent(token) if token else None
    if user is None:
        await websocket.close(code=4401, reason="Autenticación requerida")
        return

    agent_id = str(user.id)
    await manager.connect_agent(agent_id, websocket)
    await websocket.send_json({"type": "authenticated"})
    async with SessionFactory.begin() as session:
        connected_user = await session.get(User, user.id)
        if connected_user is not None:
            connected_user.last_seen_at = datetime.now(UTC)
    if user.role == UserRole.AGENT:
        async with SessionFactory() as session:
            await assign_next_queued(session, user.department_id, preferred_agent_id=user.id)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        await manager.disconnect_agent(agent_id, websocket)
        async with SessionFactory.begin() as session:
            disconnected_user = await session.get(User, user.id)
            if disconnected_user is not None and not manager.is_agent_online(agent_id):
                disconnected_user.last_seen_at = datetime.now(UTC)


@router.websocket("/queue/{queue_request_id}")
async def queue_notifications(websocket: WebSocket, queue_request_id: str) -> None:
    await websocket.accept()
    try:
        parsed_id = uuid.UUID(queue_request_id)
    except ValueError:
        await websocket.close(code=4404, reason="Solicitud en cola no encontrada")
        return

    token = await read_authentication(websocket)
    if not token:
        await websocket.close(code=4401, reason="Autenticación requerida")
        return

    async with SessionFactory() as session:
        queue_request = await session.get(QueueRequest, parsed_id)
        if queue_request is None or not hmac.compare_digest(
            hashlib.sha256(token.encode()).hexdigest(), queue_request.participant_token_hash
        ):
            await websocket.close(code=4401, reason="No tienes acceso a esta solicitud")
            return
        queue_status = queue_request.status
        if queue_status == "waiting":
            position = await session.scalar(select(func.count(QueueRequest.id)).where(
                QueueRequest.department_id == queue_request.department_id,
                QueueRequest.status == "waiting",
                QueueRequest.created_at <= queue_request.created_at,
            ))
            assignment_event = {"type": "queued", "queue_position": int(position or 1)}
        elif queue_status == "assigned" and queue_request.conversation_id:
            conversation = await session.scalar(
                select(Conversation).options(selectinload(Conversation.agent)).where(
                    Conversation.id == queue_request.conversation_id
                )
            )
            assignment_event = {
                "type": "conversation_assigned",
                "queue_request_id": str(queue_request.id),
                "conversation_id": str(queue_request.conversation_id),
                "agent": {"full_name": conversation.agent.full_name} if conversation else None,
            }
        else:
            assignment_event = {"type": "queue_closed", "status": queue_status}

    queue_key = str(parsed_id)
    if queue_status != "waiting":
        await websocket.send_json(assignment_event)
        await websocket.close(code=1000)
        return

    await manager.connect_queue(queue_key, websocket)
    await websocket.send_json(assignment_event)
    try:
        while True:
            payload = await websocket.receive_json()
            if isinstance(payload, dict) and payload.get("type") == "cancel_queue":
                async with SessionFactory.begin() as session:
                    request = await session.get(QueueRequest, parsed_id)
                    if request is not None and request.status == "waiting":
                        request.status = "cancelled"
                        record_audit(
                            session,
                            "conversation.queue_cancelled",
                            target_type="queue_request",
                            target_id=str(request.id),
                            details={"department_id": str(request.department_id)},
                        )
                await websocket.close(code=1000, reason="Solicitud cancelada")
                break
    except (WebSocketDisconnect, ValueError):
        pass
    finally:
        await manager.disconnect_queue(queue_key, websocket)


@router.websocket("/direct/{conversation_id}")
async def direct_conversation_socket(websocket: WebSocket, conversation_id: str) -> None:
    await websocket.accept()
    try:
        parsed_id = uuid.UUID(conversation_id)
    except ValueError:
        await websocket.close(code=4404, reason="Conversación no encontrada")
        return
    token = await read_authentication(websocket)
    user = await authenticate_agent(token) if token else None
    if user is None:
        await websocket.close(code=4401, reason="Autenticación requerida")
        return
    async with SessionFactory() as session:
        direct = await session.get(DirectConversation, parsed_id)
        if direct is None or user.id not in {direct.participant_a_id, direct.participant_b_id}:
            await websocket.close(code=4401, reason="No tienes acceso a esta conversación")
            return
        peer_id = direct.participant_b_id if direct.participant_a_id == user.id else direct.participant_a_id
        peer = await session.get(User, peer_id)
        await session.execute(
            update(DirectMessage)
            .where(
                DirectMessage.conversation_id == parsed_id,
                DirectMessage.sender_id != user.id,
                DirectMessage.read_at.is_(None),
            )
            .values(read_at=datetime.now(UTC))
        )
        await session.commit()
        messages = await session.scalars(
            select(DirectMessage).where(DirectMessage.conversation_id == parsed_id).order_by(DirectMessage.created_at.asc())
        )
        sender_ids = {message.sender_id for message in messages.all()}

    key = f"direct:{parsed_id}"
    participant = ConnectedParticipant(role="agent", user_id=str(user.id))
    await manager.connect_conversation(key, websocket, participant)
    await websocket.send_json({
        "type": "authenticated",
        "peer_online": manager.is_role_online(key, "agent") and peer_id != user.id,
        "peer_name": peer.full_name if peer else "Empleado",
        "messages": [{
            "id": str(message.id),
            "sender_id": str(message.sender_id),
            "sender_name": "Empleado",
            "content": message.content,
            "created_at": message.created_at.isoformat(),
            "client_message_id": message.client_message_id,
        } for message in await conversation_direct_history(parsed_id)],
    })
    try:
        while True:
            payload = await websocket.receive_json()
            if not isinstance(payload, dict):
                continue
            if payload.get("type") == "message":
                content = payload.get("content")
                client_message_id = payload.get("client_message_id")
                if not isinstance(content, str) or not content.strip() or len(content) > MAX_MESSAGE_LENGTH:
                    continue
                async with SessionFactory.begin() as session:
                    direct = await session.get(DirectConversation, parsed_id)
                    if direct is None or user.id not in {direct.participant_a_id, direct.participant_b_id}:
                        break
                    existing = None
                    if isinstance(client_message_id, str):
                        existing = await session.scalar(select(DirectMessage).where(
                            DirectMessage.conversation_id == parsed_id,
                            DirectMessage.client_message_id == client_message_id,
                        ))
                    if existing is None:
                        existing = DirectMessage(
                            conversation_id=parsed_id,
                            sender_id=user.id,
                            client_message_id=client_message_id if isinstance(client_message_id, str) else None,
                            content=content.strip(),
                        )
                        session.add(existing)
                    direct.updated_at = datetime.now(UTC)
                    await session.flush()
                    await session.refresh(existing)
                    event = {
                        "type": "message",
                        "id": str(existing.id),
                        "sender_id": str(existing.sender_id),
                        "sender_name": user.full_name,
                        "content": existing.content,
                        "client_message_id": existing.client_message_id,
                        "created_at": existing.created_at.isoformat(),
                    }
                await manager.broadcast_conversation(key, event)
                await manager.notify_agent(str(peer_id), {
                    "type": "direct_message",
                    "conversation_id": str(parsed_id),
                    "sender_name": user.full_name,
                    "content": content.strip(),
                })
            elif payload.get("type") == "typing":
                await manager.broadcast_conversation(key, {
                    "type": "typing",
                    "sender_id": str(user.id),
                    "is_typing": bool(payload.get("is_typing")),
                }, exclude=websocket)
    except (WebSocketDisconnect, ValueError):
        pass
    finally:
        await manager.disconnect_conversation(key, websocket)


async def conversation_direct_history(conversation_id: uuid.UUID) -> list[DirectMessage]:
    async with SessionFactory() as session:
        messages = await session.scalars(
            select(DirectMessage).where(DirectMessage.conversation_id == conversation_id).order_by(DirectMessage.created_at.asc())
        )
        return list(messages.all())


@router.websocket("/conversations/{conversation_id}")
async def conversation_socket(websocket: WebSocket, conversation_id: str) -> None:
    await websocket.accept()
    try:
        parsed_id = uuid.UUID(conversation_id)
    except ValueError:
        await websocket.close(code=4404, reason="Conversación no encontrada")
        return

    token = await read_authentication(websocket)
    authenticated = await get_conversation_peer(parsed_id, token) if token else None
    if authenticated is None:
        await websocket.close(code=4401, reason="No tienes acceso a esta conversación")
        return

    conversation, participant = authenticated
    conversation_key = str(conversation.id)
    peer_role = "requester" if participant.role == "agent" else "agent"
    history = await conversation_history(parsed_id)
    await manager.connect_conversation(conversation_key, websocket, participant)
    await websocket.send_json({
        "type": "authenticated",
        "peer_online": manager.is_role_online(conversation_key, peer_role),
        "messages": history,
        "unread_count": await unread_message_count(parsed_id, participant.role),
        "conversation_closed": conversation.status == ConversationStatus.CLOSED,
    })

    try:
        while True:
            payload = await websocket.receive_json()
            if not isinstance(payload, dict):
                await websocket.send_json({"type": "error", "message": "Evento no válido"})
                continue

            event_type = payload.get("type")
            if event_type == "typing":
                await manager.broadcast_conversation(
                    conversation_key,
                    {"type": "typing", "sender_role": participant.role, "is_typing": bool(payload.get("is_typing"))},
                    exclude=websocket,
                )
            elif event_type == "read":
                unread_count = await mark_messages_read(parsed_id, participant.role)
                await manager.broadcast_conversation(
                    conversation_key,
                    {"type": "read_receipt", "reader_role": participant.role, "unread_count": unread_count},
                    exclude=websocket,
                )
            elif event_type == "message":
                content = payload.get("content")
                client_message_id = payload.get("client_message_id")
                if not isinstance(content, str) or not content.strip() or len(content) > MAX_MESSAGE_LENGTH:
                    await websocket.send_json({"type": "error", "message": "El mensaje debe tener entre 1 y 4000 caracteres"})
                    continue
                if client_message_id is not None and (not isinstance(client_message_id, str) or len(client_message_id) > 64):
                    await websocket.send_json({"type": "error", "message": "Identificador de mensaje no válido"})
                    continue
                event = await persist_message(parsed_id, participant, content.strip(), client_message_id)
                if event is None:
                    await websocket.send_json({"type": "error", "message": "La conversación ya no está activa"})
                    continue
                await manager.broadcast_conversation(conversation_key, event)
            elif event_type == "close_conversation":
                if await close_conversation(parsed_id):
                    await manager.close_conversation(
                        conversation_key,
                        {"type": "conversation_closed", "content": "La conversación ha finalizado."},
                    )
                break
            else:
                await websocket.send_json({"type": "error", "message": "Tipo de evento no reconocido"})
    except (WebSocketDisconnect, ValueError):
        pass
    finally:
        await manager.disconnect_conversation(conversation_key, websocket)
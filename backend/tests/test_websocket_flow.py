import asyncio
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app import main as main_module
from app.api.dependencies import get_admin_user
from app.api import websockets as websocket_module
from app.db import init as init_module
from app.db import session as session_module
from app.main import app


@pytest.fixture
def live_client(monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    test_engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        poolclass=StaticPool,
    )
    test_session_factory = async_sessionmaker(test_engine, expire_on_commit=False)
    monkeypatch.setattr(main_module, "engine", test_engine)
    monkeypatch.setattr(init_module, "engine", test_engine)
    monkeypatch.setattr(init_module, "SessionFactory", test_session_factory)
    monkeypatch.setattr(session_module, "engine", test_engine)
    monkeypatch.setattr(session_module, "SessionFactory", test_session_factory)
    monkeypatch.setattr(websocket_module, "SessionFactory", test_session_factory)

    try:
        with TestClient(app) as test_client:
            yield test_client
    finally:
        asyncio.run(test_engine.dispose())


def test_private_websocket_chat_events(
    live_client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    registration = live_client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Agente de Prueba",
            "email": "agente-ws@example.com",
            "department": "soporte-tecnico",
            "password": "correct-horse-battery",
        },
    )
    assert registration.status_code == 201
    login = live_client.post(
        "/api/v1/auth/login",
        json={"email": "agente-ws@example.com", "password": "correct-horse-battery"},
    )
    assert login.status_code == 200
    agent_token = login.json()["access_token"]
    agent_id = login.json()["user"]["id"]
    monkeypatch.setattr(websocket_module.manager, "online_agent_ids", lambda: {agent_id})
    monkeypatch.setattr(websocket_module.manager, "is_agent_online", lambda user_id: user_id == agent_id)

    created = live_client.post(
        "/api/v1/conversations",
        json={
            "department": "soporte-tecnico",
            "full_name": "Persona Solicitante",
            "reason": "Necesito resolver una consulta sobre mi cuenta.",
        },
    )
    assert created.status_code == 201
    conversation_id = created.json()["conversation_id"]
    participant_token = created.json()["participant_token"]
    websocket_path = f"/api/v1/ws/conversations/{conversation_id}"

    with live_client.websocket_connect(websocket_path) as agent_socket:
        agent_socket.send_json({"type": "authenticate", "token": agent_token})
        assert agent_socket.receive_json()["type"] == "authenticated"

        with live_client.websocket_connect(websocket_path) as requester_socket:
            requester_socket.send_json({"type": "authenticate", "token": participant_token})
            agent_presence = agent_socket.receive_json()
            requester_ready = requester_socket.receive_json()
            assert agent_presence == {"type": "presence", "role": "requester", "online": True}
            assert requester_ready["type"] == "authenticated"
            assert requester_ready["peer_online"] is True

            requester_socket.send_json({"type": "typing", "is_typing": True})
            assert agent_socket.receive_json() == {
                "type": "typing",
                "sender_role": "requester",
                "is_typing": True,
            }

            requester_socket.send_json({
                "type": "message",
                "content": "Hola, necesito ayuda.",
                "client_message_id": "requester-message-1",
            })
            message = agent_socket.receive_json()
            assert message["type"] == "message"
            assert message["sender_role"] == "requester"
            assert message["content"] == "Hola, necesito ayuda."
            requester_echo = requester_socket.receive_json()
            assert requester_echo["client_message_id"] == "requester-message-1"

            agent_socket.send_json({"type": "close_conversation"})
            closed = requester_socket.receive_json()
            assert closed["type"] == "conversation_closed"

    active = live_client.get(
        "/api/v1/conversations/active",
        headers={"Authorization": f"Bearer {agent_token}"},
    )
    assert active.status_code == 200
    assert active.json() is None


def test_queued_request_is_assigned_when_agent_connects(live_client: TestClient) -> None:
    registration = live_client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Agente que inicia sesión",
            "email": "agent-reconnect@example.com",
            "department": "soporte-tecnico",
            "password": "correct-horse-battery",
        },
    )
    assert registration.status_code == 201
    login = live_client.post(
        "/api/v1/auth/login",
        json={"email": "agent-reconnect@example.com", "password": "correct-horse-battery"},
    )
    assert login.status_code == 200
    token = login.json()["access_token"]

    queued = live_client.post(
        "/api/v1/conversations",
        json={
            "department": "soporte-tecnico",
            "full_name": "Cliente en espera",
            "reason": "Necesito soporte.",
        },
    )
    assert queued.status_code == 202
    assert queued.json()["waiting"] is True

    with live_client.websocket_connect("/api/v1/ws/agents") as agent_socket:
        agent_socket.send_json({"type": "authenticate", "token": token})
        assert agent_socket.receive_json()["type"] == "authenticated"
        assigned = agent_socket.receive_json()
        assert assigned["type"] == "conversation_assigned"
        active = live_client.get("/api/v1/conversations/active", headers={"Authorization": f"Bearer {token}"})
        assert active.status_code == 200
        assert active.json()["requester_name"] == "Cliente en espera"


def test_feedback_and_department_metrics(live_client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    registration = live_client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Agente Métricas",
            "email": "agent-metrics@example.com",
            "department": "soporte-tecnico",
            "password": "correct-horse-battery",
        },
    )
    assert registration.status_code == 201
    login = live_client.post(
        "/api/v1/auth/login",
        json={"email": "agent-metrics@example.com", "password": "correct-horse-battery"},
    )
    agent_token = login.json()["access_token"]
    agent_id = login.json()["user"]["id"]
    monkeypatch.setattr(websocket_module.manager, "online_agent_ids", lambda: {agent_id})
    monkeypatch.setattr(websocket_module.manager, "is_agent_online", lambda user_id: user_id == agent_id)

    created = live_client.post(
        "/api/v1/conversations",
        json={
            "department": "soporte-tecnico",
            "full_name": "Cliente de métricas",
            "reason": "Quiero calificar la atención recibida hoy.",
        },
    )
    assert created.status_code == 201
    conversation_id = created.json()["conversation_id"]
    participant_token = created.json()["participant_token"]
    websocket_path = f"/api/v1/ws/conversations/{conversation_id}"

    with live_client.websocket_connect(websocket_path) as agent_socket:
        agent_socket.send_json({"type": "authenticate", "token": agent_token})
        assert agent_socket.receive_json()["type"] == "authenticated"
        with live_client.websocket_connect(websocket_path) as requester_socket:
            requester_socket.send_json({"type": "authenticate", "token": participant_token})
            agent_socket.receive_json()
            requester_socket.receive_json()
            agent_socket.send_json({"type": "message", "content": "Ya te ayudé con tu consulta."})
            assert requester_socket.receive_json()["type"] == "message"
            agent_socket.send_json({"type": "close_conversation"})
            assert requester_socket.receive_json()["type"] == "conversation_closed"

    feedback_url = f"/api/v1/conversations/{conversation_id}/feedback"
    invalid_token = live_client.post(
        feedback_url,
        headers={"X-Participant-Token": "invalid"},
        json={"rating": 5, "comment": "Excelente"},
    )
    assert invalid_token.status_code == 404
    submitted = live_client.post(
        feedback_url,
        headers={"X-Participant-Token": participant_token},
        json={"rating": 5, "comment": "  Excelente atención.  "},
    )
    assert submitted.status_code == 201
    assert submitted.json() == {"status": "received"}
    duplicate = live_client.post(
        feedback_url,
        headers={"X-Participant-Token": participant_token},
        json={"rating": 2},
    )
    assert duplicate.status_code == 409

    monkeypatch.setitem(app.dependency_overrides, get_admin_user, lambda: None)
    metrics = live_client.get("/api/v1/admin/metrics")
    assert metrics.status_code == 200
    payload = metrics.json()
    assert payload["csat"]["total"] == 1
    assert payload["csat"]["positive"] == 1
    assert payload["csat"]["neutral"] == 0
    assert payload["csat"]["negative"] == 0
    assert payload["csat"]["responses"][0]["comment"] == "Excelente atención."
    assert payload["csat"]["responses"][0]["agent_name"] == "Agente Métricas"
    support = next(item for item in payload["department_response_times"] if item["department"] == "Soporte Técnico")
    assert support["responded_conversations"] == 1
    assert support["average_response_seconds"] is not None
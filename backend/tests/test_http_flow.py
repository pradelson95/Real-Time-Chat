import pytest
from httpx import AsyncClient
from app.websockets.manager import manager


@pytest.mark.asyncio
async def test_registration_assignment_and_availability_rules(
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    registration = await client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "  Alex   García López ",
            "email": "AGENTE@example.com",
            "department": "soporte-tecnico",
            "password": "correct-horse-battery",
        },
    )
    assert registration.status_code == 201
    assert registration.json()["full_name"] == "Alex García López"
    assert registration.json()["availability_status"] == "available"

    login = await client.post(
        "/api/v1/auth/login",
        json={"email": "agente@example.com", "password": "correct-horse-battery"},
    )
    assert login.status_code == 200
    token = login.json()["access_token"]
    agent_id = login.json()["user"]["id"]
    monkeypatch.setattr(manager, "online_agent_ids", lambda: {agent_id})
    monkeypatch.setattr(manager, "is_agent_online", lambda user_id: user_id == agent_id)
    authorization = {"Authorization": f"Bearer {token}"}

    counts = await client.get("/api/v1/departments/soporte-tecnico/availability")
    assert counts.json() == {"available_count": 1, "busy_count": 0, "away_count": 0}

    request = {
        "department": "soporte-tecnico",
        "full_name": "María Solís",
        "reason": "Necesito ayuda con una consulta de prueba.",
    }
    conversation = await client.post("/api/v1/conversations", json=request)
    assert conversation.status_code == 201
    assert conversation.json()["agent"]["full_name"] == "Alex García López"
    assert conversation.json()["participant_token"]

    counts = await client.get("/api/v1/departments/soporte-tecnico/availability")
    assert counts.json() == {"available_count": 0, "busy_count": 1, "away_count": 0}
    no_agent = await client.post("/api/v1/conversations", json=request)
    assert no_agent.status_code == 202
    assert no_agent.json()["waiting"] is True
    assert no_agent.json()["queue_position"] == 1

    active = await client.get("/api/v1/conversations/active", headers=authorization)
    assert active.status_code == 200
    assert active.json()["requester_name"] == "María Solís"

    cannot_mark_available = await client.patch(
        "/api/v1/users/me/availability",
        headers=authorization,
        json={"status": "available"},
    )
    assert cannot_mark_available.status_code == 409


@pytest.mark.asyncio
async def test_refresh_rotation_and_logout_revocation(client: AsyncClient) -> None:
    await client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Agente Sesión",
            "email": "session@example.com",
            "department": "cotizaciones",
            "password": "correct-horse-battery",
        },
    )
    login = await client.post("/api/v1/auth/login", json={"email": "session@example.com", "password": "correct-horse-battery"})
    assert login.status_code == 200
    first = login.json()
    rotated = await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    assert rotated.status_code == 200
    assert rotated.json()["refresh_token"] != first["refresh_token"]
    old_refresh = await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    assert old_refresh.status_code == 401

    logged_out = await client.post("/api/v1/auth/logout", headers={"Authorization": f"Bearer {rotated.json()['access_token']}"})
    assert logged_out.status_code == 204
    profile = await client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {rotated.json()['access_token']}"})
    assert profile.status_code == 401


@pytest.mark.asyncio
async def test_logged_in_agent_without_presence_is_not_available_or_assigned(
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(manager, "online_agent_ids", lambda: set())
    monkeypatch.setattr(manager, "is_agent_online", lambda _user_id: False)
    registration = await client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Agente Sin Canal",
            "email": "offline@example.com",
            "department": "soporte-tecnico",
            "password": "correct-horse-battery",
        },
    )
    assert registration.status_code == 201
    login = await client.post(
        "/api/v1/auth/login",
        json={"email": "offline@example.com", "password": "correct-horse-battery"},
    )
    assert login.status_code == 200

    availability = await client.get("/api/v1/departments/soporte-tecnico/availability")
    assert availability.json() == {"available_count": 0, "busy_count": 0, "away_count": 0}

    conversation = await client.post(
        "/api/v1/conversations",
        json={
            "department": "soporte-tecnico",
            "full_name": "Cliente en espera",
            "reason": "Necesito ayuda.",
        },
    )
    assert conversation.status_code == 202
    assert conversation.json()["waiting"] is True


@pytest.mark.asyncio
async def test_authentication_is_required_for_employee_routes(client: AsyncClient) -> None:
    response = await client.get("/api/v1/users/me")
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_registration_rejects_unknown_department(client: AsyncClient) -> None:
    response = await client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Alex García",
            "email": "alex@example.com",
            "department": "desconocido",
            "password": "correct-horse-battery",
        },
    )
    assert response.status_code == 404
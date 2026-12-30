from collections import defaultdict
from dataclasses import dataclass

from fastapi import WebSocket, WebSocketDisconnect


@dataclass(frozen=True)
class ConnectedParticipant:
    role: str
    user_id: str | None


class ConnectionManager:
    def __init__(self) -> None:
        self._conversation_connections: dict[str, dict[WebSocket, ConnectedParticipant]] = defaultdict(dict)
        self._agent_connections: dict[str, set[WebSocket]] = defaultdict(set)
        self._queue_connections: dict[str, set[WebSocket]] = defaultdict(set)

    def online_agent_ids(self) -> set[str]:
        return {agent_id for agent_id, sockets in self._agent_connections.items() if sockets}

    def is_agent_online(self, agent_id: str) -> bool:
        return bool(self._agent_connections.get(agent_id))

    def is_role_online(self, conversation_id: str, role: str) -> bool:
        return any(
            participant.role == role
            for participant in self._conversation_connections.get(conversation_id, {}).values()
        )

    async def connect_conversation(
        self,
        conversation_id: str,
        websocket: WebSocket,
        participant: ConnectedParticipant,
    ) -> None:
        self._conversation_connections[conversation_id][websocket] = participant
        await self.broadcast_conversation(
            conversation_id,
            {"type": "presence", "role": participant.role, "online": True},
            exclude=websocket,
        )

    async def disconnect_conversation(self, conversation_id: str, websocket: WebSocket) -> None:
        connections = self._conversation_connections.get(conversation_id)
        if connections is None:
            return
        participant = connections.pop(websocket, None)
        if participant is not None and not any(item.role == participant.role for item in connections.values()):
            await self.broadcast_conversation(
                conversation_id,
                {"type": "presence", "role": participant.role, "online": False},
            )
        if not connections:
            self._conversation_connections.pop(conversation_id, None)

    async def disconnect_role(self, conversation_id: str, role: str) -> None:
        connections = self._conversation_connections.get(conversation_id, {})
        to_close = [socket for socket, participant in connections.items() if participant.role == role]
        for websocket in to_close:
            await self.disconnect_conversation(conversation_id, websocket)
            try:
                await websocket.close(code=4001, reason="La conversación cambió de agente")
            except (RuntimeError, WebSocketDisconnect):
                pass

    async def broadcast_conversation(
        self,
        conversation_id: str,
        payload: dict,
        *,
        exclude: WebSocket | None = None,
    ) -> None:
        connections = self._conversation_connections.get(conversation_id, {})
        stale: list[WebSocket] = []
        for websocket in list(connections):
            if websocket is exclude:
                continue
            try:
                await websocket.send_json(payload)
            except (RuntimeError, WebSocketDisconnect):
                stale.append(websocket)
        for websocket in stale:
            await self.disconnect_conversation(conversation_id, websocket)

    async def connect_agent(self, agent_id: str, websocket: WebSocket) -> None:
        self._agent_connections[agent_id].add(websocket)

    async def disconnect_agent(self, agent_id: str, websocket: WebSocket) -> None:
        connections = self._agent_connections.get(agent_id)
        if connections is None:
            return
        connections.discard(websocket)
        if not connections:
            self._agent_connections.pop(agent_id, None)

    async def notify_agent(self, agent_id: str, payload: dict) -> None:
        for websocket in list(self._agent_connections.get(agent_id, set())):
            try:
                await websocket.send_json(payload)
            except (RuntimeError, WebSocketDisconnect):
                await self.disconnect_agent(agent_id, websocket)

    async def connect_queue(self, queue_id: str, websocket: WebSocket) -> None:
        self._queue_connections[queue_id].add(websocket)

    async def disconnect_queue(self, queue_id: str, websocket: WebSocket) -> None:
        connections = self._queue_connections.get(queue_id)
        if connections is None:
            return
        connections.discard(websocket)
        if not connections:
            self._queue_connections.pop(queue_id, None)

    async def notify_queue(self, queue_id: str, payload: dict) -> None:
        for websocket in list(self._queue_connections.get(queue_id, set())):
            try:
                await websocket.send_json(payload)
            except (RuntimeError, WebSocketDisconnect):
                await self.disconnect_queue(queue_id, websocket)

    async def close_conversation(self, conversation_id: str, payload: dict) -> None:
        connections = list(self._conversation_connections.get(conversation_id, {}))
        await self.broadcast_conversation(conversation_id, payload)
        for websocket in connections:
            try:
                await websocket.close(code=1000, reason="Conversación cerrada")
            except (RuntimeError, WebSocketDisconnect):
                pass


manager = ConnectionManager()
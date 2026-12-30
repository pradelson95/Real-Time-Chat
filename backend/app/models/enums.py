from enum import Enum


class AvailabilityStatus(str, Enum):
    AVAILABLE = "available"
    BUSY = "busy"
    AWAY = "away"
    LUNCH = "lunch"
    BREAK = "break"


class ConversationStatus(str, Enum):
    WAITING = "waiting"
    ACTIVE = "active"
    CLOSED = "closed"
    REJECTED = "rejected"


class SenderRole(str, Enum):
    REQUESTER = "requester"
    AGENT = "agent"


class UserRole(str, Enum):
    AGENT = "agent"
    ADMIN = "admin"
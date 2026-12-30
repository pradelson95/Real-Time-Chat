import uuid
from datetime import UTC, datetime
from typing import TYPE_CHECKING

from sqlalchemy import DateTime, Enum, ForeignKey, Index, Integer, String, func, true
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import Uuid

from app.db.base import Base
from app.models.enums import AvailabilityStatus, UserRole

if TYPE_CHECKING:
    from app.models.conversation import Conversation
    from app.models.department import Department
    from app.models.message import Message


class User(Base):
    __tablename__ = "users"
    __table_args__ = (Index("ix_users_department_availability", "department_id", "availability_status"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    full_name: Mapped[str] = mapped_column(String(120))
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    department_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("departments.id", ondelete="RESTRICT"), nullable=False)
    availability_status: Mapped[AvailabilityStatus] = mapped_column(
        Enum(
            AvailabilityStatus,
            native_enum=False,
            length=16,
            values_callable=lambda values: [value.value for value in values],
        ),
        default=AvailabilityStatus.AVAILABLE,
        server_default=AvailabilityStatus.AVAILABLE.value,
        nullable=False,
    )
    lunch_limit_minutes: Mapped[int] = mapped_column(Integer, default=60, server_default="60", nullable=False)
    break_limit_minutes: Mapped[int] = mapped_column(Integer, default=15, server_default="15", nullable=False)
    pause_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    role: Mapped[UserRole] = mapped_column(
        Enum(UserRole, native_enum=False, length=16, values_callable=lambda values: [value.value for value in values]),
        default=UserRole.AGENT,
        server_default=UserRole.AGENT.value,
        nullable=False,
    )
    is_active: Mapped[bool] = mapped_column(default=True, server_default=true(), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    department: Mapped["Department"] = relationship(back_populates="users")
    assigned_conversations: Mapped[list["Conversation"]] = relationship(
        back_populates="agent",
        foreign_keys="Conversation.agent_id",
    )
    messages: Mapped[list["Message"]] = relationship(back_populates="sender")
    
from sqlalchemy import CheckConstraint, Integer
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class SystemSettings(Base):
    __tablename__ = "system_settings"
    __table_args__ = (CheckConstraint("queue_alert_minutes >= 1", name="queue_alert_minutes_positive"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    queue_alert_minutes: Mapped[int] = mapped_column(Integer, default=10, server_default="10", nullable=False)
from sqlalchemy import inspect, select

from app.db.base import Base
from app.db.session import SessionFactory, engine
from app.models import Conversation, Department, Message, SystemSettings, User
from app.models.enums import UserRole
from app.core.config import settings
from app.core.security import hash_password
from app.models.auth_session import AuthSession
from app.models.audit_log import AuditLog
from app.models.queue_request import QueueRequest

INITIAL_DEPARTMENTS = (
    ("cotizaciones", "Cotizaciones"),
    ("soporte-tecnico", "Soporte Técnico"),
    ("recursos-humanos", "Recursos Humanos"),
)


async def initialize_database() -> None:
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
        await connection.run_sync(_add_compatibility_columns)

    async with SessionFactory.begin() as session:
        if await session.get(SystemSettings, 1) is None:
            session.add(SystemSettings(id=1))
        for slug, name in INITIAL_DEPARTMENTS:
            existing = await session.scalar(select(Department).where(Department.slug == slug))
            if existing is None:
                session.add(Department(slug=slug, name=name))
        if settings.bootstrap_admin_email and settings.bootstrap_admin_password:
            email = settings.bootstrap_admin_email.strip().lower()
            admin = await session.scalar(select(User).where(User.email == email))
            if admin is None:
                department = await session.scalar(select(Department).where(Department.slug == "soporte-tecnico"))
                session.add(User(
                    full_name=settings.bootstrap_admin_name,
                    email=email,
                    password_hash=hash_password(settings.bootstrap_admin_password),
                    department_id=department.id,
                    role=UserRole.ADMIN,
                ))


def _add_compatibility_columns(connection) -> None:
    inspector = inspect(connection)
    additions = {
        "users": {
            "role": "VARCHAR(16) NOT NULL DEFAULT 'agent'",
            "last_seen_at": "TIMESTAMP WITH TIME ZONE",
            "lunch_limit_minutes": "INTEGER NOT NULL DEFAULT 60",
            "break_limit_minutes": "INTEGER NOT NULL DEFAULT 15",
            "pause_started_at": "TIMESTAMP WITH TIME ZONE",
        },
        "departments": {
            "is_active": "BOOLEAN NOT NULL DEFAULT 1",
        },
        "conversations": {
            "assigned_at": "TIMESTAMP WITH TIME ZONE",
            "requester_last_read_at": "TIMESTAMP WITH TIME ZONE",
            "agent_last_read_at": "TIMESTAMP WITH TIME ZONE",
        },
        "messages": {
            "read_by_requester_at": "TIMESTAMP WITH TIME ZONE",
            "read_by_agent_at": "TIMESTAMP WITH TIME ZONE",
        },
        "direct_messages": {
            "read_at": "TIMESTAMP WITH TIME ZONE",
        },
    }
    existing_tables = set(inspector.get_table_names())
    for table_name, columns in additions.items():
        if table_name not in existing_tables:
            continue
        existing_columns = {column["name"] for column in inspector.get_columns(table_name)}
        for column_name, column_type in columns.items():
            if column_name not in existing_columns:
                connection.exec_driver_sql(
                    f"ALTER TABLE {table_name} ADD COLUMN {column_name} {column_type}"
                )
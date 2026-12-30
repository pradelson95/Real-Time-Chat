import uuid

from fastapi import APIRouter, HTTPException
from sqlalchemy import func, select

from app.api.dependencies import DatabaseSession
from app.models.department import Department
from app.models.enums import AvailabilityStatus, UserRole
from app.models.user import User
from app.schemas.auth import AvailabilityRead, DepartmentRead
from app.websockets.manager import manager

router = APIRouter(prefix="/departments", tags=["departamentos"])


@router.get("", response_model=list[DepartmentRead])
async def list_departments(db: DatabaseSession) -> list[Department]:
    result = await db.scalars(select(Department).where(Department.is_active.is_(True)).order_by(Department.name))
    return list(result.all())


@router.get("/{department_slug}/availability", response_model=AvailabilityRead)
async def department_availability(department_slug: str, db: DatabaseSession) -> AvailabilityRead:
    department = await db.scalar(select(Department.id).where(Department.slug == department_slug, Department.is_active.is_(True)))
    if department is None:
        raise HTTPException(status_code=404, detail="El departamento seleccionado no existe")

    online_agent_ids = {uuid.UUID(agent_id) for agent_id in manager.online_agent_ids()}
    if not online_agent_ids:
        return AvailabilityRead(available_count=0, busy_count=0, away_count=0, lunch_count=0, break_count=0)

    rows = await db.execute(
        select(User.availability_status, func.count(User.id))
        .where(User.department_id == department, User.is_active.is_(True))
        .where(User.role == UserRole.AGENT)
        .where(User.id.in_(online_agent_ids))
        .group_by(User.availability_status)
    )
    counts = {availability: count for availability, count in rows.all()}
    return AvailabilityRead(
        available_count=counts.get(AvailabilityStatus.AVAILABLE, 0),
        busy_count=counts.get(AvailabilityStatus.BUSY, 0),
        away_count=counts.get(AvailabilityStatus.AWAY, 0),
        lunch_count=counts.get(AvailabilityStatus.LUNCH, 0),
        break_count=counts.get(AvailabilityStatus.BREAK, 0),
    )
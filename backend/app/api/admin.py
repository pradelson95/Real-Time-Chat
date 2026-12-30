import uuid
from datetime import UTC, datetime, timedelta
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload

from app.api.dependencies import DatabaseSession, get_admin_user
from app.models.audit_log import AuditLog
from app.models.auth_session import AuthSession
from app.models.conversation import Conversation
from app.models.conversation_feedback import ConversationFeedback
from app.models.department import Department
from app.models.enums import AvailabilityStatus, ConversationStatus, UserRole
from app.models.message import Message
from app.models.queue_request import QueueRequest
from app.models.system_settings import SystemSettings
from app.models.user import User
from app.schemas.auth import PauseLimitsUpdate, SystemSettingsUpdate
from app.services.audit_service import record_audit
from app.websockets.manager import manager

router = APIRouter(prefix="/admin", tags=["administración"], dependencies=[Depends(get_admin_user)])


class DepartmentCreate(BaseModel):
	name: str = Field(min_length=2, max_length=120)
	slug: str = Field(min_length=2, max_length=64, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


class DepartmentUpdate(BaseModel):
	name: str | None = Field(default=None, min_length=2, max_length=120)
	active: bool | None = None


class UserUpdate(BaseModel):
	role: UserRole | None = None
	is_active: bool | None = None
	department: str | None = Field(default=None, min_length=2, max_length=64)


class UserAdminRead(BaseModel):
	model_config = ConfigDict(from_attributes=True)

	id: str
	full_name: str
	email: str
	role: UserRole
	department: str
	department_name: str
	availability_status: AvailabilityStatus
	lunch_limit_minutes: int
	break_limit_minutes: int
	pause_started_at: datetime | None
	is_active: bool
	is_online: bool
	last_seen_at: datetime | None


def serialize_admin_user(user: User) -> UserAdminRead:
	is_online = manager.is_agent_online(str(user.id))
	return UserAdminRead(
		id=str(user.id),
		full_name=user.full_name,
		email=user.email,
		role=user.role,
		department=user.department.slug,
		department_name=user.department.name,
		availability_status=(
			user.availability_status
			if is_online or user.role != UserRole.AGENT
			else AvailabilityStatus.AWAY
		),
		lunch_limit_minutes=user.lunch_limit_minutes,
		break_limit_minutes=user.break_limit_minutes,
		pause_started_at=user.pause_started_at,
		is_active=user.is_active,
		is_online=is_online,
		last_seen_at=user.last_seen_at,
	)


@router.get("/overview")
async def overview(db: DatabaseSession) -> dict:
	online_ids = manager.online_agent_ids()
	users = await db.scalars(select(User).options(selectinload(User.department)).where(User.role == UserRole.AGENT))
	users_list = list(users.all())
	active_by_department = dict((await db.execute(
		select(Conversation.department_id, func.count(Conversation.id))
		.where(Conversation.status == ConversationStatus.ACTIVE)
		.group_by(Conversation.department_id)
	)).all())
	pending_by_department = dict((await db.execute(
		select(QueueRequest.department_id, func.count(QueueRequest.id))
		.where(QueueRequest.status == "waiting")
		.group_by(QueueRequest.department_id)
	)).all())
	departments = await db.scalars(select(Department).order_by(Department.name))
	department_stats = []
	for department in departments.all():
		members = [user for user in users_list if user.department_id == department.id]
		department_stats.append({
			"slug": department.slug,
			"name": department.name,
			"online": sum(str(user.id) in online_ids for user in members),
			"disponibles": sum(user.availability_status == AvailabilityStatus.AVAILABLE and str(user.id) in online_ids for user in members),
			"ocupados": sum(user.availability_status == AvailabilityStatus.BUSY and str(user.id) in online_ids for user in members),
			"ausentes": sum(user.availability_status == AvailabilityStatus.AWAY and str(user.id) in online_ids for user in members),
			"almorzando": sum(user.availability_status == AvailabilityStatus.LUNCH and str(user.id) in online_ids for user in members),
			"en_descanso": sum(user.availability_status == AvailabilityStatus.BREAK and str(user.id) in online_ids for user in members),
			"desconectados": sum(str(user.id) not in online_ids for user in members),
			"chats_activos": active_by_department.get(department.id, 0),
			"solicitudes_pendientes": pending_by_department.get(department.id, 0),
		})
	active_count = sum(active_by_department.values())
	pending_count = sum(pending_by_department.values())
	return {
		"online_users": [serialize_admin_user(user).model_dump(mode="json") for user in users_list if str(user.id) in online_ids],
		"active_chats": active_count,
		"pending_requests": pending_count,
		"departments": department_stats,
	}


@router.get("/metrics")
async def metrics(db: DatabaseSession) -> dict:
	feedback_rows = await db.execute(
		select(
			ConversationFeedback.id,
			ConversationFeedback.rating,
			ConversationFeedback.comment,
			ConversationFeedback.created_at,
			User.full_name,
			Department.name,
		)
		.join(User, ConversationFeedback.agent_id == User.id)
		.join(Department, ConversationFeedback.department_id == Department.id)
		.order_by(ConversationFeedback.created_at.desc())
	)
	feedback = [{
		"id": str(row.id),
		"rating": row.rating,
		"sentiment": "positive" if row.rating >= 4 else "negative" if row.rating <= 2 else "neutral",
		"comment": row.comment,
		"agent_name": row.full_name,
		"department": row.name,
		"created_at": row.created_at,
	} for row in feedback_rows.all()]

	rating_counts = await db.execute(
		select(ConversationFeedback.rating, func.count(ConversationFeedback.id))
		.group_by(ConversationFeedback.rating)
	)
	counts_by_rating = dict(rating_counts.all())
	total = sum(counts_by_rating.values())

	response_rows = await db.execute(
		select(
			Department.id,
			Department.name,
			Conversation.assigned_at,
			Conversation.created_at,
			func.min(Message.created_at).label("first_response_at"),
		)
		.join(Conversation, Conversation.department_id == Department.id)
		.join(Message, Message.conversation_id == Conversation.id)
		.where(Message.sender_role == "agent")
		.group_by(Department.id, Department.name, Conversation.id)
	)
	response_times: dict[uuid.UUID, dict[str, int | float | str]] = {}
	for department_id, name, assigned_at, created_at, first_response_at in response_rows.all():
		started_at = assigned_at or created_at
		if started_at.tzinfo is None:
			started_at = started_at.replace(tzinfo=UTC)
		if first_response_at.tzinfo is None:
			first_response_at = first_response_at.replace(tzinfo=UTC)
		elapsed_seconds = max(0.0, (first_response_at - started_at).total_seconds())
		stats = response_times.setdefault(department_id, {
			"department": name,
			"responded_conversations": 0,
			"total_response_seconds": 0.0,
		})
		stats["responded_conversations"] = int(stats["responded_conversations"]) + 1
		stats["total_response_seconds"] = float(stats["total_response_seconds"]) + elapsed_seconds

	departments = await db.scalars(select(Department).order_by(Department.name))
	response_by_department = []
	for department in departments.all():
		stats = response_times.get(department.id)
		responded_conversations = int(stats["responded_conversations"]) if stats else 0
		response_by_department.append({
			"department": department.name,
			"responded_conversations": responded_conversations,
			"average_response_seconds": (
				float(stats["total_response_seconds"]) / responded_conversations
				if stats and responded_conversations
				else None
			),
		})

	return {
		"csat": {
			"total": total,
			"positive": sum(count for rating, count in counts_by_rating.items() if rating >= 4),
			"neutral": counts_by_rating.get(3, 0),
			"negative": sum(count for rating, count in counts_by_rating.items() if rating <= 2),
			"average_rating": (
				sum(rating * count for rating, count in counts_by_rating.items()) / total
				if total
				else None
			),
			"responses": feedback,
		},
		"department_response_times": response_by_department,
	}


@router.get("/report")
async def general_report(
	db: DatabaseSession,
	period: str = Query(default="month"),
	start_at: datetime | None = Query(default=None),
	end_at: datetime | None = Query(default=None),
) -> dict:
	now = datetime.now(UTC)
	if start_at is not None:
		start = start_at.replace(tzinfo=UTC) if start_at.tzinfo is None else start_at
	else:
		days = {"day": 1, "week": 7, "month": 30}.get(period, 30)
		start = now - timedelta(days=days)
	end = end_at.replace(tzinfo=UTC) if end_at and end_at.tzinfo is None else (end_at or now)

	conversations = (await db.scalars(select(Conversation).where(Conversation.created_at >= start, Conversation.created_at <= end))).all()
	queue = (await db.scalars(select(QueueRequest).where(QueueRequest.created_at >= start, QueueRequest.created_at <= end))).all()
	feedback = (await db.scalars(select(ConversationFeedback).where(ConversationFeedback.created_at >= start, ConversationFeedback.created_at <= end))).all()

	received = len(conversations) + sum(1 for item in queue if item.conversation_id is None)
	accepted = sum(1 for item in conversations if item.status in {ConversationStatus.ACTIVE, ConversationStatus.CLOSED})
	rejected = sum(1 for item in conversations if item.status == ConversationStatus.REJECTED)
	abandoned = sum(1 for item in queue if item.status == "cancelled")
	pending = sum(1 for item in queue if item.status == "waiting") + sum(1 for item in conversations if item.status == ConversationStatus.WAITING)
	finished = sum(1 for item in conversations if item.status == ConversationStatus.CLOSED)
	transferred = int(await db.scalar(select(func.count(AuditLog.id)).where(
		AuditLog.action == "conversation.transferred",
		AuditLog.created_at >= start,
		AuditLog.created_at <= end,
	)) or 0)

	positive = sum(1 for item in feedback if item.rating >= 4)
	negative = sum(1 for item in feedback if item.rating <= 2)
	satisfaction = (positive / len(feedback) * 100) if feedback else None

	agent_counts = await db.execute(
		select(User.full_name, func.count(Conversation.id))
		.join(Conversation, Conversation.agent_id == User.id)
		.where(Conversation.created_at >= start, Conversation.created_at <= end)
		.group_by(User.id, User.full_name)
		.order_by(func.count(Conversation.id).desc(), User.full_name.asc())
	)
	attended_ranking = [{"name": name, "count": int(count)} for name, count in agent_counts.all()]
	reject_counts = await db.execute(
		select(User.full_name, func.count(Conversation.id))
		.join(Conversation, Conversation.agent_id == User.id)
		.where(
			Conversation.status == ConversationStatus.REJECTED,
			Conversation.created_at >= start,
			Conversation.created_at <= end,
		)
		.group_by(User.id, User.full_name)
		.order_by(func.count(Conversation.id).desc(), User.full_name.asc())
	)
	rejected_ranking = [{"name": name, "count": int(count)} for name, count in reject_counts.all()]

	assigned_times = [max(0.0, (item.assigned_at - item.created_at).total_seconds()) for item in conversations if item.assigned_at]
	wait_times = [max(0.0, (item.assigned_at - item.created_at).total_seconds()) for item in queue if item.assigned_at]
	first_response_times = []
	attention_times = []
	for item in conversations:
		if item.closed_at:
			started = item.assigned_at or item.created_at
			attention_times.append(max(0.0, (item.closed_at - started).total_seconds()))
		first = await db.scalar(select(func.min(Message.created_at)).where(
			Message.conversation_id == item.id,
			Message.sender_role == "agent",
		))
		if first:
			started = item.assigned_at or item.created_at
			if first.tzinfo is None:
				first = first.replace(tzinfo=UTC)
			if started.tzinfo is None:
				started = started.replace(tzinfo=UTC)
			first_response_times.append(max(0.0, (first - started).total_seconds()))

	def average(values: list[float]) -> float | None:
		return sum(values) / len(values) if values else None

	return {
		"period": {"start": start.isoformat(), "end": end.isoformat()},
		"counts": {
			"received": received,
			"accepted": accepted,
			"rejected": rejected,
			"abandoned": abandoned,
			"pending": pending,
			"finished": finished,
			"transferred": transferred,
			"positive_surveys": positive,
			"negative_surveys": negative,
		},
		"satisfaction_percent": satisfaction,
		"average_chats_per_agent": (len(conversations) / len(attended_ranking)) if attended_ranking else 0.0,
		"average_wait_seconds": average(wait_times or assigned_times),
		"average_acceptance_seconds": average(assigned_times),
		"average_first_response_seconds": average(first_response_times),
		"average_attention_seconds": average(attention_times),
		"attended_ranking": attended_ranking,
		"rejected_ranking": rejected_ranking,
	}
@router.get("/users", response_model=list[UserAdminRead])
async def list_users(db: DatabaseSession) -> list[UserAdminRead]:
	users = await db.scalars(select(User).options(selectinload(User.department)).order_by(User.full_name))
	return [serialize_admin_user(user) for user in users.all()]


@router.get("/settings")
async def read_settings(db: DatabaseSession) -> dict[str, int]:
	settings = await db.get(SystemSettings, 1)
	if settings is None:
		settings = SystemSettings(id=1)
		db.add(settings)
		await db.commit()
	return {"queue_alert_minutes": settings.queue_alert_minutes}


@router.patch("/settings")
async def update_settings(
	payload: SystemSettingsUpdate,
	db: DatabaseSession,
	admin: User = Depends(get_admin_user),
) -> dict[str, int]:
	settings = await db.get(SystemSettings, 1)
	if settings is None:
		settings = SystemSettings(id=1)
		db.add(settings)
	settings.queue_alert_minutes = payload.queue_alert_minutes
	record_audit(db, "admin.queue_alert_threshold_updated", actor_user_id=admin.id, target_type="system_settings", target_id="1", details={"queue_alert_minutes": payload.queue_alert_minutes})
	await db.commit()
	return {"queue_alert_minutes": settings.queue_alert_minutes}


@router.patch("/users/{user_id}/pause-settings")
async def update_pause_settings(
	user_id: uuid.UUID,
	payload: PauseLimitsUpdate,
	db: DatabaseSession,
	admin: User = Depends(get_admin_user),
) -> dict[str, int | str]:
	user = await db.get(User, user_id)
	if user is None or user.role != UserRole.AGENT:
		raise HTTPException(status_code=404, detail="Empleado no encontrado")
	user.lunch_limit_minutes = payload.lunch_limit_minutes
	user.break_limit_minutes = payload.break_limit_minutes
	record_audit(db, "admin.employee_pause_limits_updated", actor_user_id=admin.id, target_type="user", target_id=str(user.id), details=payload.model_dump())
	await db.commit()
	return {
		"user_id": str(user.id),
		"lunch_limit_minutes": user.lunch_limit_minutes,
		"break_limit_minutes": user.break_limit_minutes,
	}


@router.get("/alerts")
async def list_alerts(db: DatabaseSession) -> dict[str, list[dict] | int]:
	settings = await db.get(SystemSettings, 1)
	queue_alert_minutes = settings.queue_alert_minutes if settings else 10
	now = datetime.now(UTC)
	users = await db.scalars(
		select(User)
		.options(selectinload(User.department))
		.where(
			User.role == UserRole.AGENT,
			User.is_active.is_(True),
			User.availability_status.in_([AvailabilityStatus.LUNCH, AvailabilityStatus.BREAK]),
			User.pause_started_at.is_not(None),
		)
	)
	pause_alerts = []
	for user in users.all():
		if not manager.is_agent_online(str(user.id)):
			continue
		started_at = user.pause_started_at
		if started_at.tzinfo is None:
			started_at = started_at.replace(tzinfo=UTC)
		limit_minutes = user.lunch_limit_minutes if user.availability_status == AvailabilityStatus.LUNCH else user.break_limit_minutes
		elapsed_minutes = max(0, int((now - started_at).total_seconds() // 60))
		if elapsed_minutes >= limit_minutes:
			pause_alerts.append({
				"user_id": str(user.id),
				"full_name": user.full_name,
				"department": user.department.name,
				"pause": user.availability_status.value,
				"started_at": started_at.isoformat(),
				"elapsed_minutes": elapsed_minutes,
				"limit_minutes": limit_minutes,
				"over_limit_minutes": elapsed_minutes - limit_minutes,
			})

	queued = await db.execute(
		select(QueueRequest, Department.name)
		.join(Department, QueueRequest.department_id == Department.id)
		.where(QueueRequest.status == "waiting")
		.order_by(QueueRequest.created_at.asc())
	)
	queue_alerts = []
	for request, department_name in queued.all():
		created_at = request.created_at
		if created_at.tzinfo is None:
			created_at = created_at.replace(tzinfo=UTC)
		elapsed_minutes = max(0, int((now - created_at).total_seconds() // 60))
		if elapsed_minutes >= queue_alert_minutes:
			queue_alerts.append({
				"queue_request_id": str(request.id),
				"requester_name": request.requester_name,
				"department": department_name,
				"created_at": created_at.isoformat(),
				"elapsed_minutes": elapsed_minutes,
				"threshold_minutes": queue_alert_minutes,
				"over_threshold_minutes": elapsed_minutes - queue_alert_minutes,
			})
	return {
		"queue_alert_minutes": queue_alert_minutes,
		"pause_alerts": pause_alerts,
		"queue_alerts": queue_alerts,
	}


@router.get("/queue")
async def list_pending_requests(db: DatabaseSession) -> list[dict]:
	requests = await db.execute(
		select(QueueRequest, Department)
		.join(Department, QueueRequest.department_id == Department.id)
		.where(QueueRequest.status == "waiting")
		.order_by(QueueRequest.created_at.asc(), QueueRequest.id.asc())
	)
	return [{
		"id": str(request.id),
		"requester_name": request.requester_name,
		"department": department.name,
		"reason": request.reason,
		"created_at": request.created_at,
	} for request, department in requests.all()]


@router.get("/conversations")
async def list_active_conversations(db: DatabaseSession) -> list[dict]:
	conversations = await db.scalars(
		select(Conversation)
		.options(selectinload(Conversation.department), selectinload(Conversation.agent))
		.where(Conversation.status == ConversationStatus.ACTIVE)
		.order_by(Conversation.created_at.desc())
	)
	return [{
		"id": str(conversation.id),
		"requester_name": conversation.requester_name,
		"agent_name": conversation.agent.full_name if conversation.agent else "Sin agente",
		"department": conversation.department.name,
		"reason": conversation.reason,
		"created_at": conversation.created_at,
	} for conversation in conversations.all()]


@router.patch("/users/{user_id}", response_model=UserAdminRead)
async def update_user(
	user_id: uuid.UUID,
	payload: UserUpdate,
	db: DatabaseSession,
	admin: User = Depends(get_admin_user),
) -> UserAdminRead:
	user = await db.scalar(select(User).options(selectinload(User.department)).where(User.id == user_id))
	if user is None:
		raise HTTPException(status_code=404, detail="Usuario no encontrado")
	changes = payload.model_dump(exclude_unset=True)
	if user.id == admin.id and changes.get("is_active") is False:
		raise HTTPException(status_code=409, detail="No puedes desactivar tu propia cuenta")
	removing_admin = user.role == UserRole.ADMIN and (
		changes.get("role") == UserRole.AGENT or changes.get("is_active") is False
	)
	if removing_admin:
		active_admins = await db.scalar(select(func.count(User.id)).where(
			User.role == UserRole.ADMIN,
			User.is_active.is_(True),
		))
		if active_admins <= 1:
			raise HTTPException(status_code=409, detail="No se puede quitar el único administrador activo")
	if "department" in changes:
		department = await db.scalar(select(Department).where(
			Department.slug == changes.pop("department"),
			Department.is_active.is_(True),
		))
		if department is None:
			raise HTTPException(status_code=404, detail="Departamento activo no encontrado")
		if department.id != user.department_id:
			active_chat = await db.scalar(select(Conversation.id).where(
				Conversation.agent_id == user.id,
				Conversation.status == ConversationStatus.ACTIVE,
			))
			if active_chat:
				raise HTTPException(status_code=409, detail="No se puede mover un usuario con una conversación activa")
		user.department = department
		user.department_id = department.id
	if "role" in changes and changes["role"] is not None:
		user.role = changes["role"]
	if "is_active" in changes and changes["is_active"] is not None:
		if not changes["is_active"]:
			active_chat = await db.scalar(select(Conversation.id).where(
				Conversation.agent_id == user.id,
				Conversation.status == ConversationStatus.ACTIVE,
			))
			if active_chat:
				raise HTTPException(status_code=409, detail="No se puede desactivar un usuario con una conversación activa")
		user.is_active = changes["is_active"]
		if not user.is_active:
			sessions = await db.scalars(select(AuthSession).where(AuthSession.user_id == user.id, AuthSession.revoked_at.is_(None)))
			for auth_session in sessions:
				auth_session.revoked_at = datetime.now(UTC)
	record_audit(db, "admin.user_updated", actor_user_id=admin.id, target_type="user", target_id=str(user.id), details={"fields": sorted(payload.model_fields_set)})
	await db.commit()
	await db.refresh(user)
	return serialize_admin_user(user)


@router.get("/departments")
async def list_departments(db: DatabaseSession) -> list[dict]:
	departments = await db.scalars(select(Department).order_by(Department.name))
	return [{"id": str(department.id), "slug": department.slug, "name": department.name, "active": department.is_active} for department in departments.all()]


@router.post("/departments", status_code=status.HTTP_201_CREATED)
async def create_department(payload: DepartmentCreate, db: DatabaseSession, admin: User = Depends(get_admin_user)) -> dict:
	department = Department(name=" ".join(payload.name.split()), slug=payload.slug)
	db.add(department)
	try:
		await db.flush()
	except IntegrityError as error:
		await db.rollback()
		raise HTTPException(status_code=409, detail="Ya existe un departamento con ese nombre o identificador") from error
	record_audit(db, "admin.department_created", actor_user_id=admin.id, target_type="department", target_id=payload.slug)
	await db.commit()
	return {"id": str(department.id), "slug": department.slug, "name": department.name}


@router.patch("/departments/{slug}")
async def update_department(slug: str, payload: DepartmentUpdate, db: DatabaseSession, admin: User = Depends(get_admin_user)) -> dict:
	department = await db.scalar(select(Department).where(Department.slug == slug))
	if department is None:
		raise HTTPException(status_code=404, detail="Departamento no encontrado")
	if payload.name is not None:
		department.name = payload.name.strip()
	if payload.active is not None:
		department.is_active = payload.active
	record_audit(db, "admin.department_updated", actor_user_id=admin.id, target_type="department", target_id=slug)
	await db.commit()
	return {"slug": department.slug, "name": department.name, "active": department.is_active}


@router.delete("/departments/{slug}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_department(slug: str, db: DatabaseSession, admin: User = Depends(get_admin_user)) -> None:
	department = await db.scalar(select(Department).where(Department.slug == slug))
	if department is None:
		raise HTTPException(status_code=404, detail="Departamento no encontrado")
	users_count = await db.scalar(select(func.count(User.id)).where(User.department_id == department.id))
	conversation_count = await db.scalar(select(func.count(Conversation.id)).where(Conversation.department_id == department.id))
	queue_count = await db.scalar(select(func.count(QueueRequest.id)).where(QueueRequest.department_id == department.id))
	if users_count or conversation_count or queue_count:
		raise HTTPException(status_code=409, detail="No se puede eliminar un departamento con usuarios o historial asociado; desactívalo en su lugar")
	record_audit(db, "admin.department_deleted", actor_user_id=admin.id, target_type="department", target_id=slug)
	await db.delete(department)
	await db.commit()


@router.get("/audit")
async def list_audit_logs(db: DatabaseSession, limit: int = 100) -> list[dict]:
	rows = await db.execute(
		select(AuditLog, User.full_name)
		.outerjoin(User, AuditLog.actor_user_id == User.id)
		.order_by(AuditLog.created_at.desc())
		.limit(min(max(limit, 1), 500))
	)
	return [{
		"id": str(item.id),
		"actor_user_id": str(item.actor_user_id) if item.actor_user_id else None,
		"actor_name": actor_name or "Sistema",
		"action": item.action,
		"target_type": item.target_type,
		"target_id": item.target_id,
		"details": item.details,
		"created_at": item.created_at,
	} for item, actor_name in rows.all()]
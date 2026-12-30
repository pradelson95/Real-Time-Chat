from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models.enums import AvailabilityStatus


class UserCreate(BaseModel):
    full_name: str = Field(min_length=3, max_length=120)
    email: str = Field(min_length=6, max_length=320, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    department: str = Field(min_length=2, max_length=64)
    password: str = Field(min_length=8, max_length=128)

    @field_validator("full_name")
    @classmethod
    def normalize_name(cls, value: str) -> str:
        normalized = " ".join(value.split())
        if len(normalized) < 3:
            raise ValueError("El nombre completo debe tener al menos 3 caracteres")
        return normalized

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        return value.strip().lower()


class LoginRequest(BaseModel):
    email: str = Field(min_length=6, max_length=320)
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        return value.strip().lower()


class UserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    full_name: str
    email: str
    department: str
    department_name: str
    availability_status: AvailabilityStatus
    role: str = "agent"
    lunch_limit_minutes: int = 60
    break_limit_minutes: int = 15
    pause_started_at: datetime | None = None


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    user: UserRead


class RefreshRequest(BaseModel):
    refresh_token: str = Field(min_length=32, max_length=200)


class DepartmentRead(BaseModel):
    slug: str
    name: str


class AvailabilityRead(BaseModel):
    available_count: int
    busy_count: int
    away_count: int = 0
    lunch_count: int = 0
    break_count: int = 0


class AvailabilityUpdate(BaseModel):
    status: AvailabilityStatus


class PauseLimitsUpdate(BaseModel):
    lunch_limit_minutes: int = Field(ge=1, le=480)
    break_limit_minutes: int = Field(ge=1, le=180)


class SystemSettingsUpdate(BaseModel):
    queue_alert_minutes: int = Field(ge=1, le=1440)
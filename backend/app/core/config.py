from functools import lru_cache

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "Chat privado en tiempo real"
    environment: str = "development"
    database_url: str = "sqlite+aiosqlite:///./private_chat.db"
    secret_key: str = "development-only-change-before-deployment"
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 60
    refresh_token_expire_days: int = 14
    bootstrap_admin_email: str = ""
    bootstrap_admin_password: str = ""
    bootstrap_admin_name: str = "Administración"
    rate_limit_requests: int = 120
    rate_limit_window_seconds: int = 60

    @model_validator(mode="after")
    def validate_production_secret(self) -> "Settings":
        if self.environment.lower() == "production" and (
            len(self.secret_key) < 32
            or "development-only" in self.secret_key
            or "replace-with" in self.secret_key
        ):
            raise ValueError("Configura una SECRET_KEY aleatoria de al menos 32 caracteres en producción")
        if self.access_token_expire_minutes < 1:
            raise ValueError("ACCESS_TOKEN_EXPIRE_MINUTES debe ser positivo")
        if self.refresh_token_expire_days < 1:
            raise ValueError("REFRESH_TOKEN_EXPIRE_DAYS debe ser positivo")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
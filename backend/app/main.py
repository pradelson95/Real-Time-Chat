from contextlib import asynccontextmanager
from collections import defaultdict, deque
from pathlib import Path
from threading import Lock
from time import monotonic

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.api.router import api_router
from app.core.config import settings
from app.db.init import initialize_database
from app.db.session import engine

PROJECT_ROOT = Path(__file__).resolve().parents[2]
FRONTEND_DIR = PROJECT_ROOT / "frontend"


@asynccontextmanager
async def lifespan(_: FastAPI):
    await initialize_database()
    yield
    await engine.dispose()


app = FastAPI(title=settings.app_name, lifespan=lifespan)
app.include_router(api_router, prefix="/api/v1")
_rate_windows: dict[str, deque[float]] = defaultdict(deque)
_rate_lock = Lock()


@app.middleware("http")
async def enforce_rate_limit(request: Request, call_next):
    path = request.url.path
    if path in {"/health", "/docs", "/openapi.json", "/redoc"}:
        return await call_next(request)

    client_ip = request.client.host if request.client else "unknown"
    is_auth = path.startswith("/api/v1/auth/")
    limit = 10 if is_auth else settings.rate_limit_requests
    window = 60.0 if is_auth else float(settings.rate_limit_window_seconds)
    key = f"{client_ip}:{'auth' if is_auth else 'api'}"
    now = monotonic()
    with _rate_lock:
        requests = _rate_windows[key]
        while requests and now - requests[0] > window:
            requests.popleft()
        if len(requests) >= limit:
            return JSONResponse(
                status_code=429,
                content={"detail": "Demasiadas solicitudes; inténtalo más tarde."},
                headers={"Retry-After": str(max(1, int(window - (now - requests[0]))))},
            )
        requests.append(now)
    return await call_next(request)


@app.get("/health", tags=["health"])
async def health_check() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/", include_in_schema=False)
async def frontend() -> FileResponse:
    return FileResponse(FRONTEND_DIR / "index.html")


app.mount("/assets", StaticFiles(directory=FRONTEND_DIR / "assets"), name="assets")

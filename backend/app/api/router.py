from fastapi import APIRouter

from app.api import admin, auth, conversations, departments, users, websockets

api_router = APIRouter()
api_router.include_router(auth.router)
api_router.include_router(departments.router)
api_router.include_router(conversations.router)
api_router.include_router(users.router)
api_router.include_router(websockets.router)
api_router.include_router(admin.router)
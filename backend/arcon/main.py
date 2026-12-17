"""FastAPI application. Locally it also serves the built interface."""
from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .config import get_settings
from .groq_client import GroqError
from .routes import groq_error_handler, router

app = FastAPI(title="ARCON", docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(router)
app.add_exception_handler(GroqError, groq_error_handler)

if not get_settings().on_vercel:
    # Refuse foreign Host headers locally (blocks DNS-rebinding attacks).
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "testserver"])
    dist = Path(__file__).resolve().parents[2] / "frontend" / "dist"
    if dist.is_dir():
        app.mount("/", StaticFiles(directory=dist, html=True), name="ui")

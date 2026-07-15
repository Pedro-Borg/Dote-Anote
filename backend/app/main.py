"""FastAPI application entrypoint.

Run (from the backend/ folder):
    uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
"""
from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import CORS_ORIGINS, gemini_configured
from .database import init_db
from .routes import meetings, transcription

app = FastAPI(
    title="Dote-anote API",
    description="Meeting recording -> Gemini transcription + formal minutes.",
    version="1.0.0",
)

# --- CORS -------------------------------------------------------------------
# Local development configuration. For PRODUCTION: restrict allow_origins to
# your real deployed frontend origin(s) and avoid the wildcard fallback below.
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    # Capacitor Android apps send requests from origin "http://localhost" or
    # "https://localhost" (WebView) and "capacitor://localhost". The regex keeps
    # local dev + on-device WebView working. TIGHTEN THIS IN PRODUCTION.
    allow_origin_regex=r"^(https?|capacitor)://(localhost|127\.0\.0\.1|10\.0\.2\.2)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def _startup() -> None:
    init_db()


@app.get("/health", tags=["health"])
def health() -> dict[str, object]:
    return {"status": "ok", "gemini_configured": gemini_configured()}


app.include_router(meetings.router)
app.include_router(transcription.router)

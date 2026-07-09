"""Central configuration. Loads environment from backend/.env.

SECURITY: GEMINI_API_KEY lives here and is read ONLY on the backend.
It must never be shipped to the frontend, the Android app, or capacitor.config.
"""
from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

# backend/  (two levels up from this file: app/config.py -> app -> backend)
BASE_DIR = Path(__file__).resolve().parent.parent

# Load backend/.env if present (does nothing in production if you inject real env vars).
load_dotenv(BASE_DIR / ".env")

# --- Storage layout ---------------------------------------------------------
STORAGE_DIR = BASE_DIR / "storage"
AUDIO_DIR = STORAGE_DIR / "audio"
RESULTS_DIR = STORAGE_DIR / "results"
DB_PATH = BASE_DIR / "meetings.db"

for _d in (AUDIO_DIR, RESULTS_DIR):
    _d.mkdir(parents=True, exist_ok=True)

# --- Gemini -----------------------------------------------------------------
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip()

# --- Server / CORS ----------------------------------------------------------
HOST = os.getenv("HOST", "0.0.0.0")
PORT = int(os.getenv("PORT", "8000"))

_default_origins = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173"
CORS_ORIGINS = [
    o.strip() for o in os.getenv("CORS_ORIGINS", _default_origins).split(",") if o.strip()
]

# Accepted upload formats (extension -> mime type sent to Gemini).
SUPPORTED_AUDIO = {
    ".m4a": "audio/mp4",
    ".mp4": "audio/mp4",
    ".wav": "audio/wav",
    ".webm": "audio/webm",
    ".mp3": "audio/mp3",
    ".ogg": "audio/ogg",
    ".aac": "audio/aac",
}


def gemini_configured() -> bool:
    """True when a real key is present (not the placeholder from .env.example)."""
    return bool(GEMINI_API_KEY) and GEMINI_API_KEY != "PUT_MY_GEMINI_API_KEY_HERE"

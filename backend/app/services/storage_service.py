"""Filesystem storage: audio files + processed JSON results. UUID-based ids."""
from __future__ import annotations

import json
import uuid
from pathlib import Path
from typing import Any

from ..config import AUDIO_DIR, RESULTS_DIR


def new_meeting_id() -> str:
    return str(uuid.uuid4())


def audio_path(meeting_id: str, extension: str) -> Path:
    ext = extension if extension.startswith(".") else f".{extension}"
    return AUDIO_DIR / f"{meeting_id}{ext.lower()}"


def save_audio(meeting_id: str, extension: str, data: bytes) -> Path:
    """Persist raw audio bytes; returns the absolute path."""
    path = audio_path(meeting_id, extension)
    path.write_bytes(data)
    return path


def save_result(meeting_id: str, payload: dict[str, Any]) -> Path:
    """Persist the full processed result (transcription + minutes) as JSON."""
    path = RESULTS_DIR / f"{meeting_id}.json"
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return path


def load_result(meeting_id: str) -> dict[str, Any] | None:
    path = RESULTS_DIR / f"{meeting_id}.json"
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))

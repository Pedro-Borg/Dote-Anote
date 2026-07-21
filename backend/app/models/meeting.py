"""Meeting ORM model + Pydantic schemas.

The DB stores transcription/minutes as JSON strings; the API layer parses them
back into structured JSON so the response matches the agreed contract exactly.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any, Optional

from pydantic import BaseModel, Field
from sqlalchemy import DateTime, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..database import Base

# --- Meeting status lifecycle ----------------------------------------------
STATUS_CREATED = "created"
STATUS_RECORDING = "recording"
STATUS_AUDIO_UPLOADED = "audio_uploaded"
STATUS_PROCESSING = "processing"
STATUS_COMPLETED = "completed"
STATUS_FAILED = "failed"

VALID_STATUSES = {
    STATUS_CREATED,
    STATUS_RECORDING,
    STATUS_AUDIO_UPLOADED,
    STATUS_PROCESSING,
    STATUS_COMPLETED,
    STATUS_FAILED,
}


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Meeting(Base):
    __tablename__ = "meetings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    title: Mapped[str] = mapped_column(String(255), default="Reunião sem título")
    status: Mapped[str] = mapped_column(String(32), default=STATUS_CREATED, index=True)

    audio_file: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    audio_mime: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)

    # JSON serialized as text (SQLite has no rich JSON typing we need here).
    transcription_json: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    minutes_json: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=_utcnow, onupdate=_utcnow
    )

    # -- helpers -------------------------------------------------------------
    def _parse(self, raw: Optional[str], default: Any) -> Any:
        if not raw:
            return default
        try:
            return json.loads(raw)
        except (ValueError, TypeError):
            return default

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "title": self.title,
            "status": self.status,
            "audio_file": self.audio_file,
            "transcription": self._parse(self.transcription_json, []),
            "minutes": self._parse(self.minutes_json, None),
            "error": self.error,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }


# --- Pydantic request/response schemas -------------------------------------
class MeetingCreate(BaseModel):
    title: str = Field(default="Reunião sem título", max_length=255)


class ProviderSettingsIn(BaseModel):
    """Per-request transcription provider config sent by the device.

    All fields optional; when absent the backend falls back to its Gemini .env
    configuration (original behaviour). The api_key is never logged or persisted.
    """
    provider: Optional[str] = None  # gemini | openai | groq | claude | openrouter | custom
    api_key: Optional[str] = None
    base_url: Optional[str] = None
    model: Optional[str] = None
    temperature: Optional[float] = None  # 0.0 - 2.0
    language: Optional[str] = None  # auto | pt | en | es


class TranscriptionSegment(BaseModel):
    speaker: str = "Pessoa 1"
    start: str = "00:00:00"
    end: str = "00:00:00"
    text: str = ""


class ActionItem(BaseModel):
    task: str = ""
    responsible: str = ""
    deadline: str = ""


class Minutes(BaseModel):
    title: str = "Ata da Reunião"
    objective: str = ""
    summary: str = ""
    participants: list[str] = Field(default_factory=list)
    key_points: list[str] = Field(default_factory=list)
    decisions: list[str] = Field(default_factory=list)
    action_items: list[ActionItem] = Field(default_factory=list)
    risks: list[str] = Field(default_factory=list)
    pending_items: list[str] = Field(default_factory=list)


class MeetingOut(BaseModel):
    id: str
    title: str
    status: str
    audio_file: Optional[str] = None
    transcription: list[TranscriptionSegment] = Field(default_factory=list)
    minutes: Optional[Minutes] = None
    error: Optional[str] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None

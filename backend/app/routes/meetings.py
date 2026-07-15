"""Meeting API routes.

Endpoints:
    POST   /api/meetings                     create a meeting record
    POST   /api/meetings/{id}/audio          upload audio (multipart/form-data)
    POST   /api/meetings/{id}/process        process audio with Gemini (async)
    GET    /api/meetings/{id}                status + transcription + minutes
    GET    /api/meetings                     list all meetings
"""
from __future__ import annotations

import os
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Body, Depends, File, HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import SessionLocal, get_db
from ..models.meeting import (
    Meeting,
    MeetingCreate,
    MeetingOut,
    ProviderSettingsIn,
    STATUS_AUDIO_UPLOADED,
    STATUS_COMPLETED,
    STATUS_CREATED,
    STATUS_FAILED,
    STATUS_PROCESSING,
)
from ..services import audio_service, storage_service, transcription_service
from ..services.transcription_service import PROVIDER_GEMINI, ProviderConfig

router = APIRouter(prefix="/api/meetings", tags=["meetings"])


def _get_or_404(db: Session, meeting_id: str) -> Meeting:
    meeting = db.get(Meeting, meeting_id)
    if meeting is None:
        raise HTTPException(status_code=404, detail="Meeting not found")
    return meeting


# ---------------------------------------------------------------------------
# Background processing job
# ---------------------------------------------------------------------------
def _process_meeting(meeting_id: str, provider_cfg: Optional[dict] = None) -> None:
    """Runs off the request thread. Uses its own DB session."""
    db = SessionLocal()
    try:
        meeting = db.get(Meeting, meeting_id)
        if meeting is None or not meeting.audio_file:
            return

        extension = os.path.splitext(meeting.audio_file)[1]
        cfg = ProviderConfig(**(provider_cfg or {}))

        # 1) Transcription (selected provider, or Gemini .env fallback)
        transcription = transcription_service.transcribe(meeting.audio_file, extension, cfg)

        # 2) Minutes (based only on the transcription)
        minutes = transcription_service.generate_minutes(transcription, cfg)

        # 3) Persist result JSON to storage/results + DB
        result_payload = {
            "id": meeting.id,
            "title": meeting.title,
            "transcription": transcription,
            "minutes": minutes,
        }
        storage_service.save_result(meeting.id, result_payload)

        import json as _json

        meeting.transcription_json = _json.dumps(transcription, ensure_ascii=False)
        meeting.minutes_json = _json.dumps(minutes, ensure_ascii=False)
        meeting.status = STATUS_COMPLETED
        meeting.error = None
        db.commit()
    except Exception as exc:  # noqa: BLE001 - record failure, don't crash worker
        db.rollback()
        meeting = db.get(Meeting, meeting_id)
        if meeting is not None:
            meeting.status = STATUS_FAILED
            meeting.error = str(exc)
            db.commit()
    finally:
        db.close()


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------
@router.post("", response_model=MeetingOut, status_code=201)
def create_meeting(payload: MeetingCreate, db: Session = Depends(get_db)) -> MeetingOut:
    meeting = Meeting(
        id=storage_service.new_meeting_id(),
        title=payload.title,
        status=STATUS_CREATED,
    )
    db.add(meeting)
    db.commit()
    return MeetingOut(**meeting.to_dict())


@router.post("/{meeting_id}/audio", response_model=MeetingOut)
async def upload_audio(
    meeting_id: str,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
) -> MeetingOut:
    meeting = _get_or_404(db, meeting_id)

    try:
        extension = audio_service.resolve_extension(file)
    except audio_service.UnsupportedAudioError as exc:
        raise HTTPException(status_code=415, detail=str(exc)) from exc

    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Empty audio upload.")

    path = storage_service.save_audio(meeting_id, extension, data)
    meeting.audio_file = str(path)
    meeting.audio_mime = audio_service.mime_for(extension)
    meeting.status = STATUS_AUDIO_UPLOADED
    db.commit()
    return MeetingOut(**meeting.to_dict())


@router.post("/{meeting_id}/process", response_model=MeetingOut)
def process_meeting(
    meeting_id: str,
    background_tasks: BackgroundTasks,
    settings: Optional[ProviderSettingsIn] = Body(default=None),
    db: Session = Depends(get_db),
) -> MeetingOut:
    meeting = _get_or_404(db, meeting_id)
    if not meeting.audio_file:
        raise HTTPException(
            status_code=409, detail="No audio uploaded for this meeting yet."
        )

    cfg = ProviderConfig(**(settings.model_dump() if settings else {}))

    # Fail fast (before returning) with a clear, actionable message about the key.
    if cfg.provider == PROVIDER_GEMINI and not cfg.api_key:
        from ..config import gemini_configured

        if not gemini_configured():
            raise HTTPException(
                status_code=503,
                detail=(
                    "No transcription API key configured. Open Settings > "
                    "Transcription API and add your API key, or set GEMINI_API_KEY "
                    "in backend/.env."
                ),
            )
    elif cfg.provider != PROVIDER_GEMINI and not cfg.api_key:
        raise HTTPException(
            status_code=400,
            detail=(
                "No API key configured for the selected provider. Open Settings > "
                "Transcription API and add your API key."
            ),
        )

    meeting.status = STATUS_PROCESSING
    meeting.error = None
    db.commit()

    # Pass a plain dict to the background task (never logged).
    background_tasks.add_task(_process_meeting, meeting_id, cfg_to_dict(cfg))
    return MeetingOut(**meeting.to_dict())


def cfg_to_dict(cfg: ProviderConfig) -> dict:
    return {
        "provider": cfg.provider,
        "api_key": cfg.api_key,
        "base_url": cfg.base_url,
        "model": cfg.model,
        "temperature": cfg.temperature,
        "language": cfg.language,
    }


@router.get("/{meeting_id}", response_model=MeetingOut)
def get_meeting(meeting_id: str, db: Session = Depends(get_db)) -> MeetingOut:
    meeting = _get_or_404(db, meeting_id)
    return MeetingOut(**meeting.to_dict())


@router.get("", response_model=list[MeetingOut])
def list_meetings(db: Session = Depends(get_db)) -> list[MeetingOut]:
    rows = db.scalars(select(Meeting).order_by(Meeting.created_at.desc())).all()
    return [MeetingOut(**m.to_dict()) for m in rows]

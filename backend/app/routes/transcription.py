"""Transcription provider configuration endpoints.

    POST /api/transcription/test   validate provider connectivity + API key

The API key is received in the request body, used only to authenticate the
test call, and never logged or persisted.
"""
from __future__ import annotations

from fastapi import APIRouter, HTTPException

from ..models.meeting import ProviderSettingsIn
from ..services import transcription_service
from ..services.transcription_service import ProviderConfig

router = APIRouter(prefix="/api/transcription", tags=["transcription"])


@router.post("/test")
def test_connection(settings: ProviderSettingsIn) -> dict:
    cfg = ProviderConfig(**settings.model_dump())
    try:
        transcription_service.ping(cfg)
    except Exception as exc:  # noqa: BLE001 - surface a clean message to the client
        # str(exc) carries provider/HTTP detail only; the key lives in headers.
        raise HTTPException(status_code=400, detail=str(exc)) from None
    return {"ok": True, "provider": cfg.provider}

"""Transcription provider configuration endpoints.

    POST /api/transcription/test     validate provider connectivity + API key
    POST /api/transcription/process  transcribe + generate minutes from audio file

The API key is received in the request body, used only to authenticate the
test call, and never logged or persisted.
"""
from __future__ import annotations

from fastapi import APIRouter, HTTPException, UploadFile, File, Form
from io import BytesIO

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


@router.post("/process")
async def process_audio(
    audio: UploadFile = File(...),
    provider: str = Form(...),
    api_key: str = Form(...),
    model: str = Form(default=""),
    language: str = Form(default="auto"),
    temperature: float = Form(default=None),
    base_url: str = Form(default=""),
) -> dict:
    """Process audio file: transcribe + generate minutes.

    Returns: {"transcription": [...], "minutes": {...}, "error": null}
    """
    try:
        # Read audio file into memory
        audio_bytes = await audio.read()
        audio_file = audio.filename or "audio"

        # Get file extension for determining format
        import mimetypes
        mime_type = audio.content_type or mimetypes.guess_type(audio_file)[0] or "audio/mp4"

        # Determine extension from mime type
        ext_map = {
            "audio/mp3": "mp3",
            "audio/mpeg": "mp3",
            "audio/wav": "wav",
            "audio/webm": "webm",
            "audio/mp4": "m4a",
            "audio/x-m4a": "m4a",
            "audio/aac": "aac",
        }
        ext = ext_map.get(mime_type, mime_type.split("/")[-1] or "mp3")

        # Create config
        cfg = ProviderConfig(
            provider=provider,
            api_key=api_key,
            base_url=base_url,
            model=model,
            temperature=temperature,
            language=language,
        )

        # Write temp file
        import tempfile
        with tempfile.NamedTemporaryFile(suffix=f".{ext}", delete=False) as tmp:
            tmp.write(audio_bytes)
            tmp_path = tmp.name

        try:
            # Transcribe
            transcription = transcription_service.transcribe(tmp_path, ext, cfg)

            # Generate minutes
            minutes = transcription_service.generate_minutes(transcription, cfg)

            return {
                "transcription": transcription,
                "minutes": minutes,
                "error": None,
            }
        finally:
            import os
            try:
                os.unlink(tmp_path)
            except Exception:
                pass

    except Exception as exc:
        error_msg = str(exc)
        raise HTTPException(status_code=400, detail=error_msg) from None

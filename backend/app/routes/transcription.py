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


def _get_audio_ext(mime_type: str) -> str:
    """Get file extension from MIME type."""
    ext_map = {
        "audio/mp3": "mp3",
        "audio/mpeg": "mp3",
        "audio/wav": "wav",
        "audio/webm": "webm",
        "audio/mp4": "m4a",
        "audio/x-m4a": "m4a",
        "audio/aac": "aac",
    }
    return ext_map.get(mime_type, mime_type.split("/")[-1] or "mp3")


async def _process_audio_file(tmp_path: str, ext: str, cfg: ProviderConfig) -> dict:
    """Process single audio file: transcribe + generate minutes."""
    transcription = transcription_service.transcribe(tmp_path, ext, cfg)
    minutes = transcription_service.generate_minutes(transcription, cfg)
    return {
        "transcription": transcription,
        "minutes": minutes,
    }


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
        import mimetypes
        import tempfile
        import os

        # Read audio file into memory
        audio_bytes = await audio.read()
        audio_file = audio.filename or "audio"

        # Get file extension for determining format
        mime_type = audio.content_type or mimetypes.guess_type(audio_file)[0] or "audio/mp4"
        ext = _get_audio_ext(mime_type)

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
        with tempfile.NamedTemporaryFile(suffix=f".{ext}", delete=False) as tmp:
            tmp.write(audio_bytes)
            tmp_path = tmp.name

        try:
            result = await _process_audio_file(tmp_path, ext, cfg)
            return {
                "transcription": result["transcription"],
                "minutes": result["minutes"],
                "error": None,
            }
        finally:
            try:
                os.unlink(tmp_path)
            except Exception:
                pass

    except Exception as exc:
        error_msg = str(exc)
        raise HTTPException(status_code=400, detail=error_msg) from None


@router.post("/split-process")
async def split_process_audio(
    audio: UploadFile = File(...),
    provider: str = Form(...),
    api_key: str = Form(...),
    model: str = Form(default=""),
    language: str = Form(default="auto"),
    temperature: float = Form(default=None),
    base_url: str = Form(default=""),
    chunk_size_seconds: int = Form(default=2700),  # 45 minutes default
) -> dict:
    """Split large audio into chunks and process each separately.

    Combines all transcriptions into final result.
    Returns: {"transcription": [...], "minutes": {...}, "chunks_processed": N}
    """
    try:
        import mimetypes
        import tempfile
        import os

        audio_bytes = await audio.read()
        audio_file = audio.filename or "audio"
        mime_type = audio.content_type or mimetypes.guess_type(audio_file)[0] or "audio/mp4"
        ext = _get_audio_ext(mime_type)

        cfg = ProviderConfig(
            provider=provider,
            api_key=api_key,
            base_url=base_url,
            model=model,
            temperature=temperature,
            language=language,
        )

        # Simple chunking by byte size estimate
        # Rough: 128kbps = 16KB/sec, so chunk_size_seconds * 16000 bytes
        bytes_per_sec = 16000  # Rough estimate for typical audio bitrate
        chunk_bytes = chunk_size_seconds * bytes_per_sec

        # Split audio bytes into chunks
        audio_chunks = []
        for i in range(0, len(audio_bytes), chunk_bytes):
            chunk = audio_bytes[i : i + chunk_bytes]
            audio_chunks.append(chunk)

        # Process each chunk
        all_transcriptions = []
        for idx, chunk_bytes_data in enumerate(audio_chunks):
            with tempfile.NamedTemporaryFile(suffix=f".{ext}", delete=False) as tmp:
                tmp.write(chunk_bytes_data)
                tmp_path = tmp.name

            try:
                result = await _process_audio_file(tmp_path, ext, cfg)
                all_transcriptions.extend(result["transcription"])
            finally:
                try:
                    os.unlink(tmp_path)
                except Exception:
                    pass

        # Generate final minutes from combined transcription
        final_minutes = transcription_service.generate_minutes(
            all_transcriptions, cfg
        )

        return {
            "transcription": all_transcriptions,
            "minutes": final_minutes,
            "chunks_processed": len(audio_chunks),
            "error": None,
        }

    except Exception as exc:
        error_msg = str(exc)
        raise HTTPException(status_code=400, detail=error_msg) from None

"""Gemini integration: audio -> transcription -> formal meeting minutes.

All Gemini calls happen here, on the backend only. The API key is read from
config (which loads it from the backend .env). It is never exposed to clients.

The google-genai SDK is imported lazily so the rest of the app can be imported
(and unit-smoke-tested) even before dependencies are installed.
"""
from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

from ..config import GEMINI_MODEL, gemini_configured, GEMINI_API_KEY
from .audio_service import mime_for

# ---------------------------------------------------------------------------
# Prompts (verbatim from the product specification)
# ---------------------------------------------------------------------------
TRANSCRIPTION_PROMPT = """You are a professional meeting transcription assistant.

Transcribe the provided audio in Brazilian Portuguese.
Identify different speakers as "Pessoa 1", "Pessoa 2", "Pessoa 3", etc.
Keep the transcription faithful to what was said.
Do not invent information.
Include timestamps whenever possible.
Preserve the meaning of the conversation, including interruptions and important context.
Return only valid JSON.

Use this exact JSON structure:
{
"transcription": [
{
"speaker": "Pessoa 1",
"start": "00:00:00",
"end": "00:00:10",
"text": "..."
}
]
}"""

MINUTES_PROMPT = """You are a professional meeting minutes assistant.

Based only on the transcription below, generate formal meeting minutes in Brazilian Portuguese.
Do not invent information.
If something was not mentioned, leave it empty or write "Não mencionado".

Return only valid JSON.

Use this exact JSON structure:
{
"title": "Ata da Reunião",
"objective": "",
"summary": "",
"participants": [],
"key_points": [],
"decisions": [],
"action_items": [
{
"task": "",
"responsible": "",
"deadline": ""
}
],
"risks": [],
"pending_items": []
}"""


class GeminiError(RuntimeError):
    pass


def _client():
    if not gemini_configured():
        raise GeminiError(
            "GEMINI_API_KEY is not set. Copy backend/.env.example to backend/.env "
            "and add your real key."
        )
    try:
        from google import genai  # lazy import
    except ImportError as exc:  # pragma: no cover
        raise GeminiError(
            "google-genai is not installed. Run: pip install -r requirements.txt"
        ) from exc
    return genai.Client(api_key=GEMINI_API_KEY)


def _extract_json(text: str) -> Any:
    """Parse model output as JSON, tolerating ```json fences / stray prose."""
    if not text:
        raise GeminiError("Empty response from Gemini.")
    cleaned = text.strip()
    if cleaned.startswith("```"):
        # strip leading ```json / ``` and trailing ```
        cleaned = cleaned.split("```", 2)
        cleaned = cleaned[1] if len(cleaned) > 1 else text
        if cleaned.lstrip().lower().startswith("json"):
            cleaned = cleaned.lstrip()[4:]
        cleaned = cleaned.rsplit("```", 1)[0]
    cleaned = cleaned.strip()
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        # last resort: grab the outermost {...}
        start, end = cleaned.find("{"), cleaned.rfind("}")
        if start != -1 and end != -1 and end > start:
            return json.loads(cleaned[start : end + 1])
        raise GeminiError(f"Gemini did not return valid JSON: {text[:500]}")


def _upload_audio(client, path: Path, mime: str):
    """Upload via the Files API and wait until the file is ACTIVE."""
    uploaded = client.files.upload(
        file=str(path), config={"mime_type": mime}
    )
    # Audio needs to finish server-side processing before generateContent.
    deadline = 120  # seconds
    waited = 0
    while getattr(uploaded.state, "name", str(uploaded.state)) == "PROCESSING":
        if waited >= deadline:
            raise GeminiError("Timed out waiting for Gemini to process the audio file.")
        time.sleep(2)
        waited += 2
        uploaded = client.files.get(name=uploaded.name)
    if getattr(uploaded.state, "name", str(uploaded.state)) == "FAILED":
        raise GeminiError("Gemini failed to process the uploaded audio file.")
    return uploaded


def transcribe(audio_file: str, extension: str) -> list[dict[str, Any]]:
    """Return a list of transcription segments (speaker/start/end/text)."""
    client = _client()
    path = Path(audio_file)
    if not path.exists():
        raise GeminiError(f"Audio file not found: {audio_file}")

    uploaded = _upload_audio(client, path, mime_for(extension))
    resp = client.models.generate_content(
        model=GEMINI_MODEL,
        contents=[TRANSCRIPTION_PROMPT, uploaded],
        config={"response_mime_type": "application/json"},
    )
    data = _extract_json(resp.text)
    segments = data.get("transcription", data) if isinstance(data, dict) else data
    if not isinstance(segments, list):
        raise GeminiError("Transcription response missing 'transcription' array.")
    return segments


def generate_minutes(transcription: list[dict[str, Any]]) -> dict[str, Any]:
    """Return formal meeting minutes derived only from the transcription."""
    client = _client()
    transcript_text = json.dumps(
        {"transcription": transcription}, ensure_ascii=False, indent=2
    )
    resp = client.models.generate_content(
        model=GEMINI_MODEL,
        contents=[MINUTES_PROMPT, "\n\nTranscription:\n" + transcript_text],
        config={"response_mime_type": "application/json"},
    )
    data = _extract_json(resp.text)
    if not isinstance(data, dict):
        raise GeminiError("Minutes response was not a JSON object.")
    return data

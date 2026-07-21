"""Provider-agnostic transcription + minutes dispatch.

The device may send a per-request provider configuration (provider, api_key,
base_url, model). When none is sent, we fall back to the backend Gemini .env
config, preserving the original behaviour exactly.

Providers:
  - gemini  : Google Gemini (native audio). Default.
  - openai  : OpenAI-compatible API (audio via /v1/audio/transcriptions,
              minutes via /v1/chat/completions).
  - custom  : same protocol as openai, with a user-supplied base_url.
  - claude  : Anthropic Messages API. Generates minutes from text. Anthropic
              has no audio input, so audio transcription is not supported and
              raises a clear, actionable error.

Only stdlib HTTP (urllib) is used for OpenAI/Anthropic so no new backend
dependency is introduced. The api_key is never written to logs.
"""
from __future__ import annotations

import json
import mimetypes
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Optional

from . import gemini_service
from .audio_service import mime_for

PROVIDER_GEMINI = "gemini"
PROVIDER_OPENAI = "openai"
PROVIDER_GROQ = "groq"
PROVIDER_CLAUDE = "claude"
PROVIDER_OPENROUTER = "openrouter"
PROVIDER_CUSTOM = "custom"

VALID_PROVIDERS = {
    PROVIDER_GEMINI, PROVIDER_OPENAI, PROVIDER_GROQ, PROVIDER_CLAUDE, PROVIDER_OPENROUTER, PROVIDER_CUSTOM,
}

# Providers that use the OpenAI-compatible /v1/chat/completions protocol for minutes.
_OPENAI_COMPATIBLE = {PROVIDER_OPENAI, PROVIDER_GROQ, PROVIDER_OPENROUTER, PROVIDER_CUSTOM}

# Providers that transcribe audio via the OpenAI-compatible Whisper endpoint.
_WHISPER_PROVIDERS = {PROVIDER_OPENAI, PROVIDER_GROQ, PROVIDER_CUSTOM}

_DEFAULT_BASE = {
    PROVIDER_OPENAI: "https://api.openai.com",
    PROVIDER_GROQ: "https://api.groq.com/openai",
    PROVIDER_CLAUDE: "https://api.anthropic.com",
    PROVIDER_OPENROUTER: "https://openrouter.ai/api",
}

# Default speech-to-text model per Whisper provider.
_STT_MODEL = {
    PROVIDER_GROQ: "whisper-large-v3-turbo",
    PROVIDER_OPENAI: "whisper-1",
}
_HTTP_TIMEOUT = 180


class TranscriptionError(RuntimeError):
    pass


class ProviderConfig:
    """Normalized provider settings coming from the device (all optional)."""

    def __init__(
        self,
        provider: Optional[str] = None,
        api_key: Optional[str] = None,
        base_url: Optional[str] = None,
        model: Optional[str] = None,
        temperature: Optional[float] = None,
        language: Optional[str] = None,
    ) -> None:
        self.provider = (provider or PROVIDER_GEMINI).strip().lower()
        if self.provider not in VALID_PROVIDERS:
            self.provider = PROVIDER_GEMINI
        self.api_key = (api_key or "").strip()
        self.base_url = (base_url or "").strip().rstrip("/")
        self.model = (model or "").strip()
        try:
            self.temperature = None if temperature is None else float(temperature)
        except (TypeError, ValueError):
            self.temperature = None
        self.language = (language or "").strip().lower() or None

    def resolved_base(self) -> str:
        if self.base_url:
            return self.base_url
        base = _DEFAULT_BASE.get(self.provider)
        if not base:
            raise TranscriptionError(
                "API Base URL is required for the Custom provider."
            )
        return base


# ---------------------------------------------------------------------------
# Public API (used by routes)
# ---------------------------------------------------------------------------
def transcribe(audio_file: str, extension: str, cfg: ProviderConfig) -> list[dict[str, Any]]:
    if cfg.provider == PROVIDER_GEMINI:
        return gemini_service.transcribe(
            audio_file, extension,
            api_key=cfg.api_key or None, model=cfg.model or None,
            temperature=cfg.temperature, language=cfg.language,
        )
    if cfg.provider in _WHISPER_PROVIDERS:
        return _openai_transcribe(audio_file, extension, cfg)
    if cfg.provider in (PROVIDER_CLAUDE, PROVIDER_OPENROUTER):
        name = "Claude (Anthropic)" if cfg.provider == PROVIDER_CLAUDE else "OpenRouter"
        raise TranscriptionError(
            f"{name} does not support audio transcription via this backend. Choose "
            "Gemini, Groq or OpenAI for transcription (this provider can still generate "
            "minutes from an existing transcription)."
        )
    raise TranscriptionError(f"Unknown provider: {cfg.provider}")


def generate_minutes(transcription: list[dict[str, Any]], cfg: ProviderConfig) -> dict[str, Any]:
    if cfg.provider == PROVIDER_GEMINI:
        return gemini_service.generate_minutes(
            transcription,
            api_key=cfg.api_key or None, model=cfg.model or None,
            temperature=cfg.temperature, language=cfg.language,
        )
    if cfg.provider in _OPENAI_COMPATIBLE:
        return _openai_minutes(transcription, cfg)
    if cfg.provider == PROVIDER_CLAUDE:
        return _claude_minutes(transcription, cfg)
    raise TranscriptionError(f"Unknown provider: {cfg.provider}")


def ping(cfg: ProviderConfig) -> None:
    """Validate connectivity + auth for the Test button. Raises on failure."""
    if cfg.provider == PROVIDER_GEMINI:
        gemini_service.ping(api_key=cfg.api_key or None, model=cfg.model or None)
        return
    if not cfg.api_key:
        raise TranscriptionError("API Key is required for this provider.")
    if cfg.provider in _OPENAI_COMPATIBLE:
        _http_json(
            f"{cfg.resolved_base()}/v1/chat/completions",
            {"Authorization": f"Bearer {cfg.api_key}", "Content-Type": "application/json"},
            {
                "model": cfg.model or "gpt-4o-mini",
                "messages": [{"role": "user", "content": "ping"}],
                "max_tokens": 1,
            },
        )
        return
    if cfg.provider == PROVIDER_CLAUDE:
        _http_json(
            f"{cfg.resolved_base()}/v1/messages",
            {
                "x-api-key": cfg.api_key,
                "anthropic-version": "2023-06-01",
                "Content-Type": "application/json",
            },
            {
                "model": cfg.model or "claude-3-5-sonnet-20241022",
                "max_tokens": 1,
                "messages": [{"role": "user", "content": "ping"}],
            },
        )
        return


# ---------------------------------------------------------------------------
# OpenAI-compatible
# ---------------------------------------------------------------------------
def _openai_transcribe(audio_file: str, extension: str, cfg: ProviderConfig) -> list[dict[str, Any]]:
    if not cfg.api_key:
        raise TranscriptionError("API Key is required for the OpenAI/Groq/Custom provider.")
    path = Path(audio_file)
    if not path.exists():
        raise TranscriptionError(f"Audio file not found: {audio_file}")

    url = f"{cfg.resolved_base()}/v1/audio/transcriptions"
    # cfg.model drives the chat/minutes step; audio uses a dedicated speech-to-text
    # model per provider (Groq: whisper-large-v3-turbo; OpenAI: whisper-1).
    stt_model = _STT_MODEL.get(cfg.provider) or cfg.model or "whisper-1"
    resp = _http_multipart(
        url,
        {"Authorization": f"Bearer {cfg.api_key}"},
        fields={"model": stt_model, "response_format": "verbose_json"},
        file_field="file",
        file_path=path,
        file_mime=mime_for(extension),
    )
    segments_in = resp.get("segments") or []
    if segments_in:
        return [
            {
                "speaker": "Pessoa 1",
                "start": _secs_to_hms(seg.get("start", 0)),
                "end": _secs_to_hms(seg.get("end", 0)),
                "text": (seg.get("text") or "").strip(),
            }
            for seg in segments_in
        ]
    # Fallback: plain text with no segment timing.
    text = (resp.get("text") or "").strip()
    return [{"speaker": "Pessoa 1", "start": "00:00:00", "end": "00:00:00", "text": text}]


def _openai_minutes(transcription: list[dict[str, Any]], cfg: ProviderConfig) -> dict[str, Any]:
    if not cfg.api_key:
        raise TranscriptionError("API Key is required for the OpenAI/Custom provider.")
    transcript_text = json.dumps({"transcription": transcription}, ensure_ascii=False, indent=2)
    body = {
        "model": cfg.model or "gpt-4o-mini",
        "messages": [
            {"role": "system", "content": gemini_service.MINUTES_PROMPT + gemini_service.lang_hint(cfg.language)},
            {"role": "user", "content": "Transcription:\n" + transcript_text},
        ],
        "response_format": {"type": "json_object"},
    }
    if cfg.temperature is not None:
        body["temperature"] = cfg.temperature
    resp = _http_json(
        f"{cfg.resolved_base()}/v1/chat/completions",
        {"Authorization": f"Bearer {cfg.api_key}", "Content-Type": "application/json"},
        body,
    )
    try:
        content = resp["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError) as exc:
        raise TranscriptionError("Unexpected OpenAI response shape.") from exc
    data = gemini_service._extract_json(content)
    if not isinstance(data, dict):
        raise TranscriptionError("Minutes response was not a JSON object.")
    return data


# ---------------------------------------------------------------------------
# Anthropic (Claude) — minutes only
# ---------------------------------------------------------------------------
def _claude_minutes(transcription: list[dict[str, Any]], cfg: ProviderConfig) -> dict[str, Any]:
    if not cfg.api_key:
        raise TranscriptionError("API Key is required for the Claude provider.")
    transcript_text = json.dumps({"transcription": transcription}, ensure_ascii=False, indent=2)
    body = {
        "model": cfg.model or "claude-3-5-sonnet-20241022",
        "max_tokens": 4096,
        "system": gemini_service.MINUTES_PROMPT + gemini_service.lang_hint(cfg.language),
        "messages": [
            {"role": "user", "content": "Transcription:\n" + transcript_text},
        ],
    }
    if cfg.temperature is not None:
        body["temperature"] = cfg.temperature
    resp = _http_json(
        f"{cfg.resolved_base()}/v1/messages",
        {
            "x-api-key": cfg.api_key,
            "anthropic-version": "2023-06-01",
            "Content-Type": "application/json",
        },
        body,
    )
    try:
        content = resp["content"][0]["text"]
    except (KeyError, IndexError, TypeError) as exc:
        raise TranscriptionError("Unexpected Anthropic response shape.") from exc
    data = gemini_service._extract_json(content)
    if not isinstance(data, dict):
        raise TranscriptionError("Minutes response was not a JSON object.")
    return data


# ---------------------------------------------------------------------------
# HTTP helpers (stdlib). The api_key travels in headers and is never logged.
# ---------------------------------------------------------------------------
def _http_json(url: str, headers: dict[str, str], body: dict[str, Any]) -> dict[str, Any]:
    data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    return _send(req)


def _http_multipart(
    url: str,
    headers: dict[str, str],
    fields: dict[str, str],
    file_field: str,
    file_path: Path,
    file_mime: str,
) -> dict[str, Any]:
    boundary = "----doteanote7c1b9f2e"
    crlf = b"\r\n"
    parts: list[bytes] = []
    for name, value in fields.items():
        parts.append(f"--{boundary}".encode())
        parts.append(f'Content-Disposition: form-data; name="{name}"'.encode())
        parts.append(b"")
        parts.append(str(value).encode())
    parts.append(f"--{boundary}".encode())
    filename = file_path.name
    guessed = file_mime or mimetypes.guess_type(filename)[0] or "application/octet-stream"
    parts.append(
        f'Content-Disposition: form-data; name="{file_field}"; filename="{filename}"'.encode()
    )
    parts.append(f"Content-Type: {guessed}".encode())
    parts.append(b"")
    parts.append(file_path.read_bytes())
    parts.append(f"--{boundary}--".encode())
    parts.append(b"")
    payload = crlf.join(parts)

    req_headers = dict(headers)
    req_headers["Content-Type"] = f"multipart/form-data; boundary={boundary}"
    req = urllib.request.Request(url, data=payload, headers=req_headers, method="POST")
    return _send(req)


def _send(req: urllib.request.Request) -> dict[str, Any]:
    try:
        with urllib.request.urlopen(req, timeout=_HTTP_TIMEOUT) as resp:
            raw = resp.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")[:500] if exc.fp else ""
        # Do not echo request headers/body (which carry the key); response detail only.
        raise TranscriptionError(f"Provider error {exc.code}: {detail or exc.reason}") from None
    except urllib.error.URLError as exc:
        raise TranscriptionError(f"Could not reach provider: {exc.reason}") from None
    try:
        return json.loads(raw)
    except json.JSONDecodeError as exc:
        raise TranscriptionError(f"Provider returned non-JSON response: {raw[:300]}") from exc


def _secs_to_hms(seconds: Any) -> str:
    try:
        s = int(float(seconds))
    except (TypeError, ValueError):
        return "00:00:00"
    h, rem = divmod(s, 3600)
    m, sec = divmod(rem, 60)
    return f"{h:02d}:{m:02d}:{sec:02d}"

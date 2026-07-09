"""Audio helpers: validate the uploaded file + resolve its mime type."""
from __future__ import annotations

import os

from fastapi import UploadFile

from ..config import SUPPORTED_AUDIO


class UnsupportedAudioError(ValueError):
    pass


def resolve_extension(upload: UploadFile) -> str:
    """Pick a supported extension from the filename, falling back to content-type."""
    filename = upload.filename or ""
    ext = os.path.splitext(filename)[1].lower()
    if ext in SUPPORTED_AUDIO:
        return ext

    # Fall back to the declared content-type (e.g. Android/webm blobs).
    ctype = (upload.content_type or "").lower()
    for candidate_ext, mime in SUPPORTED_AUDIO.items():
        if mime == ctype:
            return candidate_ext

    raise UnsupportedAudioError(
        f"Unsupported audio format (filename='{filename}', content_type='{ctype}'). "
        f"Supported: {sorted(SUPPORTED_AUDIO)}"
    )


def mime_for(extension: str) -> str:
    return SUPPORTED_AUDIO.get(extension.lower(), "application/octet-stream")

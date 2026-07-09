"""SQLite persistence via SQLAlchemy 2.0.

MVP choice: SQLite (single file, zero-config). Swap the URL for Postgres/MySQL
in production without touching the rest of the code.
"""
from __future__ import annotations

from collections.abc import Iterator

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import DB_PATH


class Base(DeclarativeBase):
    pass


# check_same_thread=False lets FastAPI background tasks reuse the engine safely.
engine = create_engine(
    f"sqlite:///{DB_PATH}",
    echo=False,
    connect_args={"check_same_thread": False},
)

SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def init_db() -> None:
    """Create tables. Imported models must be registered before this runs."""
    from .models import meeting  # noqa: F401  (ensures the model is registered)

    Base.metadata.create_all(bind=engine)


def get_db() -> Iterator[Session]:
    """FastAPI dependency yielding a scoped session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

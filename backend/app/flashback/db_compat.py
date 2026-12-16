"""Types SQLAlchemy multi-dialectes (PostgreSQL 17 / SQLite) et adaptateur transactionnel."""

from __future__ import annotations

import json
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from fastapi import Request
from sqlalchemy import Engine, Text, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.types import TypeDecorator


class JsonDocument(TypeDecorator[Any]):
    """Type JSON structuré utilisant JSONB sur PostgreSQL et TEXT JSON sur SQLite."""

    impl = Text
    cache_ok = True

    def load_dialect_impl(self, dialect: Any) -> Any:
        if dialect.name == "postgresql":
            return dialect.type_descriptor(JSONB())
        return dialect.type_descriptor(Text())

    def process_bind_param(self, value: Any, dialect: Any) -> Any:
        if value is None:
            return None
        if dialect.name == "postgresql":
            return value
        return json.dumps(value, ensure_ascii=False)

    def process_result_value(self, value: Any, dialect: Any) -> Any:
        if value is None:
            return None
        if dialect.name == "postgresql" or not isinstance(value, str):
            return value
        return json.loads(value)


class EmbeddingJsonVector(TypeDecorator[list[float]]):
    """Vecteur d'embedding stocké en JSONB (PG postgres:17-alpine sans pgvector) ou TEXT (SQLite)."""

    impl = Text
    cache_ok = True

    def __init__(self, dimensions: int = 768) -> None:
        super().__init__()
        self.dimensions = dimensions

    def load_dialect_impl(self, dialect: Any) -> Any:
        if dialect.name == "postgresql":
            return dialect.type_descriptor(JSONB())
        return dialect.type_descriptor(Text())

    def process_bind_param(self, value: list[float] | None, dialect: Any) -> Any:
        if value is None:
            return None
        if len(value) != self.dimensions:
            raise ValueError(
                f"Dimension d'embedding invalide : attendu {self.dimensions}, reçu {len(value)}."
            )
        normalized = [round(float(v), 8) for v in value]
        if dialect.name == "postgresql":
            return normalized
        return json.dumps(normalized)

    def process_result_value(self, value: Any, _dialect: Any) -> list[float] | None:
        if value is None:
            return None
        if isinstance(value, list):
            return [float(x) for x in value]
        parsed = json.loads(str(value))
        return [float(x) for x in parsed]


class FlashbackDbAdapter:
    """Adaptateur léger autour du couple `(engine, sessionmaker)` de monClair."""

    def __init__(self, engine: Engine, session_factory: sessionmaker[Session]) -> None:
        self.engine = engine
        self.session_factory = session_factory

    @contextmanager
    def session_scope(self) -> Iterator[Session]:
        session = self.session_factory()
        try:
            yield session
            session.commit()
        except BaseException:
            session.rollback()
            raise
        finally:
            session.close()

    def ping(self) -> bool:
        try:
            with self.engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            return True
        except SQLAlchemyError:
            return False


def get_fb_db_adapter(request: Request) -> FlashbackDbAdapter:
    cached = getattr(request.app.state, "flashback_db", None)
    if isinstance(cached, FlashbackDbAdapter):
        return cached
    adapter = FlashbackDbAdapter(request.app.state.engine, request.app.state.sessions)
    request.app.state.flashback_db = adapter
    return adapter


def get_fb_db_session(request: Request) -> Iterator[Session]:
    """Dépendance FastAPI auto-commit / auto-rollback sur la session SQLAlchemy de monClair."""
    db_adapter = get_fb_db_adapter(request)
    with db_adapter.session_scope() as session:
        yield session

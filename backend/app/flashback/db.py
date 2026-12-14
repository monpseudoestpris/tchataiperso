"""Façade d'accès BDD interne à `app.flashback`."""

from ..models import Base
from .db_compat import (
    EmbeddingJsonVector,
    FlashbackDbAdapter,
    JsonDocument,
    get_fb_db_adapter,
    get_fb_db_session,
)

DatabaseManager = FlashbackDbAdapter
EmbeddingVector = EmbeddingJsonVector
get_db_session = get_fb_db_session

__all__ = [
    "Base",
    "DatabaseManager",
    "EmbeddingJsonVector",
    "EmbeddingVector",
    "FlashbackDbAdapter",
    "JsonDocument",
    "get_db_session",
    "get_fb_db_adapter",
    "get_fb_db_session",
]

"""Modèle ORM pour la télémétrie et l'estimation des coûts des appels IA (`ai_usage_events`)."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import DateTime, Float, ForeignKey, Index, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from .models import Base, now, uid


class AiUsageEvent(Base):
    """Journal d'un appel IA externe (LLM, stream, image, OCR, audio, embeddings, deep research)."""

    __tablename__ = "ai_usage_events"
    __table_args__ = (
        Index("ix_ai_usage_day_component", "day", "component"),
        Index("ix_ai_usage_day_model", "day", "model"),
        Index("ix_ai_usage_created_at", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    day: Mapped[str] = mapped_column(String(10), index=True)  # YYYY-MM-DD (Europe/Paris)
    user_id: Mapped[str | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    component: Mapped[str] = mapped_column(String(64), default="other", index=True)
    operation: Mapped[str] = mapped_column(String(120), default="")
    provider: Mapped[str] = mapped_column(String(40), default="unknown", index=True)
    call_kind: Mapped[str] = mapped_column(String(24), default="llm", index=True)
    model: Mapped[str] = mapped_column(String(140), default="", index=True)
    ai_tier: Mapped[str] = mapped_column(String(16), default="standard")
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    thinking_tokens: Mapped[int] = mapped_column(Integer, default=0)
    cached_tokens: Mapped[int] = mapped_column(Integer, default=0)
    unit_count: Mapped[float] = mapped_column(Float, default=1.0)
    estimated_cost_usd: Mapped[float] = mapped_column(Float, default=0.0)
    pricing_source: Mapped[str] = mapped_column(String(24), default="catalog")
    status: Mapped[str] = mapped_column(String(16), default="ok")
    http_status: Mapped[int | None] = mapped_column(Integer, nullable=True, default=None)
    latency_ms: Mapped[int] = mapped_column(Integer, default=0)

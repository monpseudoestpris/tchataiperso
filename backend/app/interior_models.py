"""Modèles SQLAlchemy du Studio Aménagement d'Intérieur (migration `0064_add_interior_studio`).

Module *Sprout* séparé de `models.py` ; partage le même `Base`.
Toutes les tables portent `user_id` (`ON DELETE CASCADE`) et toute requête filtre dessus.
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .models import Base, now, uid

INTERIOR_ROOM_TYPES: frozenset[str] = frozenset(
    {
        "living_room",
        "kitchen",
        "bathroom",
        "bedroom",
        "office",
        "dining_room",
        "hallway",
        "outdoor",
        "other",
    }
)

INTERIOR_ASSET_KINDS: frozenset[str] = frozenset({"photo", "floorplan"})

INTERIOR_MATERIAL_CATEGORIES: frozenset[str] = frozenset(
    {
        # Revêtements & couleurs
        "paint",
        "tile",
        "flooring",
        "wallpaper",
        # Mobilier séjour, bureau & chambre
        "sofa",
        "table",
        "chair",
        "bookshelf",
        "storage",
        "bed",
        "furniture",
        # Salle de bain & sanitaire
        "bathtub",
        "shower",
        "vanity",
        "toilet",
        "faucet",
        # Cuisine
        "kitchen_unit",
        "appliance",
        # Menuiserie, lumière, textiles, déco & extérieur
        "door_window",
        "lighting",
        "fabric",
        "plant",
        "decor",
        "outdoor_item",
        "inspiration",
    }
)

INTERIOR_EDIT_MODES: frozenset[str] = frozenset({"targeted", "full"})
INTERIOR_RESOLUTIONS: frozenset[str] = frozenset({"1K", "2K", "4K"})
INTERIOR_PALETTE_ROLES: frozenset[str] = frozenset({"dominant", "secondary", "accent", "neutral"})


class InteriorProject(Base):
    """Projet d'aménagement regroupant une ou plusieurs pièces."""

    __tablename__ = "interior_projects"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(160))
    description: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now, index=True)

    rooms: Mapped[list[InteriorRoom]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="InteriorRoom.created_at",
    )


class InteriorRoom(Base):
    """Pièce ou lieu à aménager au sein d'un projet."""

    __tablename__ = "interior_rooms"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    project_id: Mapped[str] = mapped_column(ForeignKey("interior_projects.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(160))
    room_type: Mapped[str] = mapped_column(String(40), default="living_room")
    notes: Mapped[str] = mapped_column(Text, default="")
    room_description: Mapped[str] = mapped_column(Text, default="")
    floorplan_json: Mapped[str] = mapped_column(Text, default="[]")
    primary_asset_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    color_palette_json: Mapped[str] = mapped_column(Text, default="[]")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now, index=True)

    project: Mapped[InteriorProject] = relationship(back_populates="rooms")
    assets: Mapped[list[InteriorRoomAsset]] = relationship(
        back_populates="room",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="InteriorRoomAsset.created_at",
    )
    room_materials: Mapped[list[InteriorRoomMaterial]] = relationship(
        back_populates="room",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="InteriorRoomMaterial.created_at",
    )
    messages: Mapped[list[InteriorChatMessage]] = relationship(
        back_populates="room",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="InteriorChatMessage.created_at",
    )
    renders: Mapped[list[InteriorRender]] = relationship(
        back_populates="room",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="InteriorRender.created_at.desc()",
    )


class InteriorRoomAsset(Base):
    """Photo d'angle ou plan 2D rattaché à une pièce."""

    __tablename__ = "interior_room_assets"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    room_id: Mapped[str] = mapped_column(ForeignKey("interior_rooms.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(24), default="photo")  # photo | floorplan
    label: Mapped[str] = mapped_column(String(160), default="")
    mime_type: Mapped[str] = mapped_column(String(64))
    file_path: Mapped[str] = mapped_column(String(512))
    width: Mapped[int] = mapped_column(Integer, default=0)
    height: Mapped[int] = mapped_column(Integer, default=0)
    size_bytes: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)

    room: Mapped[InteriorRoom] = relationship(back_populates="assets")


class InteriorMaterial(Base):
    """Élément de la Matériauthèque personnelle réutilisable entre pièces et projets."""

    __tablename__ = "interior_materials"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(160))
    category: Mapped[str] = mapped_column(String(32), default="furniture", index=True)
    color_hex: Mapped[str | None] = mapped_column(String(16), nullable=True)
    dimensions: Mapped[str | None] = mapped_column(String(120), nullable=True)
    notes: Mapped[str] = mapped_column(Text, default="")
    mime_type: Mapped[str | None] = mapped_column(String(64), nullable=True)
    file_path: Mapped[str | None] = mapped_column(String(512), nullable=True)
    width: Mapped[int] = mapped_column(Integer, default=0)
    height: Mapped[int] = mapped_column(Integer, default=0)
    size_bytes: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now, index=True)


class InteriorRoomMaterial(Base):
    """Association entre une pièce et un élément de la Matériauthèque."""

    __tablename__ = "interior_room_materials"
    __table_args__ = (UniqueConstraint("room_id", "material_id", name="uq_interior_room_material"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    room_id: Mapped[str] = mapped_column(ForeignKey("interior_rooms.id", ondelete="CASCADE"), index=True)
    material_id: Mapped[str] = mapped_column(ForeignKey("interior_materials.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

    room: Mapped[InteriorRoom] = relationship(back_populates="room_materials")
    material: Mapped[InteriorMaterial] = relationship()


class InteriorChatMessage(Base):
    """Message du fil Architecte IA pour une pièce, avec cartes propositions optionnelles."""

    __tablename__ = "interior_chat_messages"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    room_id: Mapped[str] = mapped_column(ForeignKey("interior_rooms.id", ondelete="CASCADE"), index=True)
    role: Mapped[str] = mapped_column(String(16))  # user | assistant
    content: Mapped[str] = mapped_column(Text, default="")
    proposals_json: Mapped[str] = mapped_column(Text, default="[]")
    model_used: Mapped[str] = mapped_column(String(128), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)

    room: Mapped[InteriorRoom] = relationship(back_populates="messages")


class InteriorRender(Base):
    """Rendu photoréaliste Avant/Après historisé en arbre (base_asset_id ou parent_render_id)."""

    __tablename__ = "interior_renders"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    room_id: Mapped[str] = mapped_column(ForeignKey("interior_rooms.id", ondelete="CASCADE"), index=True)
    base_asset_id: Mapped[str | None] = mapped_column(
        ForeignKey("interior_room_assets.id", ondelete="SET NULL"), nullable=True, index=True
    )
    parent_render_id: Mapped[str | None] = mapped_column(
        ForeignKey("interior_renders.id", ondelete="SET NULL"), nullable=True, index=True
    )
    title: Mapped[str] = mapped_column(String(160), default="")
    prompt: Mapped[str] = mapped_column(Text, default="")
    edit_mode: Mapped[str] = mapped_column(String(24), default="targeted")  # targeted | full
    resolution: Mapped[str] = mapped_column(String(8), default="1K")  # 1K | 2K | 4K
    aspect_ratio: Mapped[str] = mapped_column(String(16), default="4:3")
    material_ids_json: Mapped[str] = mapped_column(Text, default="[]")
    include_floorplan: Mapped[bool] = mapped_column(Boolean, default=False)
    model_used: Mapped[str] = mapped_column(String(128), default="")
    mime_type: Mapped[str] = mapped_column(String(64), default="image/png")
    file_path: Mapped[str] = mapped_column(String(512))
    width: Mapped[int] = mapped_column(Integer, default=0)
    height: Mapped[int] = mapped_column(Integer, default=0)
    size_bytes: Mapped[int] = mapped_column(Integer, default=0)
    is_favorite: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)

    room: Mapped[InteriorRoom] = relationship(back_populates="renders")

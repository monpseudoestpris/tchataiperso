import secrets
from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Index, Integer, LargeBinary, String, Text, UniqueConstraint, true
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

from .base_prompt import BASE_USER_PROMPT


def uid() -> str:
    return str(uuid4())


def now() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


class FamilyGroup(Base):
    __tablename__ = "family_groups"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    name: Mapped[str] = mapped_column(String(100), default="Groupe familial")
    created_by_user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    members: Mapped[list["User"]] = relationship(back_populates="family_group", order_by="User.username", foreign_keys="User.family_group_id")


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    username: Mapped[str] = mapped_column(String(48), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(256))
    is_admin: Mapped[bool] = mapped_column(Boolean, default=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    family_group_id: Mapped[str | None] = mapped_column(ForeignKey("family_groups.id", ondelete="SET NULL"), nullable=True, index=True)
    family_group: Mapped[FamilyGroup | None] = relationship(back_populates="members", foreign_keys=[family_group_id], lazy="joined")
    system_prompt: Mapped[str] = mapped_column(Text, default=BASE_USER_PROMPT, server_default=BASE_USER_PROMPT)
    prompt_cache_enabled: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    auto_memory_enabled: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    default_voice: Mapped[str | None] = mapped_column(String(40), nullable=True, default=None)
    disabled_modules: Mapped[list[str] | None] = mapped_column(JSON, nullable=True, default=list)


class AuthSession(Base):
    __tablename__ = "auth_sessions"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Invitation(Base):
    __tablename__ = "invitations"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    created_by_user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Conversation(Base):
    __tablename__ = "conversations"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200), default="Nouvelle conversation")
    model: Mapped[str] = mapped_column(String(200))
    theme: Mapped[str] = mapped_column(String(80), default="")
    keywords: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    summary: Mapped[str] = mapped_column(Text, default="")
    summary_through: Mapped[int] = mapped_column(Integer, default=0)
    is_pinned: Mapped[bool] = mapped_column(Boolean, default=False)
    creativity: Mapped[float | None] = mapped_column(Float, nullable=True, default=None)
    sampling_params: Mapped[dict | None] = mapped_column(JSON, nullable=True, default=None)
    topic_space_id: Mapped[str | None] = mapped_column(ForeignKey("topic_spaces.id", ondelete="SET NULL"), nullable=True, index=True)
    topic_space: Mapped["TopicSpace | None"] = relationship(back_populates="conversations")
    messages: Mapped[list["Message"]] = relationship(back_populates="conversation", cascade="all, delete-orphan", order_by="Message.created_at")
    chat_sites: Mapped[list["ChatSite"]] = relationship(cascade="all, delete-orphan")
    skill_links: Mapped[list["ConversationSkill"]] = relationship(
        back_populates="conversation", cascade="all, delete-orphan", order_by="ConversationSkill.position",
    )
    visual_doc_links: Mapped[list["ConversationVisualDoc"]] = relationship(
        back_populates="conversation", cascade="all, delete-orphan", order_by="ConversationVisualDoc.position",
    )

    @property
    def skills(self) -> list["Skill"]:
        return [link.skill for link in self.skill_links]

    @property
    def visual_docs(self) -> list["VisualDocument"]:
        return [link.visual_doc for link in self.visual_doc_links if link.visual_doc is not None]


class ChatSite(Base):
    """Private, immutable HTML snapshot attached to its source conversation."""
    __tablename__ = "chat_sites"
    __table_args__ = (UniqueConstraint("conversation_id", "input_hash", name="uq_chat_sites_input"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    conversation_id: Mapped[str] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"), index=True)
    input_hash: Mapped[str] = mapped_column(String(64))
    scope: Mapped[str] = mapped_column(String(20))
    title: Mapped[str] = mapped_column(String(200))
    html_content: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Message(Base):
    __tablename__ = "messages"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    conversation_id: Mapped[str] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"), index=True)
    role: Mapped[str] = mapped_column(String(20))
    content: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    sources: Mapped[list] = mapped_column(JSON, default=list)
    conversation: Mapped[Conversation] = relationship(back_populates="messages")
    attachments: Mapped[list["Attachment"]] = relationship(back_populates="message")
    deep_search_reports: Mapped[list["DeepSearchReport"]] = relationship(back_populates="message", cascade="all, delete-orphan")
    learn_reports: Mapped[list["LearnReport"]] = relationship(back_populates="message", cascade="all, delete-orphan")


class Attachment(Base):
    __tablename__ = "attachments"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    filename: Mapped[str] = mapped_column(String(255))
    mime_type: Mapped[str] = mapped_column(String(120))
    size: Mapped[int] = mapped_column(Integer)
    storage_name: Mapped[str] = mapped_column(String(100), unique=True)
    extracted_text: Mapped[str] = mapped_column(Text, default="")
    extraction: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    message_id: Mapped[str | None] = mapped_column(ForeignKey("messages.id", ondelete="SET NULL"), nullable=True, index=True)
    message: Mapped[Message | None] = relationship(back_populates="attachments")


class Memory(Base):
    __tablename__ = "memories"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    content: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Skill(Base):
    __tablename__ = "skills"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(100))
    prompt: Mapped[str] = mapped_column(Text)
    creativity: Mapped[float | None] = mapped_column(Float, nullable=True, default=None)
    sampling_params: Mapped[dict | None] = mapped_column(JSON, nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    conversation_links: Mapped[list["ConversationSkill"]] = relationship(
        back_populates="skill", cascade="all, delete-orphan",
    )


class ConversationSkill(Base):
    __tablename__ = "conversation_skills"
    conversation_id: Mapped[str] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"), primary_key=True)
    skill_id: Mapped[str] = mapped_column(ForeignKey("skills.id", ondelete="CASCADE"), primary_key=True)
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    __table_args__ = (UniqueConstraint("conversation_id", "position", name="uq_conversation_skills_position"),)
    conversation: Mapped[Conversation] = relationship(back_populates="skill_links")
    skill: Mapped[Skill] = relationship(back_populates="conversation_links")


class GeneratedImage(Base):
    __tablename__ = "generated_images"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    prompt: Mapped[str] = mapped_column(Text)
    aspect_ratio: Mapped[str] = mapped_column(String(16), default="1:1")
    filename: Mapped[str] = mapped_column(String(255))
    mime_type: Mapped[str] = mapped_column(String(120))
    size: Mapped[int] = mapped_column(Integer)
    storage_name: Mapped[str] = mapped_column(String(100), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class GeneratedSound(Base):
    __tablename__ = "generated_sounds"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    sound_type: Mapped[str] = mapped_column(String(30), default="sound_effect")
    prompt: Mapped[str] = mapped_column(Text)
    duration_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    prompt_influence: Mapped[float | None] = mapped_column(Float, nullable=True)
    output_format: Mapped[str] = mapped_column(String(50), default="mp3_44100_128")
    loop: Mapped[bool] = mapped_column(Boolean, default=False)
    instrumental: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=None)
    model_id: Mapped[str | None] = mapped_column(String(50), nullable=True, default=None)
    metadata_json: Mapped[str | None] = mapped_column(Text, nullable=True, default=None)
    filename: Mapped[str] = mapped_column(String(255))
    mime_type: Mapped[str] = mapped_column(String(120), default="audio/mpeg")
    size: Mapped[int] = mapped_column(Integer)
    storage_name: Mapped[str] = mapped_column(String(100), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Blog(Base):
    __tablename__ = "blogs"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    prompt: Mapped[str] = mapped_column(Text)
    auto_refresh: Mapped[bool] = mapped_column(Boolean, default=False)
    theme: Mapped[str] = mapped_column(String(50), default="sunset")
    topic_category: Mapped[str] = mapped_column(String(60), default="general")
    categories: Mapped[list[str]] = mapped_column(JSON, default=lambda: ["news"])
    design_config: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

    posts: Mapped[list["BlogPost"]] = relationship(
        back_populates="blog", cascade="all, delete-orphan", order_by="BlogPost.created_at.desc()"
    )


class BlogPost(Base):
    __tablename__ = "blog_posts"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    blog_id: Mapped[str] = mapped_column(ForeignKey("blogs.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(255))
    summary: Mapped[str] = mapped_column(Text, default="")
    content: Mapped[str] = mapped_column(Text)
    sources: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

    blog: Mapped[Blog] = relationship(back_populates="posts")


class DeepSearchReport(Base):
    __tablename__ = "deep_search_reports"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    conversation_id: Mapped[str | None] = mapped_column(ForeignKey("conversations.id", ondelete="SET NULL"), nullable=True, index=True)
    message_id: Mapped[str | None] = mapped_column(ForeignKey("messages.id", ondelete="SET NULL"), nullable=True, index=True)
    title: Mapped[str] = mapped_column(String(255))
    topic: Mapped[str] = mapped_column(Text)
    markdown_content: Mapped[str] = mapped_column(Text)
    html_content: Mapped[str] = mapped_column(Text)
    sources: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

    message: Mapped[Message | None] = relationship(back_populates="deep_search_reports")


class LearnReport(Base):
    __tablename__ = "learn_reports"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    conversation_id: Mapped[str | None] = mapped_column(ForeignKey("conversations.id", ondelete="SET NULL"), nullable=True, index=True)
    message_id: Mapped[str | None] = mapped_column(ForeignKey("messages.id", ondelete="SET NULL"), nullable=True, index=True)
    title: Mapped[str] = mapped_column(String(255))
    topic: Mapped[str] = mapped_column(Text)
    markdown_content: Mapped[str] = mapped_column(Text)
    html_content: Mapped[str] = mapped_column(Text)
    sources: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

    message: Mapped[Message | None] = relationship(back_populates="learn_reports")


class AgentTeam(Base):
    __tablename__ = "agent_teams"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(100))
    description: Mapped[str] = mapped_column(Text, default="")
    mode: Mapped[str] = mapped_column(String(30), default="synthesis")
    agents: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class AgentPersona(Base):
    __tablename__ = "agent_personas"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(100))
    role: Mapped[str] = mapped_column(String(100), default="")
    category: Mapped[str] = mapped_column(String(40), default="personnalisé")
    avatar: Mapped[str] = mapped_column(String(20), default="🤖")
    color: Mapped[str] = mapped_column(String(30), default="#6366f1")
    prompt: Mapped[str] = mapped_column(Text, default="")
    model: Mapped[str] = mapped_column(String(120), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class TopicSpace(Base):
    __tablename__ = "topic_spaces"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(120))
    icon: Mapped[str] = mapped_column(String(16), default="📌")
    topic_type: Mapped[str] = mapped_column(String(30), default="learning")  # learning, project, interest, personal
    objective: Mapped[str] = mapped_column(Text, default="")
    current_resume_context: Mapped[str] = mapped_column(Text, default="")
    suggested_next_step: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)

    conversations: Mapped[list["Conversation"]] = relationship(back_populates="topic_space")
    memories: Mapped[list["TopicMemory"]] = relationship(back_populates="topic_space", cascade="all, delete-orphan", order_by="TopicMemory.created_at.desc()")
    events: Mapped[list["TopicEvent"]] = relationship(back_populates="topic_space", cascade="all, delete-orphan", order_by="TopicEvent.created_at.desc()")
    resources: Mapped[list["TopicResource"]] = relationship(back_populates="topic_space", cascade="all, delete-orphan", order_by="TopicResource.created_at.desc()")


class TopicResource(Base):
    __tablename__ = "topic_resources"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    topic_space_id: Mapped[str] = mapped_column(ForeignKey("topic_spaces.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    resource_type: Mapped[str] = mapped_column(String(30), default="link")  # link, document, note
    url: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    content: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)

    topic_space: Mapped[TopicSpace] = relationship(back_populates="resources")


class TopicMemory(Base):
    __tablename__ = "topic_memories"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    topic_space_id: Mapped[str] = mapped_column(ForeignKey("topic_spaces.id", ondelete="CASCADE"), index=True)
    fact: Mapped[str] = mapped_column(Text)
    category: Mapped[str] = mapped_column(String(50), default="general")
    status: Mapped[str] = mapped_column(String(30), default="discussed")  # discussed, in_progress, needs_review, provisional_mastery, validated
    confidence: Mapped[float] = mapped_column(Float, default=1.0)
    source_message_id: Mapped[str | None] = mapped_column(ForeignKey("messages.id", ondelete="SET NULL"), nullable=True, index=True)
    user_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)

    topic_space: Mapped[TopicSpace] = relationship(back_populates="memories")


class TopicEvent(Base):
    __tablename__ = "topic_events"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    topic_space_id: Mapped[str] = mapped_column(ForeignKey("topic_spaces.id", ondelete="CASCADE"), index=True)
    event_type: Mapped[str] = mapped_column(String(40))  # exercise_result, decision_taken, topic_introduced, session_recap
    title: Mapped[str] = mapped_column(String(200))
    details: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

    topic_space: Mapped[TopicSpace] = relationship(back_populates="events")


def short_token() -> str:
    return secrets.token_urlsafe(12)


class WebPage(Base):
    __tablename__ = "web_pages"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200), default="Page Web monClair")
    slug: Mapped[str] = mapped_column(String(200), default="page-web")
    kind: Mapped[str] = mapped_column(String(20), default="page")
    bricks: Mapped[list] = mapped_column(JSON, default=list)
    public_token: Mapped[str] = mapped_column(String(32), unique=True, index=True, default=short_token)
    is_published: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)

    user: Mapped["User"] = relationship()
    versions: Mapped[list["WebPageVersion"]] = relationship(
        back_populates="page", cascade="all, delete-orphan", order_by="WebPageVersion.version_number.desc()"
    )


class WebPageVersion(Base):
    __tablename__ = "web_page_versions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    page_id: Mapped[str] = mapped_column(ForeignKey("web_pages.id", ondelete="CASCADE"), index=True)
    version_number: Mapped[int] = mapped_column(Integer, default=1)
    prompt_used: Mapped[str] = mapped_column(Text, default="")
    html_content: Mapped[str] = mapped_column(Text, default="")
    canvas_files: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

    page: Mapped[WebPage] = relationship(back_populates="versions")


class FinanceWatchlist(Base):
    """Liste personnalisée de suivi boursier définie par l'utilisateur."""
    __tablename__ = "finance_watchlists"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    position: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class FinanceWatchlistItem(Base):
    """Action suivie par un utilisateur dans une liste de son tableau de bord financier."""
    __tablename__ = "finance_watchlist_items"
    __table_args__ = (UniqueConstraint("list_id", "symbol", name="uq_finance_watchlist_list_symbol"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    list_id: Mapped[str | None] = mapped_column(
        ForeignKey("finance_watchlists.id", ondelete="CASCADE"), nullable=True, index=True
    )
    symbol: Mapped[str] = mapped_column(String(32))
    yahoo_symbol: Mapped[str] = mapped_column(String(32), default="")
    eod_ticker: Mapped[str] = mapped_column(String(32), default="")
    name: Mapped[str] = mapped_column(String(200))
    exchange: Mapped[str] = mapped_column(String(80), default="")
    currency: Mapped[str] = mapped_column(String(16), default="EUR")
    note: Mapped[str] = mapped_column(String(240), default="")
    position: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class FinanceCustomIndicator(Base):
    """Indicateur technique personnalisé (formule type TradingView) propre à l'utilisateur."""
    __tablename__ = "finance_custom_indicators"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(100))
    formula: Mapped[str] = mapped_column(Text)
    pane: Mapped[str] = mapped_column(String(20), default="overlay")  # overlay | oscillator
    series_type: Mapped[str] = mapped_column(String(20), default="line")  # line | histogram | dots
    color: Mapped[str] = mapped_column(String(30), default="#3b82f6")
    guide_lines: Mapped[list] = mapped_column(JSON, default=list)
    enabled_by_default: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class FinanceSavedScreener(Base):
    """Filtre de Screener boursier personnalisé (ou importé Uncle Stock) propre à l'utilisateur."""

    __tablename__ = "finance_saved_screeners"
    __table_args__ = (UniqueConstraint("user_id", "seed_key", name="uq_finance_saved_screeners_user_seed"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    seed_key: Mapped[str | None] = mapped_column(String(80), nullable=True, default=None)
    name: Mapped[str] = mapped_column(String(120))
    category: Mapped[str] = mapped_column(String(80), default="Mes stratégies", index=True)
    description: Mapped[str] = mapped_column(String(500), default="")
    rationale: Mapped[str] = mapped_column(Text, default="")
    position: Mapped[int] = mapped_column(Integer, default=0)
    is_pinned: Mapped[bool] = mapped_column(Boolean, default=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False)
    config_json: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class FinanceBacktestStrategy(Base):
    """Stratégie de backtesting personnalisée (Technique, Fondamentale ou Mix Hybride) propre à l'utilisateur."""

    __tablename__ = "finance_backtest_strategies"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    category: Mapped[str] = mapped_column(String(80), default="Mes stratégies", index=True)
    mode: Mapped[str] = mapped_column(String(24), default="hybrid")  # technical | fundamental | hybrid
    description: Mapped[str] = mapped_column(String(500), default="")
    position: Mapped[int] = mapped_column(Integer, default=0)
    is_pinned: Mapped[bool] = mapped_column(Boolean, default=False)
    config_json: Mapped[dict] = mapped_column(JSON, default=dict)
    last_summary_json: Mapped[dict | None] = mapped_column(JSON, nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class FinanceStockNews(Base):
    """Recherche et synthèse d'actualités sauvegardée pour une action donnée."""
    __tablename__ = "finance_stock_news"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    symbol: Mapped[str] = mapped_column(String(32), index=True)
    company_name: Mapped[str] = mapped_column(String(200), default="")
    search_query: Mapped[str] = mapped_column(String(250), default="")
    summary_markdown: Mapped[str] = mapped_column(Text, default="")
    articles: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class FinanceQuarterlyReport(Base):
    """Rapport trimestriel ou financier importé (PDF/texte), analysé, résumé et stocké."""
    __tablename__ = "finance_quarterly_reports"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    symbol: Mapped[str] = mapped_column(String(32), index=True)
    company_name: Mapped[str] = mapped_column(String(200), default="")
    title: Mapped[str] = mapped_column(String(255))
    period_label: Mapped[str] = mapped_column(String(60), default="")
    source_type: Mapped[str] = mapped_column(String(20), default="pdf")  # pdf | docx | text
    filename: Mapped[str] = mapped_column(String(255), default="")
    storage_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    extracted_text: Mapped[str] = mapped_column(Text, default="")
    extracted_tables: Mapped[list | None] = mapped_column(JSON, nullable=True, default=None)
    extracted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=now)
    summary_markdown: Mapped[str] = mapped_column(Text, default="")
    key_metrics: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class FinanceStockMoat(Base):
    """Analyse d'avantage concurrentiel (MOAT) générée et sauvegardée par action."""
    __tablename__ = "finance_stock_moats"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    symbol: Mapped[str] = mapped_column(String(32), index=True)
    company_name: Mapped[str] = mapped_column(String(200), default="")
    moat_rating: Mapped[str] = mapped_column(String(32), default="narrow")  # wide | narrow | none
    moat_score: Mapped[int] = mapped_column(Integer, default=50)
    pillars: Mapped[list] = mapped_column(JSON, default=list)
    strengths: Mapped[list] = mapped_column(JSON, default=list)
    weaknesses: Mapped[list] = mapped_column(JSON, default=list)
    quantitative_signals: Mapped[list] = mapped_column(JSON, default=list)
    summary_markdown: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class FinanceStockSlideDeck(Base):
    """Fiche de synthèse visuelle (1 à 2 slides Nano Banana 3) générée pour une action."""

    __tablename__ = "finance_stock_slide_decks"
    __table_args__ = (
        Index("ix_finance_stock_slide_decks_user_symbol_created", "user_id", "symbol", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    symbol: Mapped[str] = mapped_column(String(32), index=True)
    company_name: Mapped[str] = mapped_column(String(200), default="")
    slide_count: Mapped[int] = mapped_column(Integer, default=2)  # 1 | 2
    style_preset: Mapped[str] = mapped_column(String(40), default="sketchnote_fun")
    include_web_search: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(String(24), default="ready")  # ready | partial | error
    text_model: Mapped[str] = mapped_column(String(120), default="")
    image_model: Mapped[str] = mapped_column(String(120), default="")
    data_snapshot_json: Mapped[dict] = mapped_column(JSON, default=dict)
    slides_json: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class VisualDocument(Base):
    """Document illustré (PDF ou série d'images) compilé en Markdown avec schémas WebP et pages de secours."""
    __tablename__ = "visual_documents"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    slug: Mapped[str] = mapped_column(String(80), unique=True, index=True)
    title: Mapped[str] = mapped_column(String(200))
    filename: Mapped[str] = mapped_column(String(255))
    source_type: Mapped[str] = mapped_column(String(20), default="pdf")  # pdf | images | finance
    doc_category: Mapped[str] = mapped_column(String(40), default="general")
    work_language: Mapped[str] = mapped_column(String(16), default="fr")
    ocr_model: Mapped[str] = mapped_column(String(120), default="")
    vision_enriched: Mapped[bool] = mapped_column(Boolean, default=False)
    vision_mode: Mapped[str] = mapped_column(String(16), default="smart")
    ingest_status: Mapped[str] = mapped_column(String(24), default="ready")
    ingest_stage: Mapped[str] = mapped_column(String(32), default="")
    ingest_done: Mapped[int] = mapped_column(Integer, default=0)
    ingest_total: Mapped[int] = mapped_column(Integer, default=0)
    ingest_error: Mapped[str] = mapped_column(Text, default="")
    page_count: Mapped[int] = mapped_column(Integer, default=0)
    figure_count: Mapped[int] = mapped_column(Integer, default=0)
    compiled_markdown: Mapped[str] = mapped_column(Text, default="")
    pages_meta: Mapped[list] = mapped_column(JSON, default=list)
    toc_index: Mapped[list] = mapped_column(JSON, default=list)
    external_links: Mapped[list] = mapped_column(JSON, default=list)
    warnings: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)

    conversation_links: Mapped[list["ConversationVisualDoc"]] = relationship(
        back_populates="visual_doc", cascade="all, delete-orphan",
    )
    qa_entries: Mapped[list["VisualDocumentQA"]] = relationship(
        back_populates="visual_doc", cascade="all, delete-orphan",
    )


class VisualDocumentQA(Base):
    """Mémoire persistante des questions/réponses posées sur un document illustré."""
    __tablename__ = "visual_document_qas"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    visual_doc_id: Mapped[str] = mapped_column(ForeignKey("visual_documents.id", ondelete="CASCADE"), index=True)
    question: Mapped[str] = mapped_column(Text)
    question_normalized: Mapped[str] = mapped_column(Text, default="")
    answer: Mapped[str] = mapped_column(Text)
    model: Mapped[str] = mapped_column(String(160), default="")
    work_language: Mapped[str] = mapped_column(String(16), default="fr")
    hit_count: Mapped[int] = mapped_column(Integer, default=1)
    is_pinned: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)

    visual_doc: Mapped[VisualDocument] = relationship(back_populates="qa_entries")


class ConversationVisualDoc(Base):
    """Liaison ordonnée entre une conversation et ses documents illustrés compilés."""
    __tablename__ = "conversation_visual_docs"
    __table_args__ = (UniqueConstraint("conversation_id", "position", name="uq_conversation_visual_docs_position"),)

    conversation_id: Mapped[str] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"), primary_key=True)
    visual_doc_id: Mapped[str] = mapped_column(ForeignKey("visual_documents.id", ondelete="CASCADE"), primary_key=True)
    position: Mapped[int] = mapped_column(Integer, nullable=False)

    conversation: Mapped[Conversation] = relationship(back_populates="visual_doc_links")
    visual_doc: Mapped[VisualDocument] = relationship(back_populates="conversation_links")


class SavedVideo(Base):
    """Vidéo YouTube sauvegardée dans l'espace « Mes Vidéos » avec son lien, transcript intégral et résumés."""
    __tablename__ = "saved_videos"
    __table_args__ = (UniqueConstraint("user_id", "video_id", name="uq_saved_videos_user_video"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    video_id: Mapped[str] = mapped_column(String(32), index=True)
    channel_id: Mapped[str] = mapped_column(String(64), default="", index=True)
    published_at: Mapped[str] = mapped_column(String(64), default="")
    is_unread: Mapped[bool] = mapped_column(Boolean, default=False)
    url: Mapped[str] = mapped_column(String(500))
    title: Mapped[str] = mapped_column(String(255))
    author: Mapped[str] = mapped_column(String(200), default="")
    duration: Mapped[str] = mapped_column(String(32), default="")
    lang_label: Mapped[str] = mapped_column(String(120), default="")
    thumbnail_url: Mapped[str] = mapped_column(String(500), default="")
    has_transcript: Mapped[bool] = mapped_column(Boolean, default=False)
    transcript_segments: Mapped[int] = mapped_column(Integer, default=0)
    transcript_markdown: Mapped[str] = mapped_column(Text, default="")
    summary_markdown: Mapped[str] = mapped_column(Text, default="")
    summary_action: Mapped[str] = mapped_column(String(40), default="")
    summary_model: Mapped[str] = mapped_column(String(120), default="")
    analyses: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class YouTubeChannel(Base):
    """Abonnement à une chaîne YouTube suivie dans « Mes Vidéos »."""
    __tablename__ = "youtube_channels"
    __table_args__ = (UniqueConstraint("user_id", "channel_id", name="uq_youtube_channels_user_channel"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    channel_id: Mapped[str] = mapped_column(String(64), index=True)
    title: Mapped[str] = mapped_column(String(200))
    handle: Mapped[str] = mapped_column(String(120), default="")
    url: Mapped[str] = mapped_column(String(500))
    thumbnail_url: Mapped[str] = mapped_column(String(500), default="")
    default_action: Mapped[str] = mapped_column(String(40), default="summarize")
    custom_prompt: Mapped[str] = mapped_column(Text, default="")
    exclude_shorts: Mapped[bool] = mapped_column(Boolean, default=True)
    seen_video_ids: Mapped[list] = mapped_column(JSON, default=list)
    pending_videos: Mapped[dict] = mapped_column(JSON, default=dict)
    last_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class ApiKeyOverride(Base):
    """Surcharge chiffrée AES-256-GCM (Write-Only) d'une clé API fournisseur externe."""
    __tablename__ = "api_key_overrides"

    key_name: Mapped[str] = mapped_column(String(64), primary_key=True)
    ciphertext: Mapped[str] = mapped_column(Text, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)
    updated_by_user_id: Mapped[str | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )


class Presentation(Base):
    """Présentation multi-sources façon NotebookLM avec plan structuré et visuels générés."""
    __tablename__ = "presentations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(240), default="Nouvelle présentation")
    subtitle: Mapped[str] = mapped_column(String(300), default="")
    prompt: Mapped[str] = mapped_column(Text, default="")
    render_mode: Mapped[str] = mapped_column(String(24), default="visual_deck")  # visual_deck | hybrid
    deck_format: Mapped[str] = mapped_column(String(24), default="presenter")    # detailed | presenter
    length_preset: Mapped[str] = mapped_column(String(20), default="standard")   # short | standard | long
    style_preset: Mapped[str] = mapped_column(String(40), default="notebook_editorial")
    custom_style: Mapped[str] = mapped_column(Text, default="")
    language: Mapped[str] = mapped_column(String(32), default="fr")
    text_model: Mapped[str] = mapped_column(String(160), default="")
    image_model: Mapped[str] = mapped_column(String(160), default="google/gemini-3-pro-image")
    status: Mapped[str] = mapped_column(String(24), default="draft_plan")        # draft_plan | generating | ready | error
    error_message: Mapped[str] = mapped_column(Text, default="")
    visual_bible: Mapped[dict] = mapped_column(JSON, default=dict)
    sources_meta: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)

    slides: Mapped[list["PresentationSlide"]] = relationship(
        back_populates="presentation",
        cascade="all, delete-orphan",
        order_by="PresentationSlide.position",
    )


class PresentationSlide(Base):
    """Diapositive individuelle (contenu structuré, notes d'orateur et visuel 16:9 associé)."""
    __tablename__ = "presentation_slides"
    __table_args__ = (UniqueConstraint("presentation_id", "position", name="uq_presentation_slides_pos"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    presentation_id: Mapped[str] = mapped_column(ForeignKey("presentations.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    slide_type: Mapped[str] = mapped_column(String(32), default="bullets")
    title: Mapped[str] = mapped_column(String(240), default="")
    subtitle: Mapped[str] = mapped_column(String(280), default="")
    category: Mapped[str] = mapped_column(String(80), default="")
    content_json: Mapped[dict] = mapped_column(JSON, default=dict)
    speaker_notes: Mapped[str] = mapped_column(Text, default="")
    image_prompt: Mapped[str] = mapped_column(Text, default="")
    generated_image_id: Mapped[str | None] = mapped_column(
        ForeignKey("generated_images.id", ondelete="SET NULL"), nullable=True, index=True
    )
    image_status: Mapped[str] = mapped_column(String(24), default="pending")
    image_error: Mapped[str] = mapped_column(Text, default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)

    presentation: Mapped[Presentation] = relationship(back_populates="slides")
    generated_image: Mapped[GeneratedImage | None] = relationship()


class DynamicComponent(Base):
    """Composant dynamique réutilisable de la bibliothèque « Mes Composants » (ADR-0009)."""
    __tablename__ = "dynamic_components"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    slug: Mapped[str] = mapped_column(String(120), index=True, default="composant")
    name: Mapped[str] = mapped_column(String(200), default="Nouveau composant")
    tagline: Mapped[str] = mapped_column(String(280), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    category: Mapped[str] = mapped_column(String(60), default="productivite")
    icon: Mapped[str] = mapped_column(String(40), default="puzzle")
    accent_tone: Mapped[str] = mapped_column(String(24), default="accent")
    mission: Mapped[str] = mapped_column(Text, default="")
    system_prompt: Mapped[str] = mapped_column(Text, default="")
    model: Mapped[str] = mapped_column(String(160), default="auto")
    creativity: Mapped[float] = mapped_column(Float, default=0.35)
    render_mode: Mapped[str] = mapped_column(String(24), default="native")  # native | custom_html
    is_pinned: Mapped[bool] = mapped_column(Boolean, default=False)
    is_reusable_card: Mapped[bool] = mapped_column(Boolean, default=False)
    is_shared_template: Mapped[bool] = mapped_column(Boolean, default=False)
    manifest_json: Mapped[dict] = mapped_column(JSON, default=dict)
    custom_html: Mapped[str] = mapped_column(Text, default="")
    canvas_files: Mapped[list] = mapped_column(JSON, default=list)
    user_state_json: Mapped[dict] = mapped_column(JSON, default=dict)
    version_number: Mapped[int] = mapped_column(Integer, default=1)
    versions_history: Mapped[list] = mapped_column(JSON, default=list)
    source_web_page_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)

    runs: Mapped[list["DynamicComponentRun"]] = relationship(
        back_populates="component",
        cascade="all, delete-orphan",
        order_by="DynamicComponentRun.updated_at.desc()",
    )


class DynamicComponentRun(Base):
    """Session d'exécution / discussion persistée d'un composant dynamique."""
    __tablename__ = "dynamic_component_runs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    component_id: Mapped[str] = mapped_column(ForeignKey("dynamic_components.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(240), default="Session")
    inputs_json: Mapped[dict] = mapped_column(JSON, default=dict)
    outputs_json: Mapped[dict] = mapped_column(JSON, default=dict)
    messages_json: Mapped[list] = mapped_column(JSON, default=list)
    status: Mapped[str] = mapped_column(String(24), default="completed")
    model_used: Mapped[str] = mapped_column(String(160), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)

    component: Mapped[DynamicComponent] = relationship(back_populates="runs")


class JarvisNote(Base):
    """Note rapide vocale ou écrite capturée via le Mode Jarvis, scopée par utilisateur."""

    __tablename__ = "jarvis_notes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200), default="")
    content: Mapped[str] = mapped_column(Text, default="")
    tags: Mapped[list] = mapped_column(JSON, default=list)
    pinned: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class JarvisReminder(Base):
    """Rappel programmé via le Mode Jarvis avec échéance horodatée et suivi d'annonce."""

    __tablename__ = "jarvis_reminders"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(240))
    due_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    status: Mapped[str] = mapped_column(String(24), default="pending", index=True)
    fired_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class JarvisWebhook(Base):
    """Webhook sortant pré-déclaré par l'utilisateur, déclenchable uniquement par `slug`."""

    __tablename__ = "jarvis_webhooks"
    __table_args__ = (UniqueConstraint("user_id", "slug", name="uq_jarvis_webhooks_user_slug"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    slug: Mapped[str] = mapped_column(String(64), index=True)
    label: Mapped[str] = mapped_column(String(160))
    target_url: Mapped[str] = mapped_column(String(600))
    http_method: Mapped[str] = mapped_column(String(10), default="POST")
    secret_header_name: Mapped[str] = mapped_column(String(80), default="")
    secret_header_value: Mapped[str] = mapped_column(String(400), default="")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    last_triggered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    last_status_code: Mapped[int | None] = mapped_column(Integer, nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class CourseDocumentBlob(Base):
    """Stockage binaire dédupliqué (SHA-256) directement en BDD pour garantie zéro perte."""

    __tablename__ = "course_document_blobs"

    sha256: Mapped[str] = mapped_column(String(64), primary_key=True)
    content_bytes: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, default=0)
    mime_type: Mapped[str] = mapped_column(String(120), default="application/octet-stream")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Course(Base):
    """Cahier de cours unifié (blocs ordonnables, métadonnées, corbeille réversible, ADR-0013)."""

    __tablename__ = "courses"
    __table_args__ = (
        UniqueConstraint("user_id", "legacy_learn_report_id", name="uq_courses_user_legacy_learn"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(255))
    theme: Mapped[str] = mapped_column(String(80), default="Autre", index=True)
    subthemes_json: Mapped[list] = mapped_column(JSON, default=list)
    class_level: Mapped[str] = mapped_column(String(100), default="", index=True)
    description: Mapped[str] = mapped_column(Text, default="")
    blocks_json: Mapped[list] = mapped_column(JSON, default=list)
    source_kind: Mapped[str] = mapped_column(String(40), default="upload")
    legacy_learn_report_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    vertex_model_override: Mapped[str] = mapped_column(String(140), default="")
    auto_model_last: Mapped[str] = mapped_column(String(140), default="")
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)

    documents: Mapped[list["CourseDocument"]] = relationship(
        back_populates="course",
        cascade="all, delete-orphan",
        order_by="CourseDocument.position",
    )
    artifacts: Mapped[list["CourseArtifact"]] = relationship(
        back_populates="course",
        cascade="all, delete-orphan",
        order_by="CourseArtifact.updated_at.desc()",
    )
    tutor_threads: Mapped[list["CourseTutorThread"]] = relationship(
        back_populates="course",
        cascade="all, delete-orphan",
        order_by="CourseTutorThread.updated_at.desc()",
    )
    srs_cards: Mapped[list["CourseSrsCard"]] = relationship(
        back_populates="course",
        cascade="all, delete-orphan",
    )


class CourseDocument(Base):
    """Document intégré dans un cours, relié à son binaire persistant en BDD + OCR & commentaires."""

    __tablename__ = "course_documents"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    course_id: Mapped[str] = mapped_column(ForeignKey("courses.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    blob_sha256: Mapped[str | None] = mapped_column(
        ForeignKey("course_document_blobs.sha256", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    filename: Mapped[str] = mapped_column(String(255))
    mime_type: Mapped[str] = mapped_column(String(120), default="application/octet-stream")
    size_bytes: Mapped[int] = mapped_column(Integer, default=0)
    ocr_engine: Mapped[str] = mapped_column(String(60), default="auto")
    ocr_text: Mapped[str] = mapped_column(Text, default="")
    ocr_pages_json: Mapped[list] = mapped_column(JSON, default=list)
    description_markdown: Mapped[str] = mapped_column(Text, default="")
    comments_json: Mapped[list] = mapped_column(JSON, default=list)
    position: Mapped[int] = mapped_column(Integer, default=0)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

    course: Mapped[Course] = relationship(back_populates="documents")


class CourseArtifact(Base):
    """Activité pédagogique persistée (quiz, flashcards, cloze, qa, mindmap, blank_page, erroneous_text, cheatsheet, mock_exam, podcast, slides)."""

    __tablename__ = "course_artifacts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    course_id: Mapped[str] = mapped_column(ForeignKey("courses.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(40), index=True)
    title: Mapped[str] = mapped_column(String(240), default="")
    config_json: Mapped[dict] = mapped_column(JSON, default=dict)
    payload_json: Mapped[dict] = mapped_column(JSON, default=dict)
    score_pct: Mapped[float | None] = mapped_column(Float, nullable=True, default=None)
    model_used: Mapped[str] = mapped_column(String(140), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)

    course: Mapped[Course] = relationship(back_populates="artifacts")


class CourseTutorThread(Base):
    """Fil de discussion persistant avec un Prof IA spécialisé (Feynman, Socrate, Élève naïf, Prof, Coach Exos)."""

    __tablename__ = "course_tutor_threads"
    __table_args__ = (
        UniqueConstraint("course_id", "user_id", "persona", name="uq_course_tutor_threads_persona"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    course_id: Mapped[str] = mapped_column(ForeignKey("courses.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    persona: Mapped[str] = mapped_column(String(40), index=True)
    messages_json: Mapped[list] = mapped_column(JSON, default=list)
    model_used: Mapped[str] = mapped_column(String(140), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)

    course: Mapped[Course] = relationship(back_populates="tutor_threads")


class CourseSrsCard(Base):
    """Carte de répétition espacée (algorithme SM-2) alimentée par flashcards, erreurs de quiz et oublis Page Blanche."""

    __tablename__ = "course_srs_cards"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    course_id: Mapped[str] = mapped_column(ForeignKey("courses.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    front: Mapped[str] = mapped_column(Text)
    back: Mapped[str] = mapped_column(Text)
    source_kind: Mapped[str] = mapped_column(String(40), default="flashcard")
    ease_factor: Mapped[float] = mapped_column(Float, default=2.5)
    interval_days: Mapped[int] = mapped_column(Integer, default=0)
    repetitions: Mapped[int] = mapped_column(Integer, default=0)
    next_review_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    last_reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

    course: Mapped[Course] = relationship(back_populates="srs_cards")


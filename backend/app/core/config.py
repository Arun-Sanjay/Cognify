from datetime import date
from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # ── App ──
    app_name: str = "Cognify API"
    app_version: str = "0.1.0"
    environment: str = "development"
    api_v1_prefix: str = "/api/v1"

    # ── Database ──
    database_url: str = "sqlite:///./cognify.db"

    # ── Auth ──
    jwt_secret_key: str = "change-me-in-production"
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 60 * 24 * 7  # 7 days

    # ── Supabase ──
    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""
    supabase_storage_bucket: str = "cognify-documents"

    # ── AI/ML services ──
    anthropic_api_key: str = ""
    anthropic_model_dev: str = "claude-haiku-4-5-20251001"
    anthropic_model_prod: str = "claude-opus-4-6"
    use_production_model: bool = False  # flip to True only for production/demo

    openai_api_key: str = ""  # for Whisper
    elevenlabs_api_key: str = ""  # Scribe ASR + TTS

    # ── ElevenLabs Conversational AI (Agents) — real-time voice ──
    elevenlabs_agent_id: str = ""
    elevenlabs_api_base: str = "https://api.elevenlabs.io"

    @property
    def conversational_agent_available(self) -> bool:
        """True when the real-time voice agent can be used."""
        return bool(self.elevenlabs_api_key and self.elevenlabs_agent_id)

    # ── CORS ──
    frontend_url: str = "http://localhost:5173"
    cors_allowed_origins: str = "http://localhost:5173,http://localhost:3000"

    @property
    def cors_origins_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_allowed_origins.split(",") if origin.strip()]

    @property
    def active_anthropic_model(self) -> str:
        """Production model only when USE_PRODUCTION_MODEL=True; the cheap dev model otherwise."""
        return self.anthropic_model_prod if self.use_production_model else self.anthropic_model_dev

    # ── Learn (curated video lectures) ──
    # Directory holding catalog.json + per-unit content. Empty = the repo's
    # `backend/content/learn` (resolved from this file, so cwd doesn't matter).
    learn_content_dir: str = ""
    misconception_preview: bool = False
    # GATE exam start — paces the spaced-review schedule for quiz mistakes.
    gate_exam_date: date = date(2027, 2, 6)

    # ── Rate limiting ──
    claude_requests_per_minute: int = 20  # per-user limit to prevent runaway costs

    # ── Audio storage retention ──
    # Recordings older than this are purged on a periodic background task.
    audio_retention_days: int = 7
    # How often the cleanup loop wakes up. Set to 0 to disable.
    audio_cleanup_interval_hours: int = 6


@lru_cache
def get_settings() -> Settings:
    return Settings()

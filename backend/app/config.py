import os


class Settings:
    ENV: str = os.getenv("ENV", "development").strip().lower() or "development"
    OPENROUTER_API_KEY: str = os.getenv("OPENROUTER_API_KEY", "").strip()
    OPENROUTER_BASE_URL: str = os.getenv("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1").rstrip("/")
    TTS_MODEL: str = os.getenv("TTS_MODEL", "google/gemini-3.8-flash-tts").strip() or "google/gemini-3.8-flash-tts"
    TTS_VOICE: str = os.getenv("TTS_VOICE", "Charon").strip() or "Charon"
    AUTH_TOKEN_TTL_SECONDS: int = max(300, int(os.getenv("AUTH_TOKEN_TTL_SECONDS", "86400")))

    @property
    def is_production(self) -> bool:
        return self.ENV == "production"


settings = Settings()

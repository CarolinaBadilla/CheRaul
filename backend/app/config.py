import os


class Settings:
    OPENROUTER_API_KEY: str = os.getenv("OPENROUTER_API_KEY", "").strip()
    OPENROUTER_BASE_URL: str = os.getenv("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1").rstrip("/")
    TTS_MODEL: str = os.getenv("TTS_MODEL", "google/gemini-3.8-flash-tts").strip() or "google/gemini-3.8-flash-tts"
    TTS_VOICE: str = os.getenv("TTS_VOICE", "Charon").strip() or "Charon"


settings = Settings()

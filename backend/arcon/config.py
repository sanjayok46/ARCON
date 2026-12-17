"""Server-side settings. Secrets are read from the environment only."""
import os
from dataclasses import dataclass

GROQ_VOICES = ("daniel", "troy", "austin", "autumn", "diana", "hannah")


@dataclass(frozen=True)
class Settings:
    groq_api_key: str
    access_code: str
    on_vercel: bool
    base_url: str
    chat_model: str
    stt_model: str
    tts_model: str


def get_settings() -> Settings:
    env = os.environ.get
    return Settings(
        groq_api_key=env("GROQ_API_KEY", "").strip(),
        access_code=env("ARCON_ACCESS_CODE", "").strip(),
        on_vercel=bool(env("VERCEL")),
        base_url=env("GROQ_BASE_URL", "https://api.groq.com/openai/v1").rstrip("/"),
        chat_model=env("ARCON_CHAT_MODEL", "openai/gpt-oss-120b"),
        stt_model=env("ARCON_STT_MODEL", "whisper-large-v3-turbo"),
        tts_model=env("ARCON_TTS_MODEL", "canopylabs/orpheus-v1-english"),
    )
# Optional Google OAuth configuration; all credentials remain server-side.

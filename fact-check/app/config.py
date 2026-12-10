import os
from dataclasses import dataclass


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, default))
    except ValueError:
        return default


@dataclass
class Settings:
    provider: str
    gemini_key: str
    gemini_model: str
    groq_key: str
    groq_model: str
    groq_whisper_model: str
    exa_key: str
    mock: bool
    max_claims: int
    llm_concurrency: int
    exa_results: int


def load_settings() -> Settings:
    mock = os.getenv("CLAIM_CHECKER_MOCK", "0").lower() in ("1", "true", "yes")
    gemini_key = os.getenv("GEMINI_API_KEY", "")
    groq_key = os.getenv("GROQ_API_KEY", "")
    provider = os.getenv("LLM_PROVIDER", "").lower()
    if not provider:
        provider = "mock" if mock else ("groq" if groq_key else ("gemini" if gemini_key else ""))
    return Settings(
        provider=provider,
        gemini_key=gemini_key,
        gemini_model=os.getenv("GEMINI_MODEL", "gemini-2.5-flash"),
        groq_key=groq_key,
        groq_model=os.getenv("GROQ_MODEL", "openai/gpt-oss-120b"),
        groq_whisper_model=os.getenv("GROQ_WHISPER_MODEL", "whisper-large-v3-turbo"),
        exa_key=os.getenv("EXA_API_KEY", ""),
        mock=mock,
        max_claims=_int("MAX_CLAIMS", 5),
        llm_concurrency=_int("LLM_CONCURRENCY", 3),
        exa_results=_int("EXA_RESULTS", 4),
    )

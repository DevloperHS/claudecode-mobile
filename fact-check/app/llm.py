"""LLM providers: Gemini (free tier), Groq (free tier), and a mock for tests/demo.

Every call goes through `json_call`, which returns parsed JSON and retries on
429/5xx with backoff, because free tiers rate-limit hard.
"""
from __future__ import annotations

import asyncio
import base64
import json
import random
import re
from typing import Any, Callable

import httpx

from .config import Settings


class LLMError(RuntimeError):
    pass


def parse_json(text: str) -> Any:
    text = text.strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.S).strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        m = re.search(r"(\{.*\}|\[.*\])", text, flags=re.S)
        if m:
            return json.loads(m.group(1))
        raise LLMError(f"Model did not return JSON: {text[:200]}")


class BaseLLM:
    name = "base"

    def __init__(self, concurrency: int = 3):
        self._sem = asyncio.Semaphore(max(1, concurrency))

    async def _raw(self, prompt: str, system: str) -> str:  # pragma: no cover
        raise NotImplementedError

    async def json_call(self, task: str, prompt: str, system: str = "", retries: int = 4) -> Any:
        delay = 2.0
        last: Exception | None = None
        for attempt in range(retries + 1):
            async with self._sem:
                try:
                    return parse_json(await self._raw(prompt, system))
                except httpx.HTTPStatusError as e:
                    last = e
                    if e.response.status_code not in (429, 500, 502, 503, 504):
                        raise LLMError(f"{self.name} HTTP {e.response.status_code}: {e.response.text[:300]}")
                except (httpx.TransportError, LLMError) as e:
                    last = e
            if attempt < retries:
                await asyncio.sleep(delay + random.random())
                delay *= 2
        raise LLMError(f"{self.name} failed after retries ({task}): {last}")

    async def transcribe_audio(self, data: bytes, mime: str) -> str:
        raise LLMError(f"Audio transcription needs Gemini; provider is {self.name}")

    async def transcribe_youtube(self, url: str) -> str:
        raise LLMError(f"YouTube fallback needs Gemini; provider is {self.name}")


class GeminiLLM(BaseLLM):
    name = "gemini"
    base = "https://generativelanguage.googleapis.com/v1beta/models"

    def __init__(self, key: str, model: str, concurrency: int = 3):
        super().__init__(concurrency)
        if not key:
            raise LLMError("GEMINI_API_KEY is not set")
        self.key, self.model = key, model

    async def _generate(self, parts: list, system: str = "", json_mode: bool = True, timeout: float = 90) -> str:
        body: dict = {"contents": [{"role": "user", "parts": parts}], "generationConfig": {"temperature": 0.2}}
        if json_mode:
            body["generationConfig"]["responseMimeType"] = "application/json"
        if system:
            body["systemInstruction"] = {"parts": [{"text": system}]}
        async with httpx.AsyncClient(timeout=timeout) as c:
            r = await c.post(f"{self.base}/{self.model}:generateContent",
                             headers={"x-goog-api-key": self.key}, json=body)
            r.raise_for_status()
            data = r.json()
        try:
            return "".join(p.get("text", "") for p in data["candidates"][0]["content"]["parts"])
        except (KeyError, IndexError):
            raise LLMError(f"Gemini returned no text: {str(data)[:300]}")

    async def _raw(self, prompt: str, system: str) -> str:
        return await self._generate([{"text": prompt}], system)

    async def transcribe_audio(self, data: bytes, mime: str) -> str:
        parts = [{"inline_data": {"mime_type": mime, "data": base64.b64encode(data).decode()}},
                 {"text": "Transcribe this audio verbatim. Return plain text only."}]
        async with self._sem:
            return await self._generate(parts, json_mode=False, timeout=300)

    async def transcribe_youtube(self, url: str) -> str:
        parts = [{"file_data": {"file_uri": url}},
                 {"text": "Transcribe what is said in this video as plain text. No commentary."}]
        async with self._sem:
            return await self._generate(parts, json_mode=False, timeout=300)


class GroqLLM(BaseLLM):
    """Groq Cloud (OpenAI-compatible). Free tier. Whisper handles audio too."""
    name = "groq"
    base = "https://api.groq.com/openai/v1"
    transport: httpx.AsyncBaseTransport | None = None  # tests inject a mock

    def __init__(self, key: str, model: str, concurrency: int = 3,
                 whisper_model: str = "whisper-large-v3-turbo"):
        super().__init__(concurrency)
        if not key:
            raise LLMError("GROQ_API_KEY is not set")
        self.key, self.model, self.whisper_model = key, model, whisper_model
        self._json_mode = True

    def _client(self, timeout: float) -> httpx.AsyncClient:
        return httpx.AsyncClient(timeout=timeout, transport=self.transport,
                                 headers={"Authorization": f"Bearer {self.key}"})

    async def _raw(self, prompt: str, system: str) -> str:
        msgs = ([{"role": "system", "content": system}] if system else []) + [{"role": "user", "content": prompt}]
        body = {"model": self.model, "messages": msgs, "temperature": 0.2}
        if self._json_mode:
            body["response_format"] = {"type": "json_object"}
        async with self._client(90) as c:
            r = await c.post(f"{self.base}/chat/completions", json=body)
            if r.status_code == 400 and self._json_mode and "response_format" in r.text:
                self._json_mode = False  # model doesn't do JSON mode; rely on prompt + parser
                body.pop("response_format")
                r = await c.post(f"{self.base}/chat/completions", json=body)
            r.raise_for_status()
            return r.json()["choices"][0]["message"]["content"] or ""

    async def transcribe_audio(self, data: bytes, mime: str) -> str:
        ext = mime.split("/")[-1].replace("mpeg", "mp3")
        async with self._sem:
            async with self._client(300) as c:
                r = await c.post(f"{self.base}/audio/transcriptions",
                                 data={"model": self.whisper_model, "response_format": "text"},
                                 files={"file": (f"audio.{ext}", data, mime)})
                if r.status_code >= 400:
                    raise LLMError(f"Groq Whisper HTTP {r.status_code}: {r.text[:300]}")
                return r.text


class MockLLM(BaseLLM):
    """Deterministic fake. `handlers` maps task name -> fn(prompt) -> JSON-able."""
    name = "mock"

    def __init__(self, handlers: dict[str, Callable[[str], Any]] | None = None):
        super().__init__(8)
        self.handlers = handlers or default_mock_handlers()
        self.calls: list[str] = []

    async def json_call(self, task: str, prompt: str, system: str = "", retries: int = 0) -> Any:
        self.calls.append(task)
        await asyncio.sleep(0.01)
        return self.handlers[task](prompt)


def default_mock_handlers() -> dict[str, Callable[[str], Any]]:
    def extract(prompt: str):
        body = prompt.split("CONTENT:", 1)[-1]
        sents = [s.strip() for s in re.split(r"(?<=[.!?])\s+", body) if len(s.strip()) > 30]
        return {"claims": [{"claim": s, "context": ""} for s in sents[:3]]}

    def agent(prompt: str):
        stance = "supports" if "ROLE: supporter" in prompt else ("refutes" if "ROLE: skeptic" in prompt else "insufficient")
        return {"stance": stance, "confidence": 0.6, "summary": f"Mock {stance} finding.", "key_sources": []}

    def judge(prompt: str):
        ids = re.findall(r"CLAIM_ID: (\d+)", prompt)
        return {"verdicts": [{"id": int(i), "verdict": "UNVERIFIABLE", "confidence": 50,
                              "reasoning": "Mock mode: no real evidence was checked."} for i in ids],
                "overall": "Mock run. Set real API keys for actual verdicts."}

    return {"extract_claims": extract, "agent": agent, "judge": judge}


def make_llm(s: Settings) -> BaseLLM:
    if s.provider == "mock":
        return MockLLM()
    if s.provider == "gemini":
        return GeminiLLM(s.gemini_key, s.gemini_model, s.llm_concurrency)
    if s.provider == "groq":
        return GroqLLM(s.groq_key, s.groq_model, s.llm_concurrency, s.groq_whisper_model)
    raise LLMError("No LLM configured. Set GEMINI_API_KEY or GROQ_API_KEY (or CLAIM_CHECKER_MOCK=1).")

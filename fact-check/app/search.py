"""Exa search client (+ mock)."""
from __future__ import annotations

import asyncio
from dataclasses import dataclass, asdict

import httpx


class SearchError(RuntimeError):
    pass


@dataclass
class Hit:
    title: str
    url: str
    published: str
    text: str

    def to_dict(self):
        return asdict(self)


class ExaSearch:
    base = "https://api.exa.ai"

    def __init__(self, key: str, num_results: int = 4, concurrency: int = 4):
        if not key:
            raise SearchError("EXA_API_KEY is not set")
        self.key, self.n = key, num_results
        self._sem = asyncio.Semaphore(concurrency)

    async def search(self, query: str) -> list[Hit]:
        body = {"query": query[:500], "numResults": self.n, "type": "auto",
                "contents": {"text": {"maxCharacters": 1500}}}
        delay = 1.5
        for attempt in range(4):
            async with self._sem:
                async with httpx.AsyncClient(timeout=45) as c:
                    r = await c.post(f"{self.base}/search", headers={"x-api-key": self.key}, json=body)
            if r.status_code == 429 or r.status_code >= 500:
                await asyncio.sleep(delay)
                delay *= 2
                continue
            if r.status_code >= 400:
                raise SearchError(f"Exa HTTP {r.status_code}: {r.text[:300]}")
            return [Hit(x.get("title") or "", x.get("url", ""), x.get("publishedDate") or "",
                        (x.get("text") or "")[:1500]) for x in r.json().get("results", [])]
        raise SearchError("Exa kept rate-limiting")

    async def contents(self, url: str) -> str:
        """Fetch page text through Exa (works for some social/JS-heavy pages)."""
        async with httpx.AsyncClient(timeout=45) as c:
            r = await c.post(f"{self.base}/contents", headers={"x-api-key": self.key},
                             json={"urls": [url], "text": True})
        if r.status_code >= 400:
            return ""
        res = r.json().get("results") or []
        return (res[0].get("text") or "") if res else ""


class MockSearch:
    def __init__(self):
        self.queries: list[str] = []

    async def search(self, query: str) -> list[Hit]:
        self.queries.append(query)
        await asyncio.sleep(0.01)
        return [Hit("Example source", "https://example.com/source", "", f"Mock result for: {query[:80]}")]

    async def contents(self, url: str) -> str:
        return ""

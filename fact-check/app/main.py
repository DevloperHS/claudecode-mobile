from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from .config import load_settings
from .ingest import IngestError, ingest
from .llm import LLMError, make_llm
from .pipeline import check_document
from .search import ExaSearch, MockSearch, SearchError

app = FastAPI(title="Claim Checker")
STATIC = Path(__file__).parent / "static"


class CheckRequest(BaseModel):
    url: str = Field(..., max_length=2000)
    max_claims: int | None = Field(None, ge=1, le=10)


def _deps():
    s = load_settings()
    llm = make_llm(s)
    search = MockSearch() if s.provider == "mock" else ExaSearch(s.exa_key, s.exa_results)
    return s, llm, search


@app.get("/")
def index():
    return FileResponse(STATIC / "index.html")


@app.get("/api/health")
def health():
    s = load_settings()
    return {"ok": True, "provider": s.provider or None, "exa": bool(s.exa_key), "mock": s.provider == "mock"}


@app.post("/api/check")
async def check(req: CheckRequest):
    try:
        s, llm, search = _deps()
    except (LLMError, SearchError) as e:
        raise HTTPException(500, str(e))
    try:
        doc = await ingest(req.url.strip(), llm, search)
        result = await check_document(doc, llm, search, req.max_claims or s.max_claims)
    except IngestError as e:
        raise HTTPException(422, str(e))
    except (LLMError, SearchError) as e:
        raise HTTPException(502, str(e))
    result["provider"] = llm.name
    return result

import asyncio

import pytest

from app import ingest as ingest_mod
from app.ingest import IngestError, audio_mime, ingest, youtube_id
from app.llm import MockLLM, default_mock_handlers, parse_json
from app.pipeline import AGENTS, check_document
from app.search import MockSearch

ARTICLE = """<html><head><title>Space facts</title></head><body><article>
<h1>Space facts</h1>
<p>The Great Wall of China is visible from the Moon with the naked eye, according to many textbooks.</p>
<p>Mount Everest is 8,849 metres tall, as measured by a joint China-Nepal survey in 2020.</p>
<p>Light from the Sun takes about eight minutes and twenty seconds to reach Earth.</p>
<p>I personally think space is the coolest subject anyone could ever study at school.</p>
</article></body></html>"""


def run(coro):
    return asyncio.run(coro)


def test_url_helpers():
    assert youtube_id("https://youtu.be/dQw4w9WgXcQ") == "dQw4w9WgXcQ"
    assert youtube_id("https://www.youtube.com/watch?v=abc123xyz&t=3") == "abc123xyz"
    assert youtube_id("https://m.youtube.com/shorts/abcdef12") == "abcdef12"
    assert youtube_id("https://example.com/watch?v=x") is None
    assert audio_mime("https://cdn.site/ep1.mp3?dl=1") == "audio/mp3"
    assert audio_mime("https://site/page") is None


def test_parse_json_handles_fences():
    assert parse_json('```json\n{"a": 1}\n```') == {"a": 1}
    assert parse_json('Sure! {"a": [1,2]} thanks') == {"a": [1, 2]}


def test_ingest_article(monkeypatch):
    async def fake_fetch(url):
        return ARTICLE
    monkeypatch.setattr(ingest_mod, "fetch_html", fake_fetch)
    doc = run(ingest("https://news.example.com/space", MockLLM()))
    assert doc.kind == "article" and "Everest" in doc.text and doc.via == "trafilatura"


def test_ingest_falls_back_to_exa_contents(monkeypatch):
    async def fake_fetch(url):
        return "<html><body><div id=app></div></body></html>"
    monkeypatch.setattr(ingest_mod, "fetch_html", fake_fetch)

    class S(MockSearch):
        async def contents(self, url):
            return "The tweet says the Eiffel Tower was completed in 1889 for the World's Fair in Paris."
    doc = run(ingest("https://x.com/someone/status/1", MockLLM(), S()))
    assert doc.kind == "social" and doc.via == "exa-contents"


def test_ingest_youtube_fallback_errors_cleanly(monkeypatch):
    def boom(vid):
        raise RuntimeError("blocked")
    monkeypatch.setattr(ingest_mod, "_yt_transcript", boom)
    with pytest.raises(IngestError):
        run(ingest("https://youtu.be/abcdefghijk", MockLLM()))


def test_ingest_youtube_transcript(monkeypatch):
    monkeypatch.setattr(ingest_mod, "_yt_transcript", lambda vid: "Water boils at 100 degrees Celsius at sea level.")
    doc = run(ingest("https://youtu.be/abcdefghijk", MockLLM()))
    assert doc.kind == "youtube" and "boils" in doc.text


def test_bad_url():
    with pytest.raises(IngestError):
        run(ingest("not a url", MockLLM()))


def test_full_pipeline_parallel_fanout(monkeypatch):
    async def fake_fetch(url):
        return ARTICLE
    monkeypatch.setattr(ingest_mod, "fetch_html", fake_fetch)
    llm, search = MockLLM(), MockSearch()
    doc = run(ingest("https://news.example.com/space", llm))
    res = run(check_document(doc, llm, search, max_claims=3))
    assert len(res["claims"]) == 3
    # 1 extraction + 3 agents per claim + 1 orchestrator call
    assert llm.calls.count("agent") == 3 * len(AGENTS)
    assert llm.calls.count("extract_claims") == 1 and llm.calls.count("judge") == 1
    assert len(search.queries) == 9
    for c in res["claims"]:
        assert c["verdict"] in ("TRUE", "FALSE", "UNVERIFIABLE")
        assert 0 <= c["confidence"] <= 100
        assert {a["agent"] for a in c["agents"]} == set(AGENTS)


def test_orchestrator_failure_falls_back_to_votes(monkeypatch):
    h = default_mock_handlers()
    h["agent"] = lambda p: {"stance": "refutes", "confidence": 0.9, "summary": "x", "key_sources": [1]}

    def bad_judge(p):
        raise RuntimeError("quota")
    h["judge"] = bad_judge

    async def fake_fetch(url):
        return ARTICLE
    monkeypatch.setattr(ingest_mod, "fetch_html", fake_fetch)
    llm = MockLLM(h)
    doc = run(ingest("https://news.example.com/space", llm))
    res = run(check_document(doc, llm, MockSearch(), max_claims=2))
    assert all(c["verdict"] == "FALSE" for c in res["claims"])


def test_agent_failure_is_isolated(monkeypatch):
    class FlakySearch(MockSearch):
        async def search(self, q):
            if "fact check" in q:
                raise RuntimeError("exa down")
            return await super().search(q)

    async def fake_fetch(url):
        return ARTICLE
    monkeypatch.setattr(ingest_mod, "fetch_html", fake_fetch)
    llm = MockLLM()
    doc = run(ingest("https://news.example.com/space", llm))
    res = run(check_document(doc, llm, FlakySearch(), max_claims=1))
    sk = [a for a in res["claims"][0]["agents"] if a["agent"] == "skeptic"][0]
    assert sk.get("error") and res["claims"][0]["verdict"]


def test_api_end_to_end_mock(monkeypatch):
    from fastapi.testclient import TestClient
    from app.main import app

    async def fake_fetch(url):
        return ARTICLE
    monkeypatch.setattr(ingest_mod, "fetch_html", fake_fetch)
    monkeypatch.setenv("CLAIM_CHECKER_MOCK", "1")
    c = TestClient(app)
    assert c.get("/api/health").json()["mock"] is True
    assert "Claim Checker" in c.get("/").text
    r = c.post("/api/check", json={"url": "https://news.example.com/space"})
    assert r.status_code == 200, r.text
    assert len(r.json()["claims"]) == 3
    assert c.post("/api/check", json={"url": "nope"}).status_code == 422


def test_api_without_keys(monkeypatch):
    from fastapi.testclient import TestClient
    from app.main import app
    for k in ("CLAIM_CHECKER_MOCK", "GEMINI_API_KEY", "GROQ_API_KEY", "LLM_PROVIDER"):
        monkeypatch.delenv(k, raising=False)
    r = TestClient(app).post("/api/check", json={"url": "https://a.example.com"})
    assert r.status_code == 500 and "GEMINI_API_KEY" in r.json()["detail"]


def test_groq_provider_json_and_fallback():
    import json as _json
    import httpx
    from app.llm import GroqLLM
    seen = []

    def handler(req: httpx.Request):
        body = _json.loads(req.content)
        seen.append(body)
        assert str(req.url) == "https://api.groq.com/openai/v1/chat/completions"
        assert req.headers["authorization"] == "Bearer test-key"
        if "response_format" in body:
            return httpx.Response(400, json={"error": {"message": "response_format not supported"}})
        return httpx.Response(200, json={"choices": [{"message": {"content": '```json\n{"ok": true}\n```'}}]})

    llm = GroqLLM("test-key", "openai/gpt-oss-120b")
    llm.transport = httpx.MockTransport(handler)
    assert run(llm.json_call("t", "hi", "sys")) == {"ok": True}
    assert seen[0]["model"] == "openai/gpt-oss-120b" and seen[0]["messages"][0]["role"] == "system"
    assert "response_format" not in seen[-1]


def test_groq_whisper_audio():
    import httpx
    from app.llm import GroqLLM

    def handler(req: httpx.Request):
        assert req.url.path.endswith("/audio/transcriptions")
        assert b"whisper-large-v3-turbo" in req.content
        return httpx.Response(200, text="The moon is 384,400 km from Earth.")

    llm = GroqLLM("k", "openai/gpt-oss-120b")
    llm.transport = httpx.MockTransport(handler)
    assert "384,400" in run(llm.transcribe_audio(b"fake", "audio/mp3"))


def test_provider_autoselect(monkeypatch):
    from app.config import load_settings
    for k in ("CLAIM_CHECKER_MOCK", "LLM_PROVIDER", "GEMINI_API_KEY", "GROQ_API_KEY"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("GEMINI_API_KEY", "g")
    assert load_settings().provider == "gemini"
    monkeypatch.setenv("GROQ_API_KEY", "q")
    s = load_settings()
    assert s.provider == "groq" and s.groq_model == "openai/gpt-oss-120b"

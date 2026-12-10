# Claim Checker

Paste a link. It pulls out the factual claims, sends **three agents per claim** to search the web in parallel (Exa), and an **orchestrator** gives each claim a verdict (TRUE / FALSE / UNVERIFIABLE) with a 0–100 confidence score and a collapsible report.

Free tier only: Groq (default, `openai/gpt-oss-120b`) or Gemini for the LLM, and Exa for search.

## How it works

```
link ──► ingest ──► extract claims (1 LLM call)
                         │
         ┌───────────────┼───────────────┐   per claim, all in parallel
   Evidence finder    Skeptic      Source auditor
   (Exa: claim)   (Exa: + "fact    (Exa: + "official
                   check false")    data study")
         └───────────────┼───────────────┘
                         ▼
             Orchestrator (1 LLM call) ──► verdict + confidence + report
```

| Link type | How text is pulled (all free) |
|---|---|
| Article / blog | `trafilatura` |
| Social (X, Reddit, LinkedIn…) | `trafilatura`, falls back to Exa `/contents` |
| YouTube | `youtube-transcript-api`, falls back to Gemini reading the video URL |
| Audio file (.mp3/.wav/.m4a/.ogg/.flac, ≤20 MB) | Groq Whisper (`whisper-large-v3-turbo`) or Gemini |

LLM calls per run: `1 + 3 × claims + 1` (17 for 5 claims). A semaphore plus retry/backoff on 429 keeps it inside free-tier rate limits. If an agent or the orchestrator fails, the run still finishes (verdict falls back to agent votes).

## Run it

```bash
pip install -r requirements.txt
cp .env.example .env        # fill GROQ_API_KEY and EXA_API_KEY
set -a; source .env; set +a
uvicorn app.main:app --reload    # open http://localhost:8000
# or
python cli.py https://example.com/some-article
```

No keys yet? `CLAIM_CHECKER_MOCK=1 uvicorn app.main:app` runs with a fake model and fake search.

### Env vars

| Var | Default | Notes |
|---|---|---|
| `GROQ_API_KEY` | — | Free key from console.groq.com. Used first if set |
| `GROQ_MODEL` | `openai/gpt-oss-120b` | Free-tier production model (30 req/min). `openai/gpt-oss-20b` or `llama-3.3-70b-versatile` also work |
| `GROQ_WHISPER_MODEL` | `whisper-large-v3-turbo` | Audio transcription |
| `GEMINI_API_KEY` | — | Free key from Google AI Studio. Used if no Groq key, or `LLM_PROVIDER=gemini` |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Any model your key can use |
| `EXA_API_KEY` | — | Exa dashboard |
| `MAX_CLAIMS` | 5 | Claims checked per link |
| `LLM_CONCURRENCY` | 3 | Lower it if you hit 429s |
| `EXA_RESULTS` | 4 | Results per agent search |
| `CLAIM_CHECKER_MOCK` | 0 | 1 = no keys needed |

Groq's free tier caps tokens per minute (about 8K on gpt-oss-120b), so long pages can hit 429s. Retries handle short bursts; lower `LLM_CONCURRENCY` or `MAX_CLAIMS` if runs keep failing.

The YouTube fallback (videos with no captions) needs Gemini. With Groq only, those videos return a clear error.

## API

`POST /api/check` `{"url": "...", "max_claims": 5}` → `{title, kind, via, overall, seconds, claims: [{claim, context, verdict, confidence, reasoning, agents: [{label, stance, confidence, summary, sources}]}]}`

`GET /api/health` → which provider and keys are set.

## Deploy (Render)

`render.yaml` is included (service root is `fact-check/`; move the file to the repo root or point Render at it): free web service, set `GROQ_API_KEY` and `EXA_API_KEY` in the dashboard (`GEMINI_API_KEY` optional).

## Tests

```bash
pip install -r requirements-dev.txt
pytest -q
```

Tests run offline with mock LLM/search and saved HTML.

## Layout

```
app/config.py     env settings
app/llm.py        Groq / Gemini / mock providers, JSON parsing, retries
app/search.py     Exa search + contents
app/ingest.py     link -> text
app/pipeline.py   claim extraction, 3 agents, orchestrator
app/main.py       FastAPI
app/static/       UI
cli.py            terminal version
```

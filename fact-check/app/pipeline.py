"""Claim extraction -> 3 checker agents per claim (parallel, Exa) -> orchestrator verdicts."""
from __future__ import annotations

import asyncio
import json
import time
from typing import Any

from .ingest import Document
from .llm import BaseLLM
from .search import Hit

EXTRACT_SYSTEM = "You extract checkable factual claims from content. Output JSON only."
EXTRACT_PROMPT = """Extract up to {n} short, atomic, checkable factual claims from the content below.
Rules:
- One fact per claim, self-contained (resolve pronouns, add who/what/when from context).
- Skip opinions, predictions, jokes, and vague statements.
- Prefer the most important / surprising claims.
Return JSON: {{"claims": [{{"claim": "...", "context": "short quote or where it appears"}}]}}

TITLE: {title}
CONTENT:
{text}"""

# The three agent types. Each searches Exa with its own angle and judges what it finds.
AGENTS: dict[str, dict[str, str]] = {
    "supporter": {
        "label": "Evidence finder",
        "query": "{claim}",
        "brief": "Find evidence that CONFIRMS the claim. Be honest if you find none.",
    },
    "skeptic": {
        "label": "Skeptic",
        "query": "{claim} fact check false misleading debunked",
        "brief": "Look for evidence that CONTRADICTS the claim, fact-checks, or corrections. Be honest if it holds up.",
    },
    "auditor": {
        "label": "Source auditor",
        "query": "{claim} official data study primary source",
        "brief": "Look for PRIMARY/authoritative sources (official stats, papers, original reporting) and judge the claim on those alone. Down-weight blogs and social posts.",
    },
}

AGENT_SYSTEM = "You are a careful fact-checking agent. Use only the search results given. Output JSON only."
AGENT_PROMPT = """ROLE: {role}
TASK: {brief}

CLAIM: {claim}
CONTEXT FROM SOURCE: {context}
TODAY: {today}

SEARCH RESULTS:
{results}

Return JSON:
{{"stance": "supports" | "refutes" | "insufficient",
  "confidence": 0.0-1.0,
  "summary": "2-3 sentences citing results by [n]",
  "key_sources": [n, ...]}}"""

JUDGE_SYSTEM = "You are the orchestrator of a fact-checking team. Weigh agent reports and give final verdicts. Output JSON only."
JUDGE_PROMPT = """For each claim, three agents searched the web independently:
- Evidence finder (looks for confirmation)
- Skeptic (looks for contradiction)
- Source auditor (primary/authoritative sources only)

Give each claim a verdict:
- TRUE: credible evidence supports it
- FALSE: credible evidence contradicts it (include misleading/out-of-context)
- UNVERIFIABLE: evidence too thin or conflicting
confidence is 0-100. Weight the source auditor highest. Agents agreeing raises confidence.

{blocks}

Return JSON:
{{"verdicts": [{{"id": <CLAIM_ID>, "verdict": "TRUE"|"FALSE"|"UNVERIFIABLE", "confidence": 0-100, "reasoning": "2-3 sentences"}}],
  "overall": "1-2 sentence summary of the content's reliability"}}"""


def _fmt_hits(hits: list[Hit]) -> str:
    if not hits:
        return "(no results)"
    return "\n\n".join(f"[{i}] {h.title} ({h.url}) {h.published[:10]}\n{h.text[:900]}"
                       for i, h in enumerate(hits, 1))


def _clamp01(x: Any) -> float:
    try:
        return max(0.0, min(1.0, float(x)))
    except (TypeError, ValueError):
        return 0.0


async def extract_claims(doc: Document, llm: BaseLLM, n: int) -> list[dict]:
    out = await llm.json_call("extract_claims",
                              EXTRACT_PROMPT.format(n=n, title=doc.title, text=doc.text[:15000]),
                              EXTRACT_SYSTEM)
    claims = out.get("claims", []) if isinstance(out, dict) else out
    clean, seen = [], set()
    for c in claims:
        text = (c.get("claim") if isinstance(c, dict) else str(c) or "").strip()
        if text and text.lower() not in seen:
            seen.add(text.lower())
            clean.append({"claim": text, "context": (c.get("context", "") if isinstance(c, dict) else "")})
    return clean[:n]


async def run_agent(kind: str, claim: dict, llm: BaseLLM, search) -> dict:
    spec = AGENTS[kind]
    t0 = time.time()
    try:
        hits = await search.search(spec["query"].format(claim=claim["claim"]))
        res = await llm.json_call("agent", AGENT_PROMPT.format(
            role=kind, brief=spec["brief"], claim=claim["claim"], context=claim.get("context", ""),
            today=time.strftime("%Y-%m-%d"), results=_fmt_hits(hits)), AGENT_SYSTEM)
        idx = [i for i in res.get("key_sources", []) if isinstance(i, int) and 1 <= i <= len(hits)]
        sources = [hits[i - 1].to_dict() for i in idx] or [h.to_dict() for h in hits[:2]]
        stance = res.get("stance") if res.get("stance") in ("supports", "refutes", "insufficient") else "insufficient"
        return {"agent": kind, "label": spec["label"], "stance": stance,
                "confidence": _clamp01(res.get("confidence")), "summary": res.get("summary", ""),
                "sources": [{"title": s["title"], "url": s["url"]} for s in sources],
                "seconds": round(time.time() - t0, 1)}
    except Exception as e:
        return {"agent": kind, "label": spec["label"], "stance": "insufficient", "confidence": 0.0,
                "summary": f"Agent failed: {e}", "sources": [], "error": True,
                "seconds": round(time.time() - t0, 1)}


def _fallback_verdict(reports: list[dict]) -> dict:
    score = sum((1 if r["stance"] == "supports" else -1 if r["stance"] == "refutes" else 0) * r["confidence"]
                for r in reports)
    if score > 0.5:
        return {"verdict": "TRUE", "confidence": int(min(90, 50 + score * 20))}
    if score < -0.5:
        return {"verdict": "FALSE", "confidence": int(min(90, 50 - score * 20))}
    return {"verdict": "UNVERIFIABLE", "confidence": 40}


async def judge(claims: list[dict], llm: BaseLLM) -> dict:
    blocks = []
    for i, c in enumerate(claims, 1):
        reps = "\n".join(f"  - {r['label']}: {r['stance']} (conf {r['confidence']:.2f}) — {r['summary']}"
                         for r in c["agents"])
        blocks.append(f"CLAIM_ID: {i}\nCLAIM: {c['claim']}\nREPORTS:\n{reps}")
    try:
        return await llm.json_call("judge", JUDGE_PROMPT.format(blocks="\n\n".join(blocks)), JUDGE_SYSTEM)
    except Exception as e:
        return {"verdicts": [], "overall": f"Orchestrator failed ({e}); verdicts computed from agent votes."}


async def check_document(doc: Document, llm: BaseLLM, search, max_claims: int = 5) -> dict:
    t0 = time.time()
    claims = await extract_claims(doc, llm, max_claims)
    if not claims:
        return {"url": doc.url, "title": doc.title, "kind": doc.kind, "via": doc.via,
                "claims": [], "overall": "No checkable factual claims found.", "seconds": round(time.time() - t0, 1)}

    # Fan out: every claim x every agent type, all in parallel (rate limits handled by semaphores).
    tasks = [asyncio.gather(*(run_agent(k, c, llm, search) for k in AGENTS)) for c in claims]
    for c, reports in zip(claims, await asyncio.gather(*tasks)):
        c["agents"] = list(reports)

    j = await judge(claims, llm)
    by_id = {v.get("id"): v for v in j.get("verdicts", []) if isinstance(v, dict)}
    for i, c in enumerate(claims, 1):
        v = by_id.get(i)
        if v and v.get("verdict") in ("TRUE", "FALSE", "UNVERIFIABLE"):
            try:
                conf = max(0, min(100, int(v.get("confidence", 50))))
            except (TypeError, ValueError):
                conf = 50
            c.update(verdict=v["verdict"], confidence=conf, reasoning=v.get("reasoning", ""))
        else:
            c.update(**_fallback_verdict(c["agents"]), reasoning="Computed from agent votes.")
    return {"url": doc.url, "title": doc.title, "kind": doc.kind, "via": doc.via,
            "claims": claims, "overall": j.get("overall", ""), "seconds": round(time.time() - t0, 1)}

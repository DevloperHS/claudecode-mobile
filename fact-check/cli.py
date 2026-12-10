"""Usage: python cli.py <url> [--json]"""
import asyncio
import json
import sys

from app.config import load_settings
from app.ingest import ingest
from app.llm import make_llm
from app.pipeline import check_document
from app.search import ExaSearch, MockSearch

ICON = {"TRUE": "✅", "FALSE": "❌", "UNVERIFIABLE": "❔"}


async def main(url: str, as_json: bool):
    s = load_settings()
    llm = make_llm(s)
    search = MockSearch() if s.provider == "mock" else ExaSearch(s.exa_key, s.exa_results)
    doc = await ingest(url, llm, search)
    res = await check_document(doc, llm, search, s.max_claims)
    if as_json:
        print(json.dumps(res, indent=2))
        return
    print(f"{res['title']}  [{res['kind']} via {res['via']}, {res['seconds']}s]\n{res['overall']}\n")
    for c in res["claims"]:
        print(f"{ICON[c['verdict']]} {c['verdict']} ({c['confidence']}%)  {c['claim']}")
        print(f"   {c['reasoning']}")
        for a in c["agents"]:
            print(f"   · {a['label']}: {a['stance']} ({a['confidence']:.2f})")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    asyncio.run(main(sys.argv[1], "--json" in sys.argv))

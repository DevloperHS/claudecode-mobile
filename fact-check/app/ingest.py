"""Turn a link into plain text.

Routes (all free):
- YouTube  -> youtube-transcript-api; fallback: Gemini reads the YouTube URL directly
- Audio file (.mp3/.wav/.m4a/.ogg/.flac/.webm) -> Gemini transcription (<=20 MB)
- Anything else (articles, blogs, social) -> trafilatura; fallback: Exa /contents
"""
from __future__ import annotations

import asyncio
import re
from dataclasses import dataclass
from urllib.parse import parse_qs, urlparse

import httpx
import trafilatura

from .llm import BaseLLM

AUDIO_EXT = {".mp3": "audio/mp3", ".wav": "audio/wav", ".m4a": "audio/aac", ".aac": "audio/aac",
             ".ogg": "audio/ogg", ".flac": "audio/flac", ".webm": "audio/webm"}
MAX_AUDIO = 20 * 1024 * 1024
MAX_TEXT = 20_000
UA = "Mozilla/5.0 (compatible; ClaimChecker/0.1)"


class IngestError(RuntimeError):
    pass


@dataclass
class Document:
    url: str
    kind: str  # article | youtube | audio | social
    title: str
    text: str
    via: str


def youtube_id(url: str) -> str | None:
    u = urlparse(url)
    host = (u.hostname or "").lower().removeprefix("www.").removeprefix("m.")
    if host == "youtu.be":
        return u.path.strip("/").split("/")[0] or None
    if host in ("youtube.com", "music.youtube.com"):
        if u.path == "/watch":
            return (parse_qs(u.query).get("v") or [None])[0]
        m = re.match(r"^/(shorts|embed|live)/([\w-]{6,})", u.path)
        if m:
            return m.group(2)
    return None


def audio_mime(url: str) -> str | None:
    path = urlparse(url).path.lower()
    for ext, mime in AUDIO_EXT.items():
        if path.endswith(ext):
            return mime
    return None


def _yt_transcript(vid: str) -> str:
    from youtube_transcript_api import YouTubeTranscriptApi
    t = YouTubeTranscriptApi().fetch(vid, languages=["en", "en-US", "en-GB", "hi"])
    return " ".join(s.text for s in t.snippets)


async def fetch_html(url: str) -> str:
    async with httpx.AsyncClient(timeout=30, follow_redirects=True, headers={"User-Agent": UA}) as c:
        r = await c.get(url)
        r.raise_for_status()
        return r.text


async def ingest(url: str, llm: BaseLLM, search=None) -> Document:
    if not re.match(r"^https?://", url):
        raise IngestError("Give a full http(s) link.")

    vid = youtube_id(url)
    if vid:
        try:
            text = await asyncio.to_thread(_yt_transcript, vid)
            return Document(url, "youtube", f"YouTube {vid}", text[:MAX_TEXT], "youtube-transcript-api")
        except Exception as e:  # blocked IPs, no captions, etc.
            try:
                text = await llm.transcribe_youtube(f"https://www.youtube.com/watch?v={vid}")
                return Document(url, "youtube", f"YouTube {vid}", text[:MAX_TEXT], "gemini-video")
            except Exception as e2:
                raise IngestError(f"No transcript for this video ({type(e).__name__}); fallback failed: {e2}")

    mime = audio_mime(url)
    if mime:
        async with httpx.AsyncClient(timeout=120, follow_redirects=True, headers={"User-Agent": UA}) as c:
            r = await c.get(url)
            r.raise_for_status()
            if len(r.content) > MAX_AUDIO:
                raise IngestError("Audio file is over 20 MB.")
        text = await llm.transcribe_audio(r.content, mime)
        return Document(url, "audio", url.rsplit("/", 1)[-1], text[:MAX_TEXT], "gemini-audio")

    host = (urlparse(url).hostname or "").lower()
    social = any(h in host for h in ("x.com", "twitter.com", "threads.net", "linkedin.com",
                                      "reddit.com", "instagram.com", "facebook.com"))
    text, title = "", ""
    try:
        html = await fetch_html(url)
        text = trafilatura.extract(html, include_comments=False, include_tables=False) or ""
        meta = trafilatura.extract_metadata(html)
        title = (meta.title if meta and meta.title else "") or ""
    except Exception:
        pass
    via = "trafilatura"
    if len(text) < 200 and search is not None:
        alt = await search.contents(url)
        if len(alt) > len(text):
            text, via = alt, "exa-contents"
    if len(text.strip()) < 40:
        raise IngestError("Couldn't pull readable text from that link.")
    return Document(url, "social" if social else "article", title or url, text[:MAX_TEXT], via)

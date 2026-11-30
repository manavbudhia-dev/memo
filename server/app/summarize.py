"""Transcript -> structured meeting notes using an LLM (optional)."""
import json
import logging
import re

import httpx

from . import ai_settings

log = logging.getLogger("summarize")

PROMPT = """You are a meeting-notes assistant. Read the transcript below (it may be in
English, Hindi or Hinglish) and write notes in {lang}.

Return ONLY valid JSON with exactly these keys:
{{
  "title": "short title, max 8 words",
  "summary": "3-5 sentence overview",
  "key_points": ["..."],
  "decisions": ["..."],
  "action_items": [{{"task": "...", "owner": "who, or empty", "due": "when, as said, or empty",
                    "due_date": "YYYY-MM-DD if you can work it out from the meeting date, else empty"}}],
  "numbers": ["important amounts, dates, quantities mentioned"],
  "tags": ["1 to 3 short topic tags, one or two words each, e.g. Client, Budget, Planning"]
}}
Use empty lists when something is not mentioned. Do not invent facts.
The meeting took place on {meeting_date}.

TRANSCRIPT:
{transcript}
"""


def _extract_json(text: str) -> dict:
    m = re.search(r"\{.*\}", text, re.S)
    if not m:
        raise ValueError("model did not return JSON")
    return json.loads(m.group(0))


def _anthropic(ai: dict, messages: list[dict], system: str, max_tokens: int) -> str:
    base = (ai.get("base_url") or "https://api.anthropic.com").rstrip("/")
    body = {"model": ai["model"], "max_tokens": max_tokens, "messages": messages}
    if system:
        body["system"] = system
    r = httpx.post(
        base + "/v1/messages",
        headers={"x-api-key": ai.get("api_key", ""), "anthropic-version": "2023-06-01",
                 "content-type": "application/json"},
        json=body,
        timeout=120,
    )
    _raise(r)
    return "".join(b.get("text", "") for b in r.json()["content"])


def _openai(ai: dict, messages: list[dict], system: str, max_tokens: int) -> str:
    msgs = ([{"role": "system", "content": system}] if system else []) + messages
    headers = {"Authorization": f"Bearer {ai['api_key']}"} if ai.get("api_key") else {}
    r = httpx.post(
        (ai.get("base_url") or "").rstrip("/") + "/chat/completions",
        headers=headers,
        json={"model": ai["model"], "temperature": 0.2, "max_tokens": max_tokens, "messages": msgs},
        timeout=300,
    )
    _raise(r)
    return r.json()["choices"][0]["message"]["content"]


def _raise(r: httpx.Response) -> None:
    if r.is_success:
        return
    try:
        detail = r.json().get("error", {})
        detail = detail.get("message") if isinstance(detail, dict) else detail
    except Exception:  # noqa: BLE001
        detail = r.text[:300]
    raise RuntimeError(f"AI provider returned {r.status_code}: {detail}")


def chat(messages: list[dict], system: str = "", max_tokens: int = 1500) -> str:
    """messages: [{"role": "user"|"assistant", "content": str}, ...]"""
    ai = ai_settings.current()
    if ai["provider"] == "none" or not ai.get("model"):
        raise ValueError("AI is off. Set provider, base URL, model and key in the dashboard (AI Settings).")
    fn = _anthropic if ai["provider"] == "anthropic" else _openai
    return fn(ai, messages, system, max_tokens)


def _llm(prompt: str) -> str:
    return chat([{"role": "user", "content": prompt}])


def enabled() -> bool:
    ai = ai_settings.current()
    return ai["provider"] != "none" and bool(ai.get("model"))


def summarize(transcript: str, meeting_date: str = "") -> dict | None:
    if not enabled() or not transcript.strip():
        return None
    # keep prompts small: ~30k words is plenty for a long meeting
    prompt = PROMPT.format(lang=ai_settings.current().get("summary_language") or "English", transcript=transcript[:180_000],
                           meeting_date=meeting_date or "unknown")
    return _extract_json(_llm(prompt))


ASK_SYSTEM = """You are the user's personal meeting assistant. Answer using ONLY the meeting
notes below. Mention the meeting number like (#12) for facts you use. If the notes do not
contain the answer, say so plainly. Reply in the same language the user writes in
(English, Hindi or Hinglish). Keep it short.

Today is {today}.

MEETINGS (newest first):
{context}
"""


def _context(meetings: list[dict]) -> str:
    parts = []
    for m in meetings:
        s = m.get("summary") or {}
        parts.append(f"--- Meeting #{m['id']} ({m['created_at'][:10]}) {s.get('title', '')}\n"
                     f"Summary: {s.get('summary', '')}\nTranscript: {m['transcript']}")
    return "\n\n".join(parts) or "(no meetings yet)"


def ask(question: str, meetings: list[dict], today: str, history: list[dict] | None = None) -> str:
    """history: earlier turns of this chat, oldest first, without the new question."""
    msgs = [m for m in (history or []) if m.get("role") in ("user", "assistant") and m.get("content")]
    msgs = msgs[-12:] + [{"role": "user", "content": question}]
    while msgs and msgs[0]["role"] != "user":       # providers want the first turn to be the user's
        msgs.pop(0)
    system = ASK_SYSTEM.format(today=today, context=_context(meetings))
    return chat(msgs, system=system).strip()

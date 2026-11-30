"""AI provider settings, edited from the dashboard and synced to the phone.

Stored in SQLite so you can change model / key without editing .env or restarting.
Values from .env are used until you save something in the dashboard.
Every save bumps `version`; clients send it back as an ETag to skip unchanged data.
"""
from datetime import datetime, timezone

from . import config, db

KEY = "ai"
PROVIDERS = ("none", "openai", "anthropic")


def _from_env() -> dict:
    p = config.SUMMARY_PROVIDER if config.SUMMARY_PROVIDER in PROVIDERS else "none"
    if p == "anthropic":
        return {"provider": p, "base_url": "https://api.anthropic.com",
                "model": config.ANTHROPIC_MODEL, "api_key": config.ANTHROPIC_API_KEY}
    return {"provider": p, "base_url": config.OPENAI_BASE_URL,
            "model": config.OPENAI_MODEL, "api_key": config.OPENAI_API_KEY}


def current() -> dict:
    """Full settings including the API key. Server-side use only."""
    s = db.get_setting(KEY)
    if not s:
        s = {**_from_env(), "summary_language": config.SUMMARY_LANGUAGE, "version": 0, "updated_at": None}
    return s


def public(s: dict | None = None) -> dict:
    """What the dashboard and phone see: the key is never sent back, only a hint."""
    s = s or current()
    k = s.get("api_key") or ""
    return {
        "provider": s["provider"],
        "base_url": s.get("base_url") or "",
        "model": s.get("model") or "",
        "summary_language": s.get("summary_language") or "English",
        "has_key": bool(k),
        "key_hint": f"…{k[-4:]}" if len(k) >= 8 else ("set" if k else ""),
        "ready": s["provider"] != "none" and bool(s.get("model")),
        "version": s.get("version", 0),
        "updated_at": s.get("updated_at"),
    }


def update(changes: dict) -> dict:
    s = dict(current())
    if changes.get("provider") is not None:
        if changes["provider"] not in PROVIDERS:
            raise ValueError(f"provider must be one of {', '.join(PROVIDERS)}")
        s["provider"] = changes["provider"]
    for f in ("base_url", "model", "summary_language"):
        if changes.get(f) is not None:
            s[f] = str(changes[f]).strip()
    if s.get("base_url"):
        s["base_url"] = s["base_url"].rstrip("/")
        if not s["base_url"].startswith(("http://", "https://")):
            raise ValueError("base URL must start with http:// or https://")
    # api_key: None = keep the saved key, "" = remove it, anything else = replace it
    if changes.get("api_key") is not None:
        s["api_key"] = str(changes["api_key"]).strip()
    s["version"] = int(s.get("version", 0)) + 1
    s["updated_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    db.set_setting(KEY, s)
    return s


def etag(s: dict | None = None) -> str:
    return f'"ai-{(s or current()).get("version", 0)}"'

"""Who may sign in. Two sources, merged:
- ALLOWED_EMAILS / ADMIN_EMAILS in .env (the owner; can't be removed from the dashboard)
- the Team list, edited by admins on the dashboard (stored in SQLite)
"""
import re
from datetime import datetime, timezone

from . import config, db

KEY = "team"
ROLES = ("member", "admin")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _list() -> list[dict]:
    return db.get_setting(KEY, []) or []


def _env_admins() -> set[str]:
    return config.ADMIN_EMAILS or config.ALLOWED_EMAILS


def allowed(email: str) -> bool:
    email = (email or "").lower()
    return email in config.ALLOWED_EMAILS or email in _env_admins() or any(m["email"] == email for m in _list())


def is_admin(email: str) -> bool:
    email = (email or "").lower()
    return email in _env_admins() or any(m["email"] == email and m["role"] == "admin" for m in _list())


def members() -> list[dict]:
    seen, out = set(), []
    logins = db.last_logins()
    for e in sorted(config.ALLOWED_EMAILS | _env_admins()):
        seen.add(e)
        out.append({"email": e, "role": "admin" if e in _env_admins() else "member", "source": "env",
                    "last_login": logins.get(e)})
    for m in _list():
        if m["email"] in seen:
            continue
        out.append({**m, "source": "team", "last_login": logins.get(m["email"])})
    return out


def add(email: str, role: str, by: str) -> dict:
    email = email.strip().lower()
    if not EMAIL_RE.match(email):
        raise ValueError("That doesn't look like an email address.")
    if role not in ROLES:
        raise ValueError("Role must be member or admin.")
    items = [m for m in _list() if m["email"] != email]
    item = {"email": email, "role": role, "added_by": by,
            "added_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    if len(items) >= 500:
        raise ValueError("Team is full (500 people).")
    db.set_setting(KEY, items + [item])
    return item


def remove(email: str) -> bool:
    email = email.strip().lower()
    items = _list()
    keep = [m for m in items if m["email"] != email]
    db.set_setting(KEY, keep)
    return len(keep) != len(items)

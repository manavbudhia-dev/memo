"""Tiny SQLite store for meetings."""
import json
import sqlite3
import threading
from datetime import datetime, timezone

from . import config

_lock = threading.Lock()


def _conn() -> sqlite3.Connection:
    c = sqlite3.connect(config.DB_PATH, check_same_thread=False)
    c.row_factory = sqlite3.Row
    return c


def init() -> None:
    with _lock, _conn() as c:
        c.execute(
            """CREATE TABLE IF NOT EXISTS meetings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                source TEXT NOT NULL,
                audio_path TEXT NOT NULL,
                status TEXT NOT NULL,          -- queued | transcribing | summarizing | done | error
                duration_sec REAL,
                language TEXT,
                transcript TEXT,
                summary_json TEXT,
                error TEXT,
                notify_chat_id TEXT
            )"""
        )
        c.execute(
            """CREATE TABLE IF NOT EXISTS tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                meeting_id INTEGER NOT NULL,
                task TEXT NOT NULL,
                owner TEXT,
                due TEXT,                      -- as said in the meeting, e.g. "Wednesday"
                due_date TEXT,                 -- YYYY-MM-DD if the AI could work it out
                done INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            )"""
        )
        # columns added after v0.2 (safe to run on an existing database)
        have = {r[1] for r in c.execute("PRAGMA table_info(meetings)")}
        for col in ("owner", "workspace", "custom_title"):
            if col not in have:
                c.execute(f"ALTER TABLE meetings ADD COLUMN {col} TEXT")
        c.execute("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
        c.execute(
            """CREATE TABLE IF NOT EXISTS users (
                email TEXT PRIMARY KEY,
                name TEXT,
                picture TEXT,
                last_login TEXT
            )"""
        )


def get_setting(key: str, default=None):
    with _conn() as c:
        r = c.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
    return json.loads(r["value"]) if r else default


def set_setting(key: str, value) -> None:
    with _lock, _conn() as c:
        c.execute("INSERT INTO settings (key, value) VALUES (?, ?) "
                  "ON CONFLICT(key) DO UPDATE SET value = excluded.value", (key, json.dumps(value)))


def last_logins() -> dict:
    with _conn() as c:
        return {r["email"]: r["last_login"] for r in c.execute("SELECT email, last_login FROM users")}


def touch_user(email: str, name: str, picture: str) -> None:
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    with _lock, _conn() as c:
        c.execute("INSERT INTO users (email, name, picture, last_login) VALUES (?,?,?,?) "
                  "ON CONFLICT(email) DO UPDATE SET name = excluded.name, picture = excluded.picture, "
                  "last_login = excluded.last_login", (email, name, picture, now))


def add(source: str, audio_path: str, notify_chat_id: str | None, owner: str | None = None,
        workspace: str | None = None, title: str | None = None, transcript: str | None = None,
        created_at: str | None = None) -> int:
    now = created_at or datetime.now(timezone.utc).isoformat(timespec="seconds")
    with _lock, _conn() as c:
        cur = c.execute(
            "INSERT INTO meetings (created_at, source, audio_path, status, notify_chat_id, owner, workspace, "
            "custom_title, transcript) VALUES (?,?,?,?,?,?,?,?,?)",
            (now, source, audio_path, "queued", notify_chat_id, owner, workspace or None, title or None, transcript),
        )
        return int(cur.lastrowid)


def delete(mid: int) -> dict | None:
    m = get(mid)
    if not m:
        return None
    with _lock, _conn() as c:
        c.execute("DELETE FROM tasks WHERE meeting_id = ?", (mid,))
        c.execute("DELETE FROM meetings WHERE id = ?", (mid,))
    return m


def update(mid: int, **fields) -> None:
    if "summary" in fields:
        fields["summary_json"] = json.dumps(fields.pop("summary"), ensure_ascii=False)
    cols = ", ".join(f"{k} = ?" for k in fields)
    with _lock, _conn() as c:
        c.execute(f"UPDATE meetings SET {cols} WHERE id = ?", (*fields.values(), mid))


def _row(r: sqlite3.Row | None) -> dict | None:
    if r is None:
        return None
    d = dict(r)
    d["summary"] = json.loads(d.pop("summary_json") or "null")
    d["title"] = d.get("custom_title") or (d["summary"] or {}).get("title")
    d["tags"] = (d["summary"] or {}).get("tags") or []
    d["has_audio"] = bool(d.get("audio_path"))
    return d


def get(mid: int) -> dict | None:
    with _conn() as c:
        return _row(c.execute("SELECT * FROM meetings WHERE id = ?", (mid,)).fetchone())


def latest(limit: int = 20, q: str = "", workspace: str = "", owner: str = "", others_of: str = "") -> list[dict]:
    """owner = only this person's meetings; others_of = only meetings NOT owned by this person."""
    sql = ("SELECT id, created_at, source, status, duration_sec, summary_json, owner, workspace, custom_title, "
           "audio_path FROM meetings")
    where, args = [], []
    if q.strip():
        like = "%" + q.strip().replace("\\", "").replace("%", "").replace("_", "") + "%"
        where.append("(transcript LIKE ? OR summary_json LIKE ? OR custom_title LIKE ?)")
        args += [like, like, like]
    if workspace:
        where.append("workspace = ?")
        args.append(workspace)
    if owner:
        where.append("owner = ?")
        args.append(owner)
    if others_of:
        where.append("COALESCE(owner, '') != ?")
        args.append(others_of)
    if where:
        sql += " WHERE " + " AND ".join(where)
    with _conn() as c:
        rows = c.execute(sql + " ORDER BY id DESC LIMIT ?", (*args, limit)).fetchall()
    out = []
    for r in rows:
        s = json.loads(r["summary_json"] or "null") or {}
        out.append({"id": r["id"], "created_at": r["created_at"], "source": r["source"], "status": r["status"],
                    "duration_sec": r["duration_sec"], "title": r["custom_title"] or s.get("title"),
                    "tags": (s.get("tags") or [])[:3], "owner": r["owner"], "workspace": r["workspace"],
                    "has_audio": bool(r["audio_path"])})
    return out


def patch(mid: int, **fields) -> bool:
    allowed = {k: v for k, v in fields.items() if k in ("custom_title", "workspace")}
    if not allowed:
        return bool(get(mid))
    cols = ", ".join(f"{k} = ?" for k in allowed)
    with _lock, _conn() as c:
        return c.execute(f"UPDATE meetings SET {cols} WHERE id = ?", (*allowed.values(), mid)).rowcount > 0


def stats(since_iso: str) -> dict:
    """Numbers for the home page, for meetings created since `since_iso`."""
    with _conn() as c:
        rows = c.execute("SELECT duration_sec, summary_json FROM meetings WHERE created_at >= ?", (since_iso,)).fetchall()
        open_tasks = c.execute("SELECT COUNT(*) FROM tasks WHERE done = 0").fetchone()[0]
        today = datetime.now(timezone.utc).date().isoformat()
        overdue = c.execute("SELECT COUNT(*) FROM tasks WHERE done = 0 AND due_date != '' AND due_date < ?",
                            (today,)).fetchone()[0]
        upcoming = [dict(r) for r in c.execute(
            "SELECT t.*, COALESCE(m.custom_title, json_extract(m.summary_json, '$.title')) AS meeting_title "
            "FROM tasks t LEFT JOIN meetings m ON m.id = t.meeting_id "
            "WHERE t.done = 0 AND t.due_date != '' AND t.due_date >= ? ORDER BY t.due_date LIMIT 3", (today,))]
    actions = decisions = 0
    seconds = 0.0
    for r in rows:
        s = json.loads(r["summary_json"] or "null") or {}
        actions += len(s.get("action_items") or [])
        decisions += len(s.get("decisions") or [])
        seconds += r["duration_sec"] or 0
    return {"meetings": len(rows), "recorded_sec": round(seconds), "action_items": actions, "decisions": decisions,
            "open_tasks": open_tasks, "overdue_tasks": overdue, "upcoming": upcoming}


def pending_ids() -> list[int]:
    with _conn() as c:
        rows = c.execute(
            "SELECT id FROM meetings WHERE status NOT IN ('done', 'error') ORDER BY id"
        ).fetchall()
    return [r["id"] for r in rows]


def add_tasks(meeting_id: int, items: list[dict]) -> None:
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    with _lock, _conn() as c:
        c.execute("DELETE FROM tasks WHERE meeting_id = ?", (meeting_id,))
        for a in items or []:
            task = (a.get("task") or "").strip()
            if task:
                c.execute(
                    "INSERT INTO tasks (meeting_id, task, owner, due, due_date, created_at) VALUES (?,?,?,?,?,?)",
                    (meeting_id, task, a.get("owner") or "", a.get("due") or "", a.get("due_date") or "", now),
                )


def list_tasks(done: int | None = None) -> list[dict]:
    q, args = "SELECT * FROM tasks", ()
    if done is not None:
        q, args = q + " WHERE done = ?", (done,)
    with _conn() as c:
        return [dict(r) for r in c.execute(q + " ORDER BY done, COALESCE(NULLIF(due_date,''),'9999'), id DESC", args)]


def set_task_done(tid: int, done: bool) -> bool:
    with _lock, _conn() as c:
        return c.execute("UPDATE tasks SET done = ? WHERE id = ?", (1 if done else 0, tid)).rowcount > 0


def context_for_ask(limit_chars: int = 60_000, meeting_id: int | None = None) -> list[dict]:
    """Most recent finished meetings, newest first, until the character budget is used."""
    out, used = [], 0
    sql, args = "SELECT id, created_at, transcript, summary_json FROM meetings WHERE status = 'done'", ()
    if meeting_id:
        sql, args = sql + " AND id = ?", (meeting_id,)
    with _conn() as c:
        for r in c.execute(sql + " ORDER BY id DESC LIMIT 200", args):
            text = r["transcript"] or ""
            if used + len(text) > limit_chars:
                text = text[: max(0, limit_chars - used)]
            out.append({"id": r["id"], "created_at": r["created_at"],
                        "summary": json.loads(r["summary_json"] or "null"), "transcript": text})
            used += len(text)
            if used >= limit_chars:
                break
    return out

"""Connector for Claude and ChatGPT (Model Context Protocol, streamable HTTP).

Add PUBLIC_URL/mcp/<MCP_TOKEN> as a custom connector in Claude or as a developer-mode
app in ChatGPT, with "No authentication". The long random token in the URL is the
password, so keep the URL private. Set MCP_TOKEN empty to turn this off.

`search` and `fetch` follow the shape ChatGPT expects for connectors; the other tools
are for day-to-day questions ("what's pending this week?").
"""
import json

from mcp.server.mcpserver import MCPServer
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import ToolAnnotations

from . import config, db

READ = ToolAnnotations(readOnlyHint=True, openWorldHint=False)

mcp = MCPServer(
    name="Memo meeting notes",
    instructions=(
        "Personal meeting notes recorded by the user's pendant. Each meeting has a transcript, "
        "an AI summary (title, key points, decisions, action items, numbers) and tasks. Use "
        "`search` to find meetings, `fetch` to read one in full, `list_tasks` for to-dos. "
        "Cite meetings as #id."
    ),
)


def _url(mid: int) -> str:
    return f"{config.PUBLIC_URL}/#/meeting/{mid}"


def _title(m: dict) -> str:
    return (m.get("summary") or {}).get("title") or m.get("title") or f"Meeting #{m['id']}"


def _as_text(m: dict) -> str:
    s = m.get("summary") or {}
    out = [f"# {_title(m)} (#{m['id']})", f"Date: {m['created_at']}",
           f"Length: {round((m.get('duration_sec') or 0) / 60, 1)} min, language: {m.get('language') or '?'}", ""]
    if s:
        out += ["## Summary", s.get("summary", ""), ""]
        for head, key in (("Key points", "key_points"), ("Decisions", "decisions"), ("Numbers", "numbers")):
            if s.get(key):
                out += [f"## {head}"] + [f"- {x}" for x in s[key]] + [""]
        if s.get("action_items"):
            out += ["## Action items"]
            for a in s["action_items"]:
                extra = ", ".join(x for x in (a.get("owner"), a.get("due_date") or a.get("due")) if x)
                out.append(f"- {a.get('task', '')}" + (f" ({extra})" if extra else ""))
            out.append("")
    out += ["## Transcript", m.get("transcript") or "(no transcript yet, status: " + m.get("status", "?") + ")"]
    return "\n".join(out)


@mcp.tool(annotations=READ)
def search(query: str) -> dict:
    """Search meeting transcripts and summaries by keyword. Returns matching meetings,
    newest first. Use an empty query to get the most recent meetings."""
    rows = db.latest(20, query)
    return {"results": [{"id": str(r["id"]), "title": f"{r['title'] or 'Meeting #' + str(r['id'])} "
                         f"({r['created_at'][:10]})", "url": _url(r["id"])} for r in rows]}


@mcp.tool(annotations=READ)
def fetch(id: str) -> dict:  # noqa: A002 - name required by ChatGPT
    """Get one meeting in full: summary, action items and the whole transcript."""
    try:
        m = db.get(int(str(id).lstrip("#")))
    except ValueError:
        m = None
    if not m:
        raise ValueError(f"meeting {id} not found")
    return {"id": str(m["id"]), "title": _title(m), "text": _as_text(m), "url": _url(m["id"]),
            "metadata": {"created_at": m["created_at"], "status": m["status"], "language": m.get("language")}}


@mcp.tool(annotations=READ)
def list_recent_meetings(limit: int = 10) -> str:
    """List the latest meetings with date, length and title."""
    rows = db.latest(max(1, min(limit, 50)))
    if not rows:
        return "No meetings yet."
    return "\n".join(f"#{r['id']}  {r['created_at'][:16].replace('T', ' ')}  "
                     f"{round((r['duration_sec'] or 0) / 60)} min  {r['title'] or '(untitled)'}  [{r['status']}]"
                     for r in rows)


@mcp.tool(annotations=READ)
def list_tasks(status: str = "open") -> str:
    """List action items from meetings. status: "open", "done" or "all"."""
    done = {"open": 0, "done": 1}.get(status)
    tasks = db.list_tasks(done)
    if not tasks:
        return "No tasks."
    return json.dumps([{"id": t["id"], "task": t["task"], "owner": t["owner"], "due": t["due_date"] or t["due"],
                        "done": bool(t["done"]), "meeting": f"#{t['meeting_id']}"} for t in tasks],
                      ensure_ascii=False, indent=1)


@mcp.tool(annotations=ToolAnnotations(readOnlyHint=False, destructiveHint=False, idempotentHint=True,
                                      openWorldHint=False))
def mark_task_done(task_id: int, done: bool = True) -> str:
    """Tick off (or reopen) a task by its id from list_tasks."""
    if not db.set_task_done(task_id, done):
        raise ValueError(f"task {task_id} not found")
    return f"Task {task_id} marked {'done' if done else 'open'}."


def build_app():
    """ASGI app that serves MCP at /mcp. main.py routes /mcp/<token> to it."""
    host = config.PUBLIC_URL.split("://", 1)[-1]
    security = TransportSecuritySettings(
        enable_dns_rebinding_protection=True,
        allowed_hosts=[host, "localhost:*", "127.0.0.1:*", "testserver"],
        allowed_origins=[config.PUBLIC_URL, "https://claude.ai", "https://chatgpt.com",
                         "http://localhost:*", "http://127.0.0.1:*"],
    )
    return mcp.streamable_http_app(streamable_http_path="/mcp", stateless_http=True,
                                   json_response=True, transport_security=security)

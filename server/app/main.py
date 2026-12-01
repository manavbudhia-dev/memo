"""HTTP API + web dashboard + Claude/ChatGPT connector.

Who can call what:
- Phone app: Google sign-in -> Bearer session token
- Dashboard (memo.zealcoder.in): Google sign-in -> cookie
- Scripts / old setups: X-API-Key header
- Claude / ChatGPT: /mcp/<MCP_TOKEN>
"""
import contextlib
import logging
import os
import secrets
import time
from datetime import date

from fastapi import Depends, FastAPI, File, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from . import ai_settings, auth, config, db, telegram, worker

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
log = logging.getLogger("main")

ALLOWED_EXT = {".omi", ".wav", ".mp3", ".m4a", ".ogg", ".oga", ".opus", ".webm", ".mp4", ".aac", ".flac", ".amr"}
STATIC = os.path.join(os.path.dirname(__file__), "static")

_mcp_app = None
if config.MCP_TOKEN:
    from . import mcp_server

    _mcp_app = mcp_server.build_app()


@contextlib.asynccontextmanager
async def lifespan(_app: FastAPI):
    os.makedirs(config.AUDIO_DIR, exist_ok=True)
    db.init()
    worker.start()
    telegram.start()
    for name, val in (("API_KEY", config.API_KEY), ("GOOGLE_CLIENT_ID", config.GOOGLE_CLIENT_ID),
                      ("SESSION_SECRET", config.SESSION_SECRET), ("ALLOWED_EMAILS", config.ALLOWED_EMAILS)):
        if not val:
            log.warning("%s is empty - see .env.example", name)
    if _mcp_app is not None:
        from .mcp_server import mcp

        async with mcp.session_manager.run():
            log.info("Claude/ChatGPT connector is on at %s/mcp/<MCP_TOKEN>", config.PUBLIC_URL)
            yield
    else:
        yield


api = FastAPI(title="Memo Notes Server", version="0.3", lifespan=lifespan)
User = Depends(auth.current_user)


# ---------------------------------------------------------------- basics
@api.get("/health")
def health() -> dict:
    return {"ok": True, "version": "0.3"}


@api.get("/")
def dashboard() -> FileResponse:
    return FileResponse(os.path.join(STATIC, "index.html"), headers={"Cache-Control": "no-cache"})


@api.get("/privacy")
def privacy() -> FileResponse:
    return FileResponse(os.path.join(STATIC, "privacy.html"))


# ---------------------------------------------------------------- login
@api.get("/auth/config")
def auth_config() -> dict:
    """Public: lets the dashboard and the app pick up the Google client ID without a rebuild."""
    return {"google_client_id": config.GOOGLE_CLIENT_ID}


class GoogleIn(BaseModel):
    id_token: str


@api.post("/auth/google")
def auth_google(body: GoogleIn, request: Request, response: Response) -> dict:
    user = auth.check_allowed(auth.verify_google_token(body.id_token))
    db.touch_user(user["email"], user["name"], user["picture"])
    token = auth.issue(user)
    user["is_admin"] = auth.is_admin(user["email"])
    response.set_cookie(auth.COOKIE, token, max_age=config.SESSION_DAYS * 86400, httponly=True,
                        secure=config.PUBLIC_URL.startswith("https://"), samesite="lax", path="/")
    log.info("login: %s", user["email"])
    return {"token": token, "user": user, "expires_in_days": config.SESSION_DAYS}


@api.post("/auth/logout")
def auth_logout(response: Response) -> dict:
    response.delete_cookie(auth.COOKIE, path="/")
    return {"ok": True}


@api.get("/auth/me")
def auth_me(user: dict = User) -> dict:
    return user


# ---------------------------------------------------------------- meetings
@api.post("/upload")
async def upload(file: UploadFile = File(...), source: str = "api", workspace: str = "", title: str = "",
                 recorded_at: int = 0, user: dict = User) -> dict:
    """recorded_at: unix time the recording started (pendant / phone), so meetings sort by when they happened."""
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in ALLOWED_EXT:
        raise HTTPException(400, f"unsupported file type {ext or '(none)'}")
    safe = "".join(c for c in os.path.basename(file.filename) if c.isalnum() or c in "._-")
    dest = os.path.join(config.AUDIO_DIR, f"{int(time.time())}_{secrets.token_hex(3)}_{safe}")
    size, limit = 0, config.MAX_UPLOAD_MB * 1024 * 1024
    with open(dest, "wb") as out:
        while chunk := await file.read(1024 * 1024):
            size += len(chunk)
            if size > limit:
                out.close()
                os.remove(dest)
                raise HTTPException(413, f"file larger than {config.MAX_UPLOAD_MB} MB")
            out.write(chunk)
    created = None
    if 1_500_000_000 < recorded_at < time.time() + 86400:
        from datetime import datetime, timezone

        created = datetime.fromtimestamp(recorded_at, timezone.utc).isoformat(timespec="seconds")
    mid = db.add(source[:20], dest, None, owner=_owner(user), workspace=workspace[:40], title=title[:120], created_at=created)
    worker.enqueue(mid)
    return {"id": mid, "status": "queued"}


def _owner(user: dict) -> str | None:
    return None if user.get("via") == "api_key" else user["email"]


class NoteIn(BaseModel):
    title: str = Field(default="", max_length=120)
    text: str = Field(min_length=1, max_length=200_000)
    workspace: str = Field(default="", max_length=40)


@api.post("/notes")
def add_note(body: NoteIn, user: dict = User) -> dict:
    """A typed note goes through the same AI notes / tasks pipeline as a recording."""
    mid = db.add("note", "", None, owner=_owner(user), workspace=body.workspace, title=body.title.strip(),
                 transcript=body.text.strip())
    worker.enqueue(mid)
    return {"id": mid, "status": "queued"}


@api.get("/meetings")
def meetings(limit: int = 20, q: str = "", workspace: str = "", scope: str = "all", user: dict = User) -> list[dict]:
    """scope: all | mine | shared (shared = recorded by someone else)."""
    me = user["email"]
    return db.latest(max(1, min(limit, 200)), q[:100], workspace[:40],
                     owner=me if scope == "mine" else "", others_of=me if scope == "shared" else "")


def _public(m: dict) -> dict:
    m.pop("notify_chat_id", None)
    m.pop("audio_path", None)
    return m


@api.get("/meetings/{mid}")
def meeting(mid: int, user: dict = User) -> dict:
    m = db.get(mid)
    if not m:
        raise HTTPException(404, "not found")
    return _public(m)


class MeetingPatch(BaseModel):
    title: str | None = Field(default=None, max_length=120)
    workspace: str | None = Field(default=None, max_length=40)


@api.patch("/meetings/{mid}")
def patch_meeting(mid: int, body: MeetingPatch, user: dict = User) -> dict:
    fields = {}
    if body.title is not None:
        fields["custom_title"] = body.title.strip() or None
    if body.workspace is not None:
        fields["workspace"] = body.workspace or None
    if not db.patch(mid, **fields):
        raise HTTPException(404, "not found")
    return _public(db.get(mid))


@api.delete("/meetings/{mid}")
def delete_meeting(mid: int, user: dict = User) -> dict:
    m = db.get(mid)
    if not m:
        raise HTTPException(404, "not found")
    if not user.get("is_admin") and m.get("owner") != user["email"]:
        raise HTTPException(403, "Only the person who recorded this (or an admin) can delete it.")
    db.delete(mid)
    audio = m.get("audio_path") or ""
    for p in (audio, audio[:-4] + ".wav" if audio.endswith(".omi") else ""):
        if p and os.path.isfile(p) and os.path.realpath(p).startswith(os.path.realpath(config.AUDIO_DIR) + os.sep):
            os.remove(p)
    return {"id": mid, "deleted": True}


AUDIO_TYPES = {".wav": "audio/wav", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".mp4": "audio/mp4", ".aac": "audio/aac",
               ".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/ogg", ".webm": "audio/webm",
               ".flac": "audio/flac", ".amr": "audio/amr"}


@api.get("/meetings/{mid}/audio")
def meeting_audio(mid: int, user: dict = User) -> FileResponse:
    m = db.get(mid)
    path = (m or {}).get("audio_path") or ""
    if path.endswith(".omi"):
        path = path[:-4] + ".wav"            # the worker converts device audio to wav
    if not path or not os.path.isfile(path) or not os.path.realpath(path).startswith(os.path.realpath(config.AUDIO_DIR) + os.sep):
        raise HTTPException(404, "no audio for this meeting")
    ext = os.path.splitext(path)[1].lower()
    return FileResponse(path, media_type=AUDIO_TYPES.get(ext, "application/octet-stream"))


@api.get("/stats")
def stats(days: int = 7, user: dict = User) -> dict:
    from datetime import datetime, timedelta, timezone

    since = (datetime.now(timezone.utc) - timedelta(days=max(1, min(days, 365)))).isoformat(timespec="seconds")
    return {"days": days, **db.stats(since)}


# ---------------------------------------------------------------- workspaces
DEFAULT_WORKSPACES = [
    {"id": "personal", "name": "Personal", "color": "purple"},
    {"id": "client-calls", "name": "Client Calls", "color": "blue"},
    {"id": "project-sync", "name": "Project Sync", "color": "green"},
    {"id": "team", "name": "Team", "color": "orange"},
]
COLORS = ("purple", "blue", "green", "orange", "pink", "teal", "red", "gray")


class Workspace(BaseModel):
    id: str = Field(min_length=1, max_length=40, pattern=r"^[a-z0-9-]+$")
    name: str = Field(min_length=1, max_length=40)
    color: str = "purple"


@api.get("/workspaces")
def get_workspaces(user: dict = User) -> list[dict]:
    return db.get_setting("workspaces", DEFAULT_WORKSPACES)


@api.put("/workspaces")
def put_workspaces(body: list[Workspace], user: dict = User) -> list[dict]:
    if len(body) > 30 or len({w.id for w in body}) != len(body):
        raise HTTPException(400, "up to 30 workspaces with unique ids")
    items = [{"id": w.id, "name": w.name.strip(), "color": w.color if w.color in COLORS else "gray"} for w in body]
    db.set_setting("workspaces", items)
    return items


# ---------------------------------------------------------------- assistant
class Turn(BaseModel):
    role: str
    content: str = Field(max_length=8000)


class AskIn(BaseModel):
    question: str
    history: list[Turn] = []
    meeting_id: int | None = None        # ask about one meeting only


@api.post("/ask")
def ask_endpoint(body: AskIn, user: dict = User) -> dict:
    from . import summarize

    q = body.question.strip()
    if not q:
        raise HTTPException(400, "empty question")
    try:
        answer = summarize.ask(q[:2000], db.context_for_ask(meeting_id=body.meeting_id), date.today().isoformat(),
                               [t.model_dump() for t in body.history])
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    except Exception as e:  # noqa: BLE001 - provider down, wrong key, ...
        log.warning("ask failed: %s", e)
        raise HTTPException(502, str(e)) from e
    return {"answer": answer, "model": ai_settings.current().get("model")}


# ---------------------------------------------------------------- tasks
@api.get("/tasks")
def tasks(done: int | None = None, user: dict = User) -> list[dict]:
    return db.list_tasks(done)


class TaskPatch(BaseModel):
    done: bool


@api.patch("/tasks/{tid}")
def patch_task(tid: int, body: TaskPatch, user: dict = User) -> dict:
    if not db.set_task_done(tid, body.done):
        raise HTTPException(404, "not found")
    return {"id": tid, "done": body.done}


# ---------------------------------------------------------------- AI settings + sync
class AiIn(BaseModel):
    provider: str | None = None
    base_url: str | None = None
    model: str | None = None
    api_key: str | None = None          # None = keep, "" = remove
    summary_language: str | None = None


@api.get("/settings/ai")
def get_ai(user: dict = User) -> dict:
    return ai_settings.public()


@api.put("/settings/ai")
def put_ai(body: AiIn, user: dict = User) -> dict:
    auth.require_admin(user)
    try:
        s = ai_settings.update(body.model_dump())
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    log.info("AI settings v%s saved by %s", s["version"], user["email"])
    return ai_settings.public(s)


@api.post("/settings/ai/test")
def test_ai(user: dict = User) -> dict:
    from . import summarize

    auth.require_admin(user)
    t0 = time.time()
    try:
        reply = summarize.chat([{"role": "user", "content": "Reply with just: OK"}], max_tokens=20)
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": str(e)}
    return {"ok": True, "reply": reply.strip()[:100], "ms": int((time.time() - t0) * 1000)}


@api.get("/sync")
def sync(request: Request, response: Response, user: dict = User):
    """The phone calls this (debounced). Sends 304 when nothing changed since its last sync."""
    s = ai_settings.current()
    tag = ai_settings.etag(s)
    if request.headers.get("if-none-match") == tag:
        return Response(status_code=304, headers={"ETag": tag})
    response.headers["ETag"] = tag
    response.headers["Cache-Control"] = "no-cache"
    return {"ai": ai_settings.public(s), "user": {k: user[k] for k in ("email", "name", "picture")},
            "connector": bool(config.MCP_TOKEN)}


# ---------------------------------------------------------------- team (admins)
class MemberIn(BaseModel):
    email: str = Field(max_length=254)
    role: str = "member"


@api.get("/team")
def get_team(user: dict = User) -> dict:
    from . import team

    auth.require_admin(user)
    return {"members": team.members()}


@api.post("/team")
def add_member(body: MemberIn, user: dict = User) -> dict:
    from . import team

    auth.require_admin(user)
    try:
        team.add(body.email, body.role, user["email"])
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    log.info("team: %s added %s as %s", user["email"], body.email, body.role)
    return {"members": team.members()}


@api.delete("/team/{email}")
def remove_member(email: str, user: dict = User) -> dict:
    from . import team

    auth.require_admin(user)
    email = email.lower()
    if email == user["email"]:
        raise HTTPException(400, "You can't remove yourself.")
    if email in config.ALLOWED_EMAILS or email in (config.ADMIN_EMAILS or config.ALLOWED_EMAILS):
        raise HTTPException(400, "This person is set in the server's .env file (ALLOWED_EMAILS / ADMIN_EMAILS); change it there.")
    if not team.remove(email):
        raise HTTPException(404, "Not on the team.")
    log.info("team: %s removed %s", user["email"], email)
    return {"members": team.members()}


@api.get("/settings/connector")
def connector_info(user: dict = User) -> dict:
    """Only shown in the dashboard to admins."""
    if not user.get("is_admin") or not config.MCP_TOKEN:
        return {"enabled": False, "url": ""}
    return {"enabled": True, "url": f"{config.PUBLIC_URL}/mcp/{config.MCP_TOKEN}"}


# ---------------------------------------------------------------- ASGI entry point
async def app(scope, receive, send):
    """Routes /mcp/<MCP_TOKEN> to the Claude/ChatGPT connector, everything else to the API."""
    if scope["type"] == "http" and _mcp_app is not None:
        path = scope.get("path", "")
        if path.startswith("/mcp"):
            want = f"/mcp/{config.MCP_TOKEN}"
            if not secrets.compare_digest(path.rstrip("/").encode(), want.encode()):
                await Response("not found", status_code=404)(scope, receive, send)
                return
            scope = {**scope, "path": "/mcp", "raw_path": b"/mcp"}
            await _mcp_app(scope, receive, send)
            return
    await api(scope, receive, send)

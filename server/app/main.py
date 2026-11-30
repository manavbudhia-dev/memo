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
async def upload(file: UploadFile = File(...), source: str = "api", user: dict = User) -> dict:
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
    mid = db.add(source[:20], dest, None)
    worker.enqueue(mid)
    return {"id": mid, "status": "queued"}


@api.get("/meetings")
def meetings(limit: int = 20, q: str = "", user: dict = User) -> list[dict]:
    return db.latest(max(1, min(limit, 200)), q[:100])


@api.get("/meetings/{mid}")
def meeting(mid: int, user: dict = User) -> dict:
    m = db.get(mid)
    if not m:
        raise HTTPException(404, "not found")
    m.pop("notify_chat_id", None)
    m.pop("audio_path", None)
    return m


# ---------------------------------------------------------------- assistant
class Turn(BaseModel):
    role: str
    content: str = Field(max_length=8000)


class AskIn(BaseModel):
    question: str
    history: list[Turn] = []


@api.post("/ask")
def ask_endpoint(body: AskIn, user: dict = User) -> dict:
    from . import summarize

    q = body.question.strip()
    if not q:
        raise HTTPException(400, "empty question")
    try:
        answer = summarize.ask(q[:2000], db.context_for_ask(), date.today().isoformat(),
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

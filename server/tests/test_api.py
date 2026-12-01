"""Run: pip install -r requirements.txt pytest && pytest -q   (uses mock transcription, no network)"""
import json
import os
import tempfile
import time

import pytest

D = tempfile.mkdtemp()
os.environ.update(DATA_DIR=D, API_KEY="k" * 20, TRANSCRIBER="mock", GOOGLE_CLIENT_ID="web-client.apps.googleusercontent.com",
                  ALLOWED_EMAILS="Me@Gmail.com,kid@gmail.com", ADMIN_EMAILS="me@gmail.com", SESSION_SECRET="s" * 32, MCP_TOKEN="tok" * 8,
                  PUBLIC_URL="https://memo.zealcoder.in")

from fastapi.testclient import TestClient  # noqa: E402

from app import auth, main, summarize  # noqa: E402

KEY = {"X-API-Key": "k" * 20}


@pytest.fixture(scope="module")
def client():
    with TestClient(main.app, base_url="https://memo.zealcoder.in") as c:
        yield c


def fake_google(email="me@gmail.com", verified=True):
    return lambda token: {"email": email, "email_verified": verified, "name": "Manav", "picture": ""}


def login(client, monkeypatch, email="me@gmail.com"):
    monkeypatch.setattr(auth, "verify_google_token", fake_google(email))
    return client.post("/auth/google", json={"id_token": "x"})


def test_auth_required(client):
    assert client.get("/meetings").status_code == 401
    assert client.get("/meetings", headers={"X-API-Key": "wrong"}).status_code == 401
    assert client.get("/meetings", headers=KEY).status_code == 200
    assert client.get("/auth/config").json()["google_client_id"].startswith("web-client")


def test_google_login_bearer_and_cookie(client, monkeypatch):
    assert login(client, monkeypatch, "stranger@gmail.com").status_code == 403
    r = login(client, monkeypatch)
    assert r.status_code == 200
    token = r.json()["token"]
    # phone: bearer
    assert client.get("/auth/me", headers={"Authorization": f"Bearer {token}"}).json()["email"] == "me@gmail.com"
    assert client.get("/auth/me", headers={"Authorization": "Bearer junk"}).status_code == 401
    # dashboard: cookie was set by the login response
    assert client.get("/auth/me").json()["email"] == "me@gmail.com"
    # cookie writes need the CSRF header
    assert client.put("/settings/ai", json={"model": "x"}).status_code == 403
    assert client.put("/settings/ai", json={"model": "x"}, headers={"X-Memo-Client": "web"}).status_code == 200
    client.post("/auth/logout", headers={"X-Memo-Client": "web"})
    client.cookies.clear()
    assert client.get("/auth/me").status_code == 401


def test_ai_settings_and_sync_etag(client):
    r = client.put("/settings/ai", headers=KEY, json={"provider": "openai", "base_url": "https://api.groq.com/openai/v1/",
                                                       "model": "llama", "api_key": "sk-secret-1234"})
    a = r.json()
    assert a["base_url"] == "https://api.groq.com/openai/v1" and a["has_key"] and a["key_hint"] == "…1234"
    assert "sk-secret" not in r.text
    s = client.get("/sync", headers=KEY)
    tag = s.headers["etag"]
    assert s.json()["ai"]["model"] == "llama" and "sk-secret" not in s.text
    assert client.get("/sync", headers={**KEY, "If-None-Match": tag}).status_code == 304
    # key kept when not sent, version bumps, old etag no longer matches
    a2 = client.put("/settings/ai", headers=KEY, json={"model": "llama-2"}).json()
    assert a2["has_key"] and a2["version"] == a["version"] + 1
    assert client.get("/sync", headers={**KEY, "If-None-Match": tag}).status_code == 200
    assert client.put("/settings/ai", headers=KEY, json={"provider": "bad"}).status_code == 400


def test_ask_uses_dashboard_settings_and_history(client, monkeypatch):
    seen = {}

    def fake_openai(ai, messages, system, max_tokens):
        seen.update(ai=ai, messages=messages, system=system)
        return "Budget was 25,000 (#1)"

    monkeypatch.setattr(summarize, "_openai", fake_openai)
    r = client.post("/ask", headers=KEY, json={"question": "and the deadline?",
                                                "history": [{"role": "assistant", "content": "hi"},
                                                            {"role": "user", "content": "budget?"},
                                                            {"role": "assistant", "content": "25k"}]})
    assert r.status_code == 200, r.text
    assert seen["ai"]["api_key"] == "sk-secret-1234" and seen["ai"]["model"] == "llama-2"
    assert [m["role"] for m in seen["messages"]] == ["user", "assistant", "user"]
    assert "MEETINGS" in seen["system"]


def test_upload_pipeline_and_search(client, monkeypatch):
    monkeypatch.setattr(summarize, "_openai", lambda ai, m, s, t: json.dumps({
        "title": "Insta automation call", "summary": "Client wants n8n.", "key_points": [], "decisions": [],
        "action_items": [{"task": "Send proposal", "owner": "Manav", "due": "Wednesday", "due_date": "2026-12-02"}],
        "numbers": ["25,000"]}))
    r = client.post("/upload?source=test", headers=KEY, files={"file": ("a.wav", b"RIFF0000", "audio/wav")})
    mid = r.json()["id"]
    for _ in range(50):
        if client.get(f"/meetings/{mid}", headers=KEY).json()["status"] in ("done", "error"):
            break
        time.sleep(0.1)
    m = client.get(f"/meetings/{mid}", headers=KEY).json()
    assert m["status"] == "done", m
    assert [x["id"] for x in client.get("/meetings?q=Instagram", headers=KEY).json()] == [mid]
    assert client.get("/meetings?q=zzzznothing", headers=KEY).json() == []
    assert client.get("/tasks", headers=KEY).json()[0]["task"] == "Send proposal"


def _rpc(client, path, method, params=None, i=1):
    return client.post(path, headers={"Accept": "application/json, text/event-stream", "Content-Type": "application/json",
                                      "MCP-Protocol-Version": "2025-06-18"},
                       json={"jsonrpc": "2.0", "id": i, "method": method, "params": params or {}})


def test_mcp_connector(client):
    path = "/mcp/" + "tok" * 8
    assert _rpc(client, "/mcp/wrong", "tools/list").status_code == 404
    init = _rpc(client, path, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                                             "clientInfo": {"name": "t", "version": "1"}})
    assert init.status_code == 200, init.text
    tools = {t["name"] for t in _rpc(client, path, "tools/list", i=2).json()["result"]["tools"]}
    assert {"search", "fetch", "list_tasks", "list_recent_meetings", "mark_task_done"} <= tools
    res = _rpc(client, path, "tools/call", {"name": "search", "arguments": {"query": "Instagram"}}, 3).json()["result"]
    hits = json.loads(res["content"][0]["text"])["results"]
    assert hits and hits[0]["url"].startswith("https://memo.zealcoder.in/#/meeting/")
    res = _rpc(client, path, "tools/call", {"name": "fetch", "arguments": {"id": hits[0]["id"]}}, 4).json()["result"]
    assert "Send proposal" in json.loads(res["content"][0]["text"])["text"]


def test_privacy_page(client):
    assert "privacy policy" in client.get("/privacy").text.lower()


def test_dashboard_served(client):
    r = client.get("/")
    assert r.status_code == 200 and "accounts.google.com/gsi/client" in r.text


def test_non_admin_cannot_change_ai(client, monkeypatch):
    r = login(client, monkeypatch, "kid@gmail.com")
    assert r.json()["user"]["is_admin"] is False
    h = {"Authorization": "Bearer " + r.json()["token"]}
    assert client.get("/settings/ai", headers=h).status_code == 200
    assert client.put("/settings/ai", headers=h, json={"model": "x"}).status_code == 403
    assert client.get("/settings/connector", headers=h).json()["enabled"] is False
    client.cookies.clear()


def test_notes_workspaces_stats_audio_delete(client, monkeypatch):
    monkeypatch.setattr(summarize, "_openai", lambda ai, m, s, t: json.dumps({
        "title": "Typed note", "summary": "x", "key_points": [], "decisions": ["Go with plan B"],
        "action_items": [{"task": "Call Rahul", "owner": "", "due": "", "due_date": "2099-01-01"}],
        "numbers": [], "tags": ["Client", "Budget"]}))
    r = login(client, monkeypatch)
    h = {"Authorization": "Bearer " + r.json()["token"]}
    client.cookies.clear()
    mid = client.post("/notes", headers=h, json={"title": "My note", "text": "Call Rahul about plan B",
                                                "workspace": "client-calls"}).json()["id"]
    for _ in range(50):
        if client.get(f"/meetings/{mid}", headers=h).json()["status"] in ("done", "error"):
            break
        time.sleep(0.1)
    m = client.get(f"/meetings/{mid}", headers=h).json()
    assert m["status"] == "done" and m["title"] == "My note" and m["tags"] == ["Client", "Budget"]
    rows = client.get("/meetings?workspace=client-calls", headers=h).json()
    assert [x["id"] for x in rows] == [mid] and rows[0]["owner"] == "me@gmail.com"
    assert mid in [x["id"] for x in client.get("/meetings?scope=mine", headers=h).json()]
    assert mid not in [x["id"] for x in client.get("/meetings?scope=shared", headers=h).json()]
    # rename + move
    m = client.patch(f"/meetings/{mid}", headers=h, json={"title": "Renamed", "workspace": "team"}).json()
    assert m["title"] == "Renamed" and m["workspace"] == "team"
    st = client.get("/stats?days=7", headers=h).json()
    assert st["meetings"] >= 1 and st["decisions"] >= 1 and any(u["task"] == "Call Rahul" for u in st["upcoming"])
    assert client.get(f"/meetings/{mid}/audio", headers=h).status_code == 404      # typed note: no audio
    ws = client.get("/workspaces", headers=h).json()
    assert [w["name"] for w in ws][:2] == ["Personal", "Client Calls"]
    ws2 = client.put("/workspaces", headers=h, json=ws + [{"id": "sales", "name": "Sales", "color": "pink"}]).json()
    assert ws2[-1]["name"] == "Sales"
    assert client.put("/workspaces", headers=h, json=[{"id": "Bad Id", "name": "x"}]).status_code == 422
    assert client.delete(f"/meetings/{mid}", headers=h).json()["deleted"]
    assert client.get(f"/meetings/{mid}", headers=h).status_code == 404


def test_audio_served(client):
    r = client.post("/upload?source=test", headers=KEY, files={"file": ("b.wav", b"RIFFxxxxWAVE", "audio/wav")})
    mid = r.json()["id"]
    a = client.get(f"/meetings/{mid}/audio", headers=KEY)
    assert a.status_code == 200 and a.headers["content-type"] == "audio/wav" and a.content.startswith(b"RIFF")


def test_team_add_login_remove(client, monkeypatch):
    admin = {"Authorization": "Bearer " + login(client, monkeypatch, "me@gmail.com").json()["token"]}
    client.cookies.clear()
    assert login(client, monkeypatch, "new@school.org").status_code == 403
    r = client.post("/team", headers=admin, json={"email": "New@School.org", "role": "member"})
    assert r.status_code == 200 and any(m["email"] == "new@school.org" and m["source"] == "team" for m in r.json()["members"])
    assert client.post("/team", headers=admin, json={"email": "not-an-email"}).status_code == 400
    r = login(client, monkeypatch, "new@school.org")
    assert r.status_code == 200 and r.json()["user"]["is_admin"] is False
    member = {"Authorization": "Bearer " + r.json()["token"]}
    client.cookies.clear()
    assert client.get("/meetings", headers=member).status_code == 200
    assert client.get("/team", headers=member).status_code == 403
    assert client.delete("/team/me@gmail.com", headers=admin).status_code == 400   # self / .env owner
    assert client.delete("/team/new@school.org", headers=admin).status_code == 200
    assert client.get("/meetings", headers=member).status_code == 401              # removed -> signed out
    # promoting to admin works
    client.post("/team", headers=admin, json={"email": "boss@school.org", "role": "admin"})
    assert login(client, monkeypatch, "boss@school.org").json()["user"]["is_admin"] is True
    client.cookies.clear()


def test_upload_recorded_at(client):
    r = client.post("/upload?source=pendant&recorded_at=1764500000", headers=KEY, files={"file": ("p.wav", b"RIFFxxxxWAVE", "audio/wav")})
    m = client.get(f"/meetings/{r.json()['id']}", headers=KEY).json()
    assert m["created_at"].startswith("2025-11-30T10:53") and m["source"] == "pendant"

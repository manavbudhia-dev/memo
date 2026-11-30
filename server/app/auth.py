"""Google sign-in for the dashboard and the Android app.

Flow: the browser / phone signs in with Google and gets an ID token. It sends the token
to POST /auth/google. We check it with Google's public keys, make sure the email is in
ALLOWED_EMAILS, and hand back our own session token (a signed JWT, valid SESSION_DAYS).

- Android app: sends the session token as "Authorization: Bearer <token>".
- Dashboard: gets it as an httpOnly cookie. Cookie requests that change data must also
  send the header "X-Memo-Client: web" (stops other websites from posting with your cookie).
- The old X-API-Key header keeps working for scripts and the Telegram bot.
"""
import secrets
import time

import jwt
from fastapi import Header, HTTPException, Request

from . import config

COOKIE = "memo_session"
ALG = "HS256"


def verify_google_token(token: str) -> dict:
    """Returns the token's claims, or raises HTTPException(401)."""
    from google.auth.transport import requests as g_requests
    from google.oauth2 import id_token

    if not config.GOOGLE_CLIENT_ID:
        raise HTTPException(503, "GOOGLE_CLIENT_ID is not set on the server")
    try:
        claims = id_token.verify_oauth2_token(token, g_requests.Request(), config.GOOGLE_CLIENT_ID)
    except ValueError as e:
        raise HTTPException(401, f"Google token rejected: {e}") from e
    return claims


def check_allowed(claims: dict) -> dict:
    email = (claims.get("email") or "").lower()
    if not email or not claims.get("email_verified"):
        raise HTTPException(401, "Google account has no verified email")
    if email not in config.ALLOWED_EMAILS:
        raise HTTPException(403, f"{email} is not allowed. Add it to ALLOWED_EMAILS on the server.")
    return {"email": email, "name": claims.get("name") or email, "picture": claims.get("picture") or ""}


def issue(user: dict) -> str:
    if not config.SESSION_SECRET:
        raise HTTPException(503, "SESSION_SECRET is not set on the server")
    now = int(time.time())
    payload = {"sub": user["email"], "name": user["name"], "picture": user["picture"],
               "iat": now, "exp": now + config.SESSION_DAYS * 86400}
    return jwt.encode(payload, config.SESSION_SECRET, algorithm=ALG)


def _decode(token: str) -> dict | None:
    if not config.SESSION_SECRET or not token:
        return None
    try:
        p = jwt.decode(token, config.SESSION_SECRET, algorithms=[ALG])
    except jwt.PyJWTError:
        return None
    email = p.get("sub", "")
    if email not in config.ALLOWED_EMAILS:     # removed from the list -> logged out
        return None
    return {"email": email, "name": p.get("name", email), "picture": p.get("picture", ""), "via": "google",
            "is_admin": is_admin(email)}


def is_admin(email: str) -> bool:
    return email in (config.ADMIN_EMAILS or config.ALLOWED_EMAILS)


def require_admin(user: dict) -> None:
    if not user.get("is_admin"):
        raise HTTPException(403, "Only an admin can change this. Ask the person who set up Memo.")


def current_user(
    request: Request,
    x_api_key: str = Header(default=""),
    authorization: str = Header(default=""),
    x_memo_client: str = Header(default=""),
) -> dict:
    """FastAPI dependency: API key, Bearer session token, or dashboard cookie."""
    if x_api_key:
        if config.API_KEY and secrets.compare_digest(x_api_key, config.API_KEY):
            return {"email": "api-key", "name": "API key", "picture": "", "via": "api_key", "is_admin": True}
        raise HTTPException(401, "invalid API key")
    if authorization.lower().startswith("bearer "):
        u = _decode(authorization[7:].strip())
        if u:
            return u
        raise HTTPException(401, "session expired, sign in again")
    u = _decode(request.cookies.get(COOKIE, ""))
    if u:
        if request.method not in ("GET", "HEAD", "OPTIONS") and x_memo_client != "web":
            raise HTTPException(403, "missing X-Memo-Client header")
        return u
    raise HTTPException(401, "sign in required")

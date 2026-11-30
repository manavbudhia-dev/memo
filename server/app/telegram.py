"""Telegram bot: receives voice notes / audio files and sends back meeting notes."""
import logging
import os
import threading
import time

import httpx

from . import config, db, worker

log = logging.getLogger("telegram")
API = "https://api.telegram.org/bot{token}/{method}"
FILE = "https://api.telegram.org/file/bot{token}/{path}"


def _call(method: str, **params):
    r = httpx.post(API.format(token=config.TELEGRAM_BOT_TOKEN, method=method), json=params, timeout=70)
    r.raise_for_status()
    return r.json()["result"]


def send(chat_id: str, text: str) -> None:
    if not config.TELEGRAM_BOT_TOKEN or not chat_id:
        return
    # Telegram limit is 4096 chars per message
    for i in range(0, len(text), 4000):
        try:
            _call("sendMessage", chat_id=chat_id, text=text[i:i + 4000])
        except Exception as e:  # noqa: BLE001
            log.warning("sendMessage failed: %s", e)


def format_meeting(m: dict) -> str:
    s = m.get("summary") or {}
    lines = [f"#{m['id']}  {s.get('title') or 'Meeting'}",
             f"Duration: {round((m.get('duration_sec') or 0) / 60, 1)} min  |  Language: {m.get('language') or '?'}", ""]
    if s:
        lines += [s.get("summary", ""), ""]
        for head, key in (("Key points", "key_points"), ("Decisions", "decisions"), ("Numbers", "numbers")):
            if s.get(key):
                lines.append(head + ":")
                lines += [f"- {x}" for x in s[key]]
                lines.append("")
        if s.get("action_items"):
            lines.append("Action items:")
            for a in s["action_items"]:
                extra = ", ".join(x for x in (a.get("owner"), a.get("due")) if x)
                lines.append(f"[ ] {a.get('task', '')}" + (f" ({extra})" if extra else ""))
            lines.append("")
    else:
        lines += ["Transcript:", (m.get("transcript") or "")[:3500]]
    lines.append(f"Full transcript: /t {m['id']}")
    return "\n".join(lines)


def _allowed(user_id) -> bool:
    return str(user_id) in config.TELEGRAM_ALLOWED_IDS


def _download(file_id: str, dest: str) -> None:
    info = _call("getFile", file_id=file_id)
    url = FILE.format(token=config.TELEGRAM_BOT_TOKEN, path=info["file_path"])
    with httpx.stream("GET", url, timeout=300) as r, open(dest, "wb") as f:
        r.raise_for_status()
        for chunk in r.iter_bytes():
            f.write(chunk)


def _handle(msg: dict) -> None:
    chat_id = str(msg["chat"]["id"])
    user_id = msg.get("from", {}).get("id")
    if not _allowed(user_id):
        send(chat_id, f"Not allowed. Your Telegram ID is {user_id}. Add it to TELEGRAM_ALLOWED_IDS.")
        return

    text = (msg.get("text") or "").strip()
    if text.startswith("/start") or text.startswith("/help"):
        send(chat_id, "Send me a voice note or an audio file and I will make meeting notes.\n"
                      "/list - last 10 meetings\n/m <id> - notes of a meeting\n/t <id> - full transcript")
        return
    if text.startswith("/list"):
        rows = db.latest(10)
        send(chat_id, "\n".join(f"#{r['id']} {r['status']} - {r['title'] or r['created_at']}" for r in rows) or "No meetings yet.")
        return
    if text.startswith("/m ") or text.startswith("/t "):
        try:
            m = db.get(int(text.split()[1]))
        except (ValueError, IndexError):
            m = None
        if not m:
            send(chat_id, "Meeting not found.")
        elif text.startswith("/m "):
            send(chat_id, format_meeting(m))
        else:
            send(chat_id, m.get("transcript") or f"Status: {m['status']}")
        return

    media = msg.get("voice") or msg.get("audio") or msg.get("document") or msg.get("video_note")
    if not media:
        send(chat_id, "Please send a voice note or an audio file.")
        return
    if media.get("file_size", 0) > 20 * 1024 * 1024:
        send(chat_id, "File is over 20 MB (Telegram bot limit). Upload it with the /upload API instead.")
        return
    name = media.get("file_name") or f"{media['file_unique_id']}.ogg"
    dest = os.path.join(config.AUDIO_DIR, f"tg_{int(time.time())}_{os.path.basename(name)}")
    _download(media["file_id"], dest)
    mid = db.add("telegram", dest, chat_id)
    worker.enqueue(mid)
    send(chat_id, f"Got it (#{mid}). Transcribing... I will message you when the notes are ready.")


def _loop() -> None:
    offset = 0
    log.info("Telegram bot started")
    while True:
        try:
            updates = _call("getUpdates", offset=offset, timeout=50, allowed_updates=["message"])
            for u in updates:
                offset = u["update_id"] + 1
                if "message" in u:
                    try:
                        _handle(u["message"])
                    except Exception as e:  # noqa: BLE001
                        log.exception("handling message failed")
                        send(str(u["message"]["chat"]["id"]), f"Error: {e}")
        except Exception as e:  # noqa: BLE001
            log.warning("getUpdates failed: %s", e)
            time.sleep(5)


def start() -> None:
    if not config.TELEGRAM_BOT_TOKEN:
        log.info("TELEGRAM_BOT_TOKEN not set - bot disabled")
        return
    threading.Thread(target=_loop, daemon=True, name="telegram").start()

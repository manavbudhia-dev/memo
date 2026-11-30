"""Background worker: processes one recording at a time (keeps RAM/CPU low)."""
import logging
import queue
import threading

from . import config, db

log = logging.getLogger("worker")
_q: "queue.Queue[int]" = queue.Queue()


def enqueue(mid: int) -> None:
    _q.put(mid)


def _process(mid: int) -> None:
    import os

    from . import omi_audio, summarize, telegram, transcribe  # avoid import cycles

    m = db.get(mid)
    if not m:
        return
    try:
        if not m["audio_path"]:                         # typed note: nothing to transcribe
            db.update(mid, status="summarizing")
            s = summarize.summarize(m["transcript"] or "", m["created_at"][:10])
            db.update(mid, status="done", summary=s, duration_sec=0)
            db.add_tasks(mid, (s or {}).get("action_items", []))
            return
        db.update(mid, status="transcribing")
        path = m["audio_path"]
        if path.endswith(".omi"):                       # raw BLE audio from the app
            wav = path[:-4] + ".wav"
            if not os.path.exists(wav):
                omi_audio.to_wav(path, wav)
            path = wav
        t = transcribe.transcribe(path)
        db.update(mid, status="summarizing", transcript=t["text"],
                  language=t["language"], duration_sec=t["duration_sec"])
        s = summarize.summarize(t["text"], m["created_at"][:10])
        db.update(mid, status="done", summary=s)
        db.add_tasks(mid, (s or {}).get("action_items", []))
        log.info("meeting #%s done (%.0fs audio)", mid, t["duration_sec"])
    except Exception as e:  # noqa: BLE001
        log.exception("meeting #%s failed", mid)
        db.update(mid, status="error", error=str(e))
        telegram.send(m.get("notify_chat_id") or config.TELEGRAM_NOTIFY_CHAT_ID, f"#{mid} failed: {e}")
        return
    chat = m.get("notify_chat_id") or config.TELEGRAM_NOTIFY_CHAT_ID
    telegram.send(chat, telegram.format_meeting(db.get(mid)))


def _loop() -> None:
    while True:
        mid = _q.get()
        try:
            _process(mid)
        finally:
            _q.task_done()


def start() -> None:
    for mid in db.pending_ids():     # resume anything left over after a restart
        _q.put(mid)
    threading.Thread(target=_loop, daemon=True, name="worker").start()

"""Speech -> text. Uses faster-whisper on the server CPU (free, offline)."""
import logging

from . import config

log = logging.getLogger("transcribe")
_model = None


def _load():
    global _model
    if _model is None:
        from faster_whisper import WhisperModel  # imported lazily: heavy

        log.info("Loading Whisper model '%s' (first time downloads it)...", config.WHISPER_MODEL)
        _model = WhisperModel(
            config.WHISPER_MODEL, device="cpu", compute_type="int8",
            cpu_threads=config.WHISPER_THREADS,
        )
    return _model


def transcribe(path: str) -> dict:
    """Returns {"text", "language", "duration_sec", "segments": [{start, end, text}]}."""
    if config.TRANSCRIBER == "mock":
        text = ("This is a mock transcript. The client wants an n8n automation for "
                "Instagram replies. Budget is 25,000 rupees, deadline December 15. "
                "I will send the proposal by Wednesday.")
        return {"text": text, "language": "en", "duration_sec": 12.0,
                "segments": [{"start": 0.0, "end": 12.0, "text": text}]}

    model = _load()
    segments, info = model.transcribe(
        path,
        language=config.WHISPER_LANGUAGE or None,
        vad_filter=True,            # skips silence -> faster, fewer hallucinations
        beam_size=1,                # fastest; raise to 5 for slightly better accuracy
    )
    segs = [{"start": round(s.start, 1), "end": round(s.end, 1), "text": s.text.strip()} for s in segments]
    return {
        "text": " ".join(s["text"] for s in segs).strip(),
        "language": info.language,
        "duration_sec": round(info.duration, 1),
        "segments": segs,
    }

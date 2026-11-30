"""All settings come from environment variables (see .env.example)."""
import os


def _get(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


DATA_DIR = _get("DATA_DIR", "/data")
AUDIO_DIR = os.path.join(DATA_DIR, "audio")
DB_PATH = os.path.join(DATA_DIR, "notes.db")

# Secret key the device / phone must send in the "X-API-Key" header to upload
API_KEY = _get("API_KEY")

# Transcription (runs on the server, free)
TRANSCRIBER = _get("TRANSCRIBER", "whisper")          # whisper | mock
WHISPER_MODEL = _get("WHISPER_MODEL", "small")        # tiny | base | small | medium
WHISPER_LANGUAGE = _get("WHISPER_LANGUAGE", "")       # "" = auto-detect, or "en", "hi"
WHISPER_THREADS = int(_get("WHISPER_THREADS", "2"))

# Summary (AI)
#   none      -> no summary, transcript only (100% free)
#   anthropic -> Claude API (needs ANTHROPIC_API_KEY)
#   openai    -> any OpenAI-compatible API: Groq, OpenRouter, Ollama, Gemini, ...
SUMMARY_PROVIDER = _get("SUMMARY_PROVIDER", "none")
ANTHROPIC_API_KEY = _get("ANTHROPIC_API_KEY")
ANTHROPIC_MODEL = _get("ANTHROPIC_MODEL", "claude-haiku-5-5")
OPENAI_BASE_URL = _get("OPENAI_BASE_URL", "http://localhost:11434/v1")
OPENAI_API_KEY = _get("OPENAI_API_KEY", "ollama")
OPENAI_MODEL = _get("OPENAI_MODEL", "llama3.2:3b")
SUMMARY_LANGUAGE = _get("SUMMARY_LANGUAGE", "English")

# Telegram bot (results arrive here; you can also send voice notes to it)
TELEGRAM_BOT_TOKEN = _get("TELEGRAM_BOT_TOKEN")
# Only these Telegram user IDs may use the bot (comma separated). Empty = nobody.
TELEGRAM_ALLOWED_IDS = {x.strip() for x in _get("TELEGRAM_ALLOWED_IDS").split(",") if x.strip()}
# Chat that receives summaries for uploads that did not come from Telegram
TELEGRAM_NOTIFY_CHAT_ID = _get("TELEGRAM_NOTIFY_CHAT_ID")

MAX_UPLOAD_MB = int(_get("MAX_UPLOAD_MB", "200"))

# ---- Public address + Google login (dashboard and Android app) ----
PUBLIC_URL = _get("PUBLIC_URL", "https://memo.zealcoder.in").rstrip("/")
# OAuth "Web application" client ID from Google Cloud. The Android app uses the same ID.
GOOGLE_CLIENT_ID = _get("GOOGLE_CLIENT_ID")
# Only these Google accounts may sign in (comma separated). Empty = nobody.
ALLOWED_EMAILS = {x.strip().lower() for x in _get("ALLOWED_EMAILS").split(",") if x.strip()}
# Who may change AI settings and see the Claude/ChatGPT link. Empty = everyone in ALLOWED_EMAILS.
ADMIN_EMAILS = {x.strip().lower() for x in _get("ADMIN_EMAILS").split(",") if x.strip()}
# Long random string used to sign login sessions. Changing it logs everyone out.
SESSION_SECRET = _get("SESSION_SECRET")
SESSION_DAYS = int(_get("SESSION_DAYS", "30"))

# ---- Claude / ChatGPT connector (MCP). Empty = turned off. ----
# Long random string; the connector URL becomes PUBLIC_URL/mcp/<MCP_TOKEN>
MCP_TOKEN = _get("MCP_TOKEN")

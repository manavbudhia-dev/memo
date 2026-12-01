# Meeting Notes Server v0.3 (apna free "Omi backend")

v0.3 mein naya: simple dashboard (bada text, Text size button, phone par neeche menu), dashboard (`https://memo.zealcoder.in`), Google login, dashboard se AI settings (phone par auto sync), Claude/ChatGPT connector. Setup: Step 7–9.

Recording bhejo → server Whisper se text banata hai → (optional) AI summary → result **Telegram** par aata hai.

```
Phone (Telegram voice note)  ─┐
Device / laptop (/upload API) ─┼─► Oracle server ─► Whisper (free) ─► Summary ─► Telegram
```

- Transcription: **faster-whisper**, aapke server ke CPU par. Free, koi API nahi.
- Summary: `none` (free, sirf transcript), `anthropic` (Claude, bahut sasta) ya koi bhi OpenAI-compatible API.
- Ek baar mein ek recording process hoti hai, taaki 2 OCPU / 12 GB free server par aaram se chale.

---

## Step 1 — Telegram bot banao (2 minute)

1. Telegram mein **@BotFather** kholo → `/newbot` bhejo.
2. Bot ka naam do (jaise `Manav Notes`) aur username (jaise `manav_notes_bot`).
3. BotFather ek **token** dega, kuch aisa: `123456789:ABC...`. Ise sambhal ke rakho, ye password jaisa hai.

## Step 2 — Server par Docker install karo

Laptop se server mein SSH karo (Ubuntu image ho to user `ubuntu`, Oracle Linux ho to `opc`):

```bash
ssh ubuntu@AAPKE_SERVER_KA_IP
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
exit
```

Phir se SSH karo, taaki docker bina `sudo` ke chale.

## Step 3 — Code server par bhejo

Laptop (Windows PowerShell) se, jis folder mein `notes-server.zip` hai:

```powershell
scp notes-server.zip ubuntu@AAPKE_SERVER_KA_IP:~
```

Server par:

```bash
sudo apt-get install -y unzip
unzip notes-server.zip
cd notes-server
cp .env.example .env
nano .env
```

`.env` mein ye 3 cheezein bharo (baaki abhi chhod do):

| Setting | Kya daalna hai |
|---|---|
| `API_KEY` | Koi lamba random password (device upload ke liye) |
| `TELEGRAM_BOT_TOKEN` | Step 1 wala token |
| `TELEGRAM_ALLOWED_IDS` | Abhi khaali chhodo (Step 5 mein bharenge) |

Save: `Ctrl+O`, Enter, `Ctrl+X`.

## Step 4 — Chalu karo

```bash
docker compose up -d --build
docker logs -f notes-server
```

Pehli baar build mein 5–10 minute lagte hain. `Telegram bot started` dikhe to ho gaya. Logs se bahar aane ke liye `Ctrl+C` (server chalta rahega).

## Step 5 — Apni Telegram ID jodo

1. Telegram mein apne bot ko `hi` bhejo.
2. Bot jawab dega: `Not allowed. Your Telegram ID is 123456789`.
3. Server par `nano .env` kholo aur ye bharo:
   ```
   TELEGRAM_ALLOWED_IDS=123456789
   TELEGRAM_NOTIFY_CHAT_ID=123456789
   ```
4. Restart karo: `docker compose up -d`

## Step 6 — Test

Bot ko ek **voice note** bhejo (wahi clothing-store wala script). Bot kahega `Got it (#1)`, aur thodi der baad notes bhejega.

**Pehli recording slow hogi:** Whisper model pehli baar download hota hai (lagbhag 500 MB). Baad wali recordings tez hongi.

Bot commands:

- `/list` — last 10 meetings
- `/m 3` — meeting #3 ke notes
- `/t 3` — meeting #3 ka poora transcript

## Step 7 — HTTPS + dashboard (memo.zealcoder.in)

Google login ke liye HTTPS zaroori hai. `docker-compose.yml` mein **Caddy** hai jo free certificate (Let's Encrypt) khud leta aur renew karta hai.

1. **DNS:** jahan `zealcoder.in` ka DNS hai, wahan record banao: type `A`, name `memo`, value = Oracle server ka public IP. Cloudflare use karte ho to pehli baar cloud **grey (DNS only)** rakho.
2. **Ports 80 aur 443 kholo:**
   - Oracle Console → Networking → VCN → Security List → **Add Ingress Rule**: Source `0.0.0.0/0`, TCP, ports `80,443`
   - Server par (Ubuntu image):
     ```bash
     sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
     sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
     sudo netfilter-persistent save
     ```
   - Port **8000** ab public nahi chahiye. Pehle khola tha to Security List se hata do.
3. `.env` mein `SESSION_SECRET` aur `MCP_TOKEN` banao:
   ```bash
   openssl rand -hex 32   # SESSION_SECRET
   openssl rand -hex 24   # MCP_TOKEN
   ```
   `ALLOWED_EMAILS` mein sab users ke Gmail daalo (comma se). `ADMIN_EMAILS` mein sirf apna: baaki users ko AI settings aur Claude/ChatGPT link nahi dikhega, unke liye dashboard simple rahega.
4. `docker compose up -d --build`, phir browser mein `https://memo.zealcoder.in/health` kholo.

## Step 8 — Google login setup (ek baar, free)

1. **console.cloud.google.com** → naya project (jaise `memo`).
2. **Google Auth Platform → Branding / Audience:** app ka naam daalo, User type **External**, status **Testing** rehne do, aur **Test users** mein apna Gmail add karo.
3. **Clients → Create client → Web application:**
   - Authorized JavaScript origins: `https://memo.zealcoder.in`
   - Bane hue **Client ID** ko `.env` ke `GOOGLE_CLIENT_ID` mein daalo. (Android app bhi yahi ID use karta hai, server se le leta hai.)
4. **Clients → Create client → Android:**
   - Package name: `dev.manavbudhia.memo`
   - SHA-1: laptop par app folder mein `npx eas-cli credentials -p android` → preview profile → keystore ka **SHA1 Fingerprint** copy karo.
   - Iska client ID kahin daalna nahi hai; bas bana hona chahiye.
5. `docker compose up -d` → `https://memo.zealcoder.in` kholo → **Sign in with Google**.

## Team ke log jodna

Dashboard → **Settings → Team** → email daalo → **Add**. Wahan se invite message copy karke bhej do. Hatane ke liye 🗑. `.env` badalne ki zaroorat nahi.

Google login ke liye Google Cloud mein app **Production** mein publish honi chahiye (Google Auth Platform → Audience → Publish app). Memo sirf email, naam aur photo maangta hai, isliye Google review nahi maangta. Test users list ki zaroorat nahi rehti; andar sirf Team wale hi aa sakte hain.

## Step 9 — Notes ko Claude / ChatGPT mein use karna

Server ek connector (MCP) deta hai. Dashboard → **Settings** mein poora URL dikhega: `https://memo.zealcoder.in/mcp/<MCP_TOKEN>`. Ye URL password jaisa hai, kisi ko mat dena.

- **Claude:** Customize → Connectors → **+** → Add custom connector → URL paste → Add. Chat mein **+** menu se connector on karo.
- **ChatGPT:** Settings mein **Developer mode** on karo, phir is URL se developer-mode app banao, authentication **No authentication**. Plus/Pro par sirf padhne wale tools chalte hain (task tick karna nahi).

Connector ke tools: `search`, `fetch` (poori meeting), `list_recent_meetings`, `list_tasks`, `mark_task_done`. Phir poochho: *"Mere meetings mein Instagram client wali call dhoondo aur batao maine kya promise kiya."*

Bina connector ke: dashboard mein meeting kholo → **Copy for Claude / ChatGPT** → chat mein paste.

---

## AI summary + Assistant

Dashboard → **Settings** → AI provider. Provider chuno (OpenRouter, Groq, OpenAI, Gemini, Anthropic, Ollama), model aur API key daalo. Har change 0.8 second baad apne aap save hota hai, aur **Test connection** se check kar sakte ho. Phone app agli sync par naya model le leta hai (app kholne par, wapas aane par, Assistant tab kholne par, aur har minute).

API key sirf server par rehti hai. Phone ko sirf model ka naam aur base URL milta hai; Assistant ke sawaal server ke through jaate hain.

`.env` wali `SUMMARY_PROVIDER` / `OPENAI_*` / `ANTHROPIC_*` settings tab tak chalti hain jab tak dashboard mein pehli baar save nahi karte.

## Hinglish ke liye settings

| Setting | Asar |
|---|---|
| `WHISPER_LANGUAGE=` (khaali) | Language khud pehchanega |
| `WHISPER_LANGUAGE=hi` | Hindi, Devanagari mein likhega |
| `WHISPER_LANGUAGE=en` | Sab kuch English (Roman) mein |
| `WHISPER_MODEL=medium` | Hinglish mein behtar, lekin 2 core par kaafi slow |

## Script se upload (API)

```bash
curl -X POST https://memo.zealcoder.in/upload -H "X-API-Key: AAPKA_API_KEY" -F "file=@meeting.wav"
```

## API

Login teen tarah se hota hai: `Authorization: Bearer <token>` (app, Google sign-in ke baad), cookie (dashboard), ya `X-API-Key` (scripts).

| Method | Path | Kaam |
|---|---|---|
| GET | `/health` | Server zinda hai? |
| GET | `/auth/config` | Google client ID (bina login) |
| POST | `/auth/google` | `{"id_token": "..."}` → session token |
| GET | `/auth/me` | Kaun logged in hai |
| POST | `/upload` | Audio file (`.omi`, `.wav`, `.m4a`, `.ogg`...) |
| GET | `/meetings?q=` | Meetings ki list (q = search) |
| GET | `/meetings/{id}` | Ek meeting: summary + transcript |
| POST | `/ask` | `{"question": "...", "history": [...]}` → AI jawab |
| GET | `/tasks` | Action items |
| PATCH | `/tasks/{id}` | `{"done": true}` |
| GET/PUT | `/settings/ai` | AI provider settings (key kabhi wapas nahi bhejta) |
| POST | `/settings/ai/test` | AI connection test |
| GET | `/sync` | Phone sync; ETag ke saath, kuch na badla ho to `304` |
| POST | `/mcp/<MCP_TOKEN>` | Claude / ChatGPT connector |

Tests: `pip install -r requirements.txt pytest && pytest -q`

## Kaam ki commands

```bash
docker logs -f notes-server        # live logs
docker compose restart             # restart
docker compose down                # band
docker compose up -d --build       # code badalne ke baad
```

Data (recordings, database, Whisper model) `notes-server/data/` folder mein rehta hai.

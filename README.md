# Memo

Self-hosted meeting notes for a wearable recorder (XIAO nRF52840 pendant with Omi firmware).

| Folder | What |
|---|---|
| `server/` | FastAPI server: Whisper transcription, AI summaries, web dashboard, Google login, team, Claude/ChatGPT connector (MCP). Setup: [`server/README.md`](server/README.md) |
| `app/` | Android app (Expo): record with the phone or the pendant, background sync, meetings, Ask AI, to-dos. [`app/README.md`](app/README.md) |

Live at **https://memo.zealcoder.in**.

## Auto-deploy

Every push to `main` that changes `server/` runs the tests and, if they pass, deploys to the Oracle VM
(`.github/workflows/deploy-server.yml`): code is copied with rsync, then `docker compose up -d --build notes`,
then `/health` is checked. `.env` and `data/` on the server are never touched.

### One-time setup

1. **Deploy key** (on your laptop, PowerShell):
   ```powershell
   ssh-keygen -t ed25519 -f memo-deploy -N '""' -C "github-actions-memo"
   ```
   Add the contents of `memo-deploy.pub` as a new line in `~/.ssh/authorized_keys` on the server.
2. **GitHub secrets** (repo → Settings → Secrets and variables → Actions → New repository secret):
   - `ORACLE_HOST` = server IP
   - `ORACLE_USER` = `ubuntu`
   - `ORACLE_SSH_KEY` = full contents of the `memo-deploy` file (the one **without** `.pub`)
   - `ORACLE_KNOWN_HOSTS` = output of `ssh-keyscan -t ed25519 <server IP>`

   Then delete `memo-deploy` from your laptop (GitHub keeps it encrypted).
3. **Server `.env`**: if the app uses another host port than 8000, set `MEMO_PORT=8001` (or whichever) in `~/notes-server/.env`.
4. Run it once by hand: **Actions → Deploy server → Run workflow**.

Optional: Settings → Environments → `production` → add yourself as a required reviewer to approve each deploy.

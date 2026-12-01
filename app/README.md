# Memo — Android app for the AI pendant

Naya design dashboard jaisa hi hai (purple, bade buttons, saaf Hinglish).

| Tab | Kya karta hai |
|---|---|
| 🏠 **Home** | AI insights, "Record a meeting", Ask, Add a note, haal ki meetings |
| 🎙️ **Record** | **Phone se:** isi phone ke mic se record (screen band ho tab bhi chalta hai). **Pendant se:** pendant jodo, START/STOP, sync |
| 📋 **Meetings** | Search, All / My meetings / Shared, har meeting mein recording suno, notes, Share, Delete |
| ✨ **Ask AI** | Meetings ke baare mein sawaal; kisi ek meeting ke baare mein bhi |
| ✅ **To-do** | Bada gola dabao = kaam ho gaya, due date par 9 baje reminder |

Upar right mein photo = Settings (account, pendant, background sync, madad).

**Background:**
- Phone recording: Android "Recording audio" notification dikhata hai; app band karne/screen lock karne par bhi recording chalti rehti hai.
- Pendant sync: Record → Pendant se → "Background mein apne aap sync" on karo. Har 3 minute mein pendant check hota hai, nayi recordings phone par aati hain, server par jaati hain, aur pendant se delete hoti hain (phone ke paas poori file aane ke baad hi).
- Internet na ho to recording phone mein safe rehti hai aur baad mein apne aap upload hoti hai.

Pendant ke liye naya firmware chahiye (`firmware/README.md`). Pehli baar jodne par phone pendant ka PIN maangega.

## APK banana (laptop par, ek baar)

Android Studio ki zaroorat nahi. Expo ki free cloud service (EAS) APK bana degi.

1. **Node.js** install karo (nodejs.org se LTS version).
2. **expo.dev** par free account banao.
3. Zip extract karo, folder mein terminal kholo:
   ```bash
   npm install
   npx eas-cli login
   npx eas-cli build -p android --profile preview
   ```
4. Pehli baar kuch sawaal poochega (project banana, keystore). Sab mein **Yes / Enter** dabao.
5. 10–20 minute mein build hoga aur ek **link + QR code** milega. Phone se kholo aur APK install karo. Phone "unknown app" ki permission maange to allow karo.

## Pehli baar app kholne par

1. Settings khulegi. Server pehle se `https://memo.zealcoder.in` hai.
2. **Sign in with Google** → apna allowed Gmail chuno. "✓ ... se sign in ho gaya" aana chahiye.
   - `DEVELOPER_ERROR` / "Google setup adhoora hai" = Google Cloud mein Android client ka package ya SHA-1 galat hai.
   - "not allowed" = email server ke `ALLOWED_EMAILS` mein nahi hai.
3. Device tab → **Scan karo**. XIAO list mein aaye to tap karo.
4. **Start recording** → baat karo → **Stop & save**.
5. Kuch minute baad Meetings tab mein notes aayenge.

**Zaroori:** agar Omi app bhi phone mein hai to use band kar do, ya phone ke Bluetooth settings mein XIAO ko "forget" kar do. Ek waqt mein device sirf ek app se judta hai.

## Abhi ki limitations

- Real phone par abhi test nahi hua hai; pehle test mein chhote bugs aa sakte hain. Screenshot bhejna, theek kar denge.
- Phone ki "battery optimization" kuch phones (Xiaomi, Oppo, Vivo) par background sync rok deti hai: Settings → Apps → Memo → Battery → "No restrictions".
- Phone recording ek hi file mein hoti hai (lagbhag 14 MB per ghanta).

## Code kahan hai

```
App.tsx                  tabs + navigation
src/pendant.ts           pendant Bluetooth protocol + sync
src/phoneRecorder.tsx    phone mic recording (background)
src/background.ts        background sync service
src/uploads.ts           upload queue (offline safe)
src/ui.tsx, icons.tsx    design system
src/api.ts               server API + settings + login headers
src/auth.ts              Google sign-in
src/sync.ts              dashboard AI settings sync (debounced)
src/reminders.ts         task reminders
src/screens/*.tsx        har tab ki screen
```

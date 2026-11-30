# Memo pendant firmware

Firmware for the **Seeed XIAO nRF52840 Sense**. It replaces the Omi firmware: the pendant records to its own microSD card, one button starts and stops it, and it switches itself off when idle.

| Folder | What |
|---|---|
| `memo-pendant/` | Arduino sketch (`memo-pendant.ino`), settings (`config.h`), audio encoder (`adpcm_wav.h`) |
| `test/` | PC test for the audio encoder (`./test/run.sh`, needs gcc + ffmpeg) |
| `tools/build_check.py` | Compiles the sketch without the Arduino IDE (used to check it builds) |

> **Status:** compiles cleanly (flash 147 KB of 792 KB, RAM 117 KB). The audio file format is checked on a PC with ffmpeg. **Not yet tested on the real board**: the SD socket and button haven't arrived. See "First test" below.

---

## Kya karta hai

| Action | Result |
|---|---|
| Button **ek baar dabao** | Recording shuru. Dobara dabao: recording band + save |
| Button **3 second dabaye rakho** | Pendant band (deep sleep, bahut kam battery) |
| Band pendant ka button dabao | Pendant on **aur recording shuru**, ek hi press mein |
| 30 minute kuch na ho | Apne aap band (charging ya phone connected ho to nahi) |
| Battery bahut kam (3.45 V) | Recording save karke band |

Recording: `/MEMO/REC00001.WAV`, `REC00002.WAV`… 16 kHz mono, IMA-ADPCM (lagbhag **29 MB per ghanta**, 64 GB card mein 2000+ ghante). Har 30 minute mein nayi file bina gap ke. Har 15 second mein file save hoti rehti hai, to battery achanak khatam ho jaaye tab bhi pichhli recording bachi rahegi.

### LED

| LED | Matlab |
|---|---|
| Green blink har 5 s | On hai, ruka hua |
| Red blink har 3 s | Recording chal rahi hai |
| 2 quick green | Recording shuru |
| Lamba green | Recording save ho gayi |
| Blue blink | Phone se juda hai |
| Red 5 baar tez | SD card problem (card nahi laga, ya bhar gaya) |
| Red 3 baar, phir andhera | Band ho raha hai |
| Red 2 baar | Battery kam |

---

## Wiring

```
microSD socket          XIAO nRF52840 Sense
  VCC (3.3 V) --------- 3V3
  GND ----------------- GND
  CS ------------------ D2
  SCK (CLK) ----------- D8
  MISO (DO / DAT0) ---- D9
  MOSI (DI / CMD) ----- D10

Tactile switch: one leg -> D1, other leg -> GND   (no resistor needed, internal pull-up)
Battery: + -> BAT+ pad, - -> BAT- pad (under the board)
```

A bare push-push socket has no level shifter or resistors; at 3.3 V that is fine. If the card is not detected, add 10 kΩ pull-ups from CS, MISO and MOSI to 3V3 and try `SD_SPI_MHZ 8` in `config.h`.

Different pins? Change `BUTTON_PIN` / `SD_CS_PIN` in `config.h`. SCK/MISO/MOSI must stay on D8/D9/D10.

---

## Flash karna (Arduino IDE)

1. Arduino IDE 2 → **File → Preferences → Additional boards manager URLs** mein ye daalo:
   `https://files.seeedstudio.com/arduino/package_seeeduino_boards_index.json`
2. **Boards Manager** → "seeed nrf52" → **Seeed nRF52 Boards** install karo (mbed wala **nahi**).
3. **Tools → Board → Seeed nRF52 Boards → Seeed XIAO nRF52840 Sense**.
4. `memo-pendant/memo-pendant.ino` kholo. **`config.h` mein `PAIRING_PIN` badlo** (6 digit). Ye PIN phone ek baar maangega.
5. XIAO ko USB se jodo, port chuno, **Upload** dabao.
6. **Tools → Serial Monitor** (115200) kholo. Kuch aisa dikhega: `Memo pendant v1  sd=1 files=0 free=59000MB battery=4012mV`

Upload fail ho to: reset button **do baar jaldi** dabao (board bootloader mode mein chala jayega), phir se Upload.

**Omi firmware hat jayega**, Omi app ab kaam nahi karega. Wapas Omi chahiye to Omi wali `.uf2` dobara daal do.

Arduino ke bina: GitHub Actions / `tools/build_check.py` se bani `memo-pendant.uf2` bhi daal sakte ho (reset do baar → `XIAO-SENSE` drive → file copy). Ye tabhi chalega jab board par Bluetooth SoftDevice S140 7.3.0 ho. Seedha Arduino IDE se upload karna zyada safe hai.

---

## Recordings phone/laptop tak

- **Abhi:** SD card nikaalo → laptop → dashboard **Recordings → Drop an audio file** (WAV seedha chalti hai).
- **Agla step:** Memo phone app mein "Sync": Bluetooth se files download karke server par bhejna aur card se delete karna (protocol neeche).

---

## First test (jab socket + switch aa jaayein)

1. Card ko laptop par check karo (FAT32 ya exFAT dono chalenge).
2. Wiring karo, Serial Monitor mein `sd=1` dikhe.
3. Button dabao → 2 green → 1 minute bolo → button → lamba green.
4. Card laptop mein: `MEMO/REC00001.WAV` VLC mein chalao. Awaaz saaf hai? Bahut dheemi ho to `MIC_GAIN` badhao (`0x40`), fat rahi ho to ghatao (`0x30`).
5. Serial Monitor mein `dropped 0` aana chahiye. 0 se zyada = card slow hai (Class 10 / A1 card lo).
6. 3 s dabake band karo → ek press → recording turant shuru honi chahiye.
7. Battery: 1 ghanta record karke Serial mein mV dekho, isse battery life ka andaaza milega.

---

## Bluetooth protocol (for the phone app)

Advertises as **Memo** with service `6d656d6f-0001-4a2b-9c1e-5f2d7a3b8c40`. All characteristics need an encrypted, MITM-protected link: the phone pairs once with `PAIRING_PIN`. Standard Battery Service (0x180F) is also present. All numbers little-endian.

| Characteristic | UUID | Props |
|---|---|---|
| Control | `6d656d6f-0002-4a2b-9c1e-5f2d7a3b8c40` | write, write without response (≤16 bytes) |
| Data | `6d656d6f-0003-4a2b-9c1e-5f2d7a3b8c40` | notify (≤244 bytes) |
| Status | `6d656d6f-0004-4a2b-9c1e-5f2d7a3b8c40` | read, notify every 2 s while connected (20 bytes) |

**Status (20 bytes):** `ver u8, flags u8 (1 recording, 2 sd ok, 4 clock set, 8 charging, 16 usb power), battery % u8, mic gain u8, file count u16, battery mV u16, free MB u32, recording seconds u32, current file id u32`

**Commands (Control) → replies (Data):**

| Command | Bytes | Reply |
|---|---|---|
| Set clock | `01 epoch:u32` | status notify. Send on every connect: files get real start times |
| Start / stop recording | `02` / `03` | status notify |
| Mic gain (while recording) | `04 gain:u8` (0x00–0x50) | none |
| Status now | `05` | status notify |
| List files | `10` | one `10 id:u32 size:u32 start_epoch:u32 samples:u32 flags:u8 recording:u8` per file, then `11 count:u16` |
| Read file | `20 id:u32 offset:u32` | many `21 offset:u32 bytes…`, then `22 id:u32 size:u32`. Resume with a later offset |
| Cancel read | `23` | none |
| Delete file | `30 id:u32` | `30 id:u32 ok:u8` |
| Error | – | `7F op:u8 code:u8` (READ code 2 = file is still recording) |

`start_epoch` is 0 when the clock was not set since the pendant last switched on; then use the time the phone downloads it. WAV files are complete and playable as stored; the header holds sample count, start time (`memo` chunk) and battery mV.

Speed: with 2M PHY + 247 MTU roughly 50–100 KB/s, so an hour (29 MB) takes about 5–10 minutes.

---

## Known limits

- The SD card stays powered when the pendant is "off" (no switch on its supply). Most cards draw well under 1 mA idle, but check with a meter; a cheap card can drain the 150 mAh battery in a week or two.
- The clock resets when the pendant switches off; the phone sets it again on the next connect.
- No live streaming to the phone (the Omi-style live mode is gone). Recording is always to the card.

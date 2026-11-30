// Memo pendant firmware for Seeed XIAO nRF52840 Sense
// Board package: "Seeed nRF52 Boards" (NOT the mbed one) -> board "Seeed XIAO nRF52840 Sense"
//
// What it does
//   * Short press  : start / stop recording to the microSD card
//   * Long press 3s: switch off (deep sleep, a few microamps). Press again: switches on AND starts recording
//   * Records 16 kHz mono IMA-ADPCM WAV files (~29 MB per hour) to /MEMO/REC00001.WAV ...
//   * Auto-off after AUTO_OFF_MINUTES idle (not while charging or connected to the phone)
//   * Bluetooth "Memo" service (PIN-protected) so the phone app can list, download and delete files,
//     set the clock and start/stop recording. Protocol: see firmware/README.md
//
// LED (short blinks, to save battery)
//   green blink every 5 s ........ on, idle          red blink every 3 s ....... recording
//   2 quick green ................ recording started  long green ................ saved
//   blue blink ................... phone connected     fast red x5 ............... SD card problem
//   red x3 then dark ............. switching off       red double blink .......... battery low
#include <Arduino.h>
#include <Adafruit_TinyUSB.h>
#include <bluefruit.h>
#include <PDM.h>
#include <SPI.h>
#include <SdFat.h>
#include "adpcm_wav.h"
#include "config.h"

#define FW_VERSION 1

// ===================================================================================== state
enum State { IDLE, RECORDING };
static State state = IDLE;

SdFs sd;  // FAT32 and exFAT, so a new 64 GB card works without reformatting
static bool sdOk = false;
static FsFile recFile;
static uint32_t recId = 0, recBlocks = 0, recSamples = 0, recStartMs = 0, lastHeaderMs = 0, nextFileId = 1;
static uint32_t freeMb = 0, fileCount = 0;

static uint32_t epochBase = 0;   // epoch seconds at millis()==0, 0 = clock not set yet
static uint16_t batteryMv = 0;
static uint8_t batteryPct = 0;
static bool charging = false, usbPower = false;
static uint32_t lastActivityMs = 0;
static volatile bool phoneConnected = false;
static bool bleReady = false;
static uint32_t droppedSamples = 0;
void blebas_update();

// ===================================================================================== LED (active LOW)
static void led(bool r, bool g, bool b) {
  digitalWrite(LED_RED, r ? LOW : HIGH);
  digitalWrite(LED_GREEN, g ? LOW : HIGH);
  digitalWrite(LED_BLUE, b ? LOW : HIGH);
}
static void flash(bool r, bool g, bool b, int times, int onMs, int offMs) {
  for (int i = 0; i < times; i++) {
    led(r, g, b);
    delay(onMs);
    led(false, false, false);
    if (i + 1 < times) delay(offMs);
  }
}

// ===================================================================================== clock + battery
static uint32_t nowEpoch() { return epochBase ? epochBase + millis() / 1000 : 0; }

static uint8_t lipoPercent(uint16_t mv) {
  static const uint16_t curve[][2] = {{4180, 100}, {4100, 90}, {4000, 80}, {3920, 70}, {3850, 60}, {3800, 50},
                                      {3750, 40}, {3720, 30}, {3690, 20}, {3620, 10}, {3500, 5}, {3300, 0}};
  if (mv >= curve[0][0]) return 100;
  for (unsigned i = 1; i < sizeof(curve) / sizeof(curve[0]); i++) {
    if (mv >= curve[i][0]) {
      uint32_t hi = curve[i - 1][0], lo = curve[i][0], phi = curve[i - 1][1], plo = curve[i][1];
      return plo + (uint32_t)(mv - lo) * (phi - plo) / (hi - lo);
    }
  }
  return 0;
}

static void readBattery() {
  // VBAT_ENABLE stays LOW all the time: Seeed warns that HIGH can push P0.31 to 3.6 V.
  analogReference(AR_INTERNAL_2_4);
  analogReadResolution(12);
  uint32_t sum = 0;
  for (int i = 0; i < 8; i++) sum += analogRead(PIN_VBAT);
  // divider 1M / 510k: Vbat = Vpin * 1510 / 510
  batteryMv = (uint16_t)((sum / 8) * 2400UL / 4095UL * 1510UL / 510UL);
  batteryPct = lipoPercent(batteryMv);
  usbPower = (NRF_POWER->USBREGSTATUS & POWER_USBREGSTATUS_VBUSDETECT_Msk) != 0;
  charging = usbPower && nrf_gpio_pin_read(17) == 0;  // P0.17 = charger status, LOW while charging
  if (bleReady) blebas_update();
}

// ===================================================================================== audio capture
// The PDM interrupt copies samples into this ring; loop() encodes and writes them.
static const uint32_t RING = SAMPLE_RATE * RING_SECONDS;
static int16_t ring[RING];
static volatile uint32_t ringHead = 0, ringTail = 0;
static int16_t pdmTmp[1024];

static void onPdmData() {
  int bytes = PDM.available();
  if (bytes > (int)sizeof(pdmTmp)) bytes = sizeof(pdmTmp);
  PDM.read(pdmTmp, bytes);
  int n = bytes / 2;
  for (int i = 0; i < n; i++) {
    uint32_t next = (ringHead + 1) % RING;
    if (next == ringTail) { droppedSamples++; continue; }  // SD card too slow: drop rather than crash
    ring[ringHead] = pdmTmp[i];
    ringHead = next;
  }
}
static uint32_t ringCount() { uint32_t h = ringHead, t = ringTail; return (h + RING - t) % RING; }

static bool micStart() {
  ringHead = ringTail = 0;
  PDM.onReceive(onPdmData);
  PDM.setBufferSize(sizeof(pdmTmp));
  if (!PDM.begin(1, SAMPLE_RATE)) return false;
  PDM.setGain(MIC_GAIN);
  return true;
}
static void micStop() { PDM.end(); }

// simple high-pass (removes the mic's DC offset, which ADPCM handles badly)
static int32_t hpX = 0, hpY = 0;
static inline int16_t highPass(int16_t x) {
  int32_t y = x - hpX + ((hpY * 32604) >> 15);  // ~20 Hz at 16 kHz
  hpX = x;
  hpY = y;
  if (y > 32767) y = 32767;
  if (y < -32768) y = -32768;
  return (int16_t)y;
}

// ===================================================================================== SD card
static void fileName(uint32_t id, char *out) { sprintf(out, REC_DIR "/REC%05lu.WAV", (unsigned long)id); }

static bool parseId(const char *name, uint32_t *id) {
  if (strncasecmp(name, "REC", 3) != 0 || strlen(name) != 12 || strcasecmp(name + 8, ".WAV") != 0) return false;
  uint32_t v = 0;
  for (int i = 3; i < 8; i++) {
    if (name[i] < '0' || name[i] > '9') return false;
    v = v * 10 + (name[i] - '0');
  }
  *id = v;
  return true;
}

static void scanCard() {
  fileCount = 0;
  FsFile dir = sd.open(REC_DIR);
  FsFile f;
  char name[32];
  while (dir && f.openNext(&dir, O_RDONLY)) {
    f.getName(name, sizeof(name));
    uint32_t id;
    if (!f.isDir() && parseId(name, &id)) {
      fileCount++;
      if (id >= nextFileId) nextFileId = id + 1;
    }
    f.close();
  }
  dir.close();
}

static bool sdBegin() {
  sdOk = sd.begin(SdSpiConfig(SD_CS_PIN, DEDICATED_SPI, SD_SCK_MHZ(SD_SPI_MHZ)));
  if (!sdOk) return false;
  if (!sd.exists(REC_DIR)) sd.mkdir(REC_DIR);
  scanCard();
  // free space: counting clusters is slow on big cards, so do it once and track it afterwards
  freeMb = (uint32_t)((uint64_t)sd.vol()->freeClusterCount() * sd.vol()->bytesPerCluster() / (1024UL * 1024UL));
  return true;
}

static void writeHeader(bool final) {
  uint8_t h[WAV_HEADER_BYTES];
  uint32_t flags = (epochBase ? 1 : 0) | (droppedSamples ? 2 : 0);
  uint32_t startEpoch = epochBase ? epochBase + recStartMs / 1000 : 0;
  wav_build_header(h, SAMPLE_RATE, recBlocks * ADPCM_BLOCK_BYTES, recSamples, startEpoch, flags, batteryMv);
  uint32_t pos = recFile.curPosition();
  recFile.seekSet(0);
  recFile.write(h, sizeof(h));
  recFile.seekSet(pos);
  recFile.sync();
  (void)final;
}

// ===================================================================================== recording
static adpcm_state_t adpcm;
static int16_t blockPcm[ADPCM_SAMPLES_PER_BLOCK];
static uint8_t outBuf[ADPCM_BLOCK_BYTES * 16];  // write 4 KB at a time
static uint32_t outLen = 0;
static uint32_t lastRecBlink = 0;

static bool openNewFile() {
  char path[32];
  recId = nextFileId++;
  fileName(recId, path);
  recFile = sd.open(path, O_RDWR | O_CREAT | O_TRUNC);
  if (!recFile) return false;
  recBlocks = recSamples = 0;
  outLen = 0;
  adpcm.predictor = 0;
  adpcm.index = 0;
  recStartMs = lastHeaderMs = millis();
  writeHeader(false);
  recFile.seekSet(WAV_HEADER_BYTES);
  fileCount++;
  return true;
}

static void flushOut() {
  if (!outLen) return;
  if (recFile.write(outBuf, outLen) != outLen) {
    sdOk = false;  // card full / removed
  }
  outLen = 0;
}

static void closeFile() {
  flushOut();
  writeHeader(true);
  recFile.close();
  uint32_t mb = (recBlocks * ADPCM_BLOCK_BYTES) / (1024UL * 1024UL);
  freeMb = freeMb > mb ? freeMb - mb : 0;
}

static void encodeBlocks(bool drainAll) {
  while (ringCount() >= ADPCM_SAMPLES_PER_BLOCK || (drainAll && ringCount() > 0)) {
    uint32_t n = min((uint32_t)ADPCM_SAMPLES_PER_BLOCK, ringCount());
    for (uint32_t i = 0; i < n; i++) {
      blockPcm[i] = highPass(ring[ringTail]);
      ringTail = (ringTail + 1) % RING;
    }
    for (uint32_t i = n; i < ADPCM_SAMPLES_PER_BLOCK; i++) blockPcm[i] = blockPcm[n ? n - 1 : 0];  // pad last block
    adpcm_encode_block(&adpcm, blockPcm, outBuf + outLen);
    outLen += ADPCM_BLOCK_BYTES;
    recBlocks++;
    recSamples += n;
    if (outLen == sizeof(outBuf)) flushOut();
  }
}

static void notifyStatus();

static bool startRecording() {
  if (state == RECORDING) return true;
  if (!sdOk && !sdBegin()) { flash(true, false, false, 5, 80, 80); return false; }
  if (freeMb < MIN_FREE_MB) { flash(true, false, false, 5, 80, 80); return false; }
  if (batteryMv && batteryMv < LOW_BATTERY_MV && !usbPower) { flash(true, false, false, 2, 120, 120); return false; }
  if (!openNewFile()) { sdOk = false; flash(true, false, false, 5, 80, 80); return false; }
  hpX = hpY = 0;
  droppedSamples = 0;
  if (!micStart()) { recFile.close(); flash(true, false, false, 5, 80, 80); return false; }
  state = RECORDING;
  flash(false, true, false, 2, 120, 120);
  Serial.printf("REC start #%lu\n", (unsigned long)recId);
  notifyStatus();
  return true;
}

static void stopRecording() {
  if (state != RECORDING) return;
  micStop();
  encodeBlocks(true);
  closeFile();
  state = IDLE;
  lastActivityMs = millis();
  led(false, true, false);
  delay(600);
  led(false, false, false);
  Serial.printf("REC stop #%lu: %lu s, dropped %lu\n", (unsigned long)recId, (unsigned long)(recSamples / SAMPLE_RATE),
                (unsigned long)droppedSamples);
  notifyStatus();
}

static void serviceRecording() {
  encodeBlocks(false);
  uint32_t now = millis();
  if (!sdOk) {  // card failed mid-recording: keep what we have
    micStop();
    recFile.close();
    state = IDLE;
    flash(true, false, false, 5, 80, 80);
    return;
  }
  if (now - lastHeaderMs > HEADER_SAVE_SECONDS * 1000UL) {
    flushOut();
    writeHeader(false);
    lastHeaderMs = now;
  }
  if (now - recStartMs > SPLIT_MINUTES * 60000UL) {  // seamless split: the mic keeps running
    closeFile();
    if (!openNewFile()) sdOk = false;
  }
  if (now - lastRecBlink > 3000) {
    lastRecBlink = now;
    led(true, false, false);
    delay(25);
    led(false, false, false);
  }
}

// ===================================================================================== power off
static void powerOff() {
  if (state == RECORDING) stopRecording();
  flash(true, false, false, 3, 150, 150);
  Bluefruit.Advertising.stop();
  if (phoneConnected) Bluefruit.disconnect(Bluefruit.connHandle());
  led(false, false, false);
  // wait for the button to be released, otherwise it would wake us up straight away
  while (digitalRead(BUTTON_PIN) == LOW) delay(10);
  delay(100);
  Serial.println("power off");
  Serial.flush();
  systemOff(BUTTON_PIN, LOW);  // wakes (= reboots) on the next press
}

// ===================================================================================== Bluetooth
// Service 6d656d6f-0001-4a2b-9c1e-5f2d7a3b8c40 ("memo"), little-endian byte order for Bluefruit
static const uint8_t UUID_SVC[16] = {0x40, 0x8c, 0x3b, 0x7a, 0x2d, 0x5f, 0x1e, 0x9c, 0x2b, 0x4a, 0x01, 0x00, 0x6f, 0x6d, 0x65, 0x6d};
static const uint8_t UUID_CTRL[16] = {0x40, 0x8c, 0x3b, 0x7a, 0x2d, 0x5f, 0x1e, 0x9c, 0x2b, 0x4a, 0x02, 0x00, 0x6f, 0x6d, 0x65, 0x6d};
static const uint8_t UUID_DATA[16] = {0x40, 0x8c, 0x3b, 0x7a, 0x2d, 0x5f, 0x1e, 0x9c, 0x2b, 0x4a, 0x03, 0x00, 0x6f, 0x6d, 0x65, 0x6d};
static const uint8_t UUID_STAT[16] = {0x40, 0x8c, 0x3b, 0x7a, 0x2d, 0x5f, 0x1e, 0x9c, 0x2b, 0x4a, 0x04, 0x00, 0x6f, 0x6d, 0x65, 0x6d};

BLEService memoSvc(UUID_SVC);
BLECharacteristic chCtrl(UUID_CTRL), chData(UUID_DATA), chStat(UUID_STAT);
BLEBas blebas;

enum Op : uint8_t {
  OP_SET_TIME = 0x01, OP_START = 0x02, OP_STOP = 0x03, OP_SET_GAIN = 0x04, OP_STATUS = 0x05,
  OP_LIST = 0x10, OP_LIST_ITEM = 0x10, OP_LIST_END = 0x11,
  OP_READ = 0x20, OP_CHUNK = 0x21, OP_READ_END = 0x22, OP_CANCEL = 0x23,
  OP_DELETE = 0x30, OP_ERROR = 0x7F
};

// commands arrive in the Bluetooth task; they are handled in loop() so only one task touches the SD card
static volatile bool cmdPending = false;
static uint8_t cmdBuf[16];
static uint16_t cmdLen = 0;

void blebas_update() { if (Bluefruit.connected()) blebas.notify(batteryPct); else blebas.write(batteryPct); }

static void onCtrlWrite(uint16_t, BLECharacteristic *, uint8_t *data, uint16_t len) {
  if (cmdPending || len == 0) return;  // one at a time; the app waits for each reply
  cmdLen = min((uint16_t)sizeof(cmdBuf), len);
  memcpy(cmdBuf, data, cmdLen);
  cmdPending = true;
}

static void onConnect(uint16_t conn_hdl) {
  phoneConnected = true;
  lastActivityMs = millis();
  BLEConnection *c = Bluefruit.Connection(conn_hdl);
  c->requestPHY();                 // 2M PHY when the phone supports it
  c->requestDataLengthUpdate();
  c->requestMtuExchange(247);
  c->requestConnectionParameter(12);  // 15 ms interval: fast file transfer
  Serial.println("phone connected");
}
static void onDisconnect(uint16_t, uint8_t) {
  phoneConnected = false;
  lastActivityMs = millis();
  Serial.println("phone disconnected");
}

static void sendData(const uint8_t *p, uint16_t n) {
  if (!Bluefruit.connected()) return;
  for (int tries = 0; tries < 20 && !chData.notify(p, n); tries++) delay(5);
}

static void notifyStatus() {
  // 20 bytes: ver, flags, battery%, gain, fileCount u16, battery mV u16, free MB u32, recording seconds u32, next id u32
  uint8_t s[20] = {0};
  uint8_t flags = (state == RECORDING ? 1 : 0) | (sdOk ? 2 : 0) | (epochBase ? 4 : 0) | (charging ? 8 : 0) | (usbPower ? 16 : 0);
  uint32_t recSec = state == RECORDING ? (millis() - recStartMs) / 1000 : 0;
  s[0] = FW_VERSION;
  s[1] = flags;
  s[2] = batteryPct;
  s[3] = MIC_GAIN;
  put_u16(s + 4, (uint16_t)fileCount);
  put_u16(s + 6, batteryMv);
  put_u32(s + 8, freeMb);
  put_u32(s + 12, recSec);
  put_u32(s + 16, state == RECORDING ? recId : 0);
  chStat.write(s, sizeof(s));
  if (Bluefruit.connected() && chStat.notifyEnabled()) chStat.notify(s, sizeof(s));
}

static void sendError(uint8_t op, uint8_t code) { uint8_t e[3] = {OP_ERROR, op, code}; sendData(e, 3); }

// ---- file transfer state machine (runs a little each loop, so recording never starves)
static FsFile txFile;
static bool txActive = false;
static uint32_t txId = 0, txOffset = 0, txSize = 0;

static void listFiles() {
  FsFile dir = sd.open(REC_DIR), f;
  char name[32];
  uint16_t count = 0;
  while (dir && f.openNext(&dir, O_RDONLY)) {
    f.getName(name, sizeof(name));
    uint32_t id;
    if (!f.isDir() && parseId(name, &id)) {
      uint8_t hdr[WAV_HEADER_BYTES] = {0};
      f.read(hdr, sizeof(hdr));
      // item: op, id u32, size u32, start_epoch u32, samples u32, flags u8, recording-now u8
      uint8_t p[19];
      p[0] = OP_LIST_ITEM;
      put_u32(p + 1, id);
      put_u32(p + 5, f.fileSize());
      put_u32(p + 9, get_u32(hdr + WAV_OFF_MEMO));
      put_u32(p + 13, get_u32(hdr + WAV_OFF_FACT_SAMPLES));
      p[17] = (uint8_t)get_u32(hdr + WAV_OFF_MEMO + 4);
      p[18] = (state == RECORDING && id == recId) ? 1 : 0;
      sendData(p, sizeof(p));
      count++;
      if (state == RECORDING) serviceRecording();
    }
    f.close();
  }
  dir.close();
  uint8_t end[3] = {OP_LIST_END, (uint8_t)(count & 0xFF), (uint8_t)(count >> 8)};
  sendData(end, 3);
}

static void startRead(uint32_t id, uint32_t offset) {
  if (txActive) txFile.close();
  txActive = false;
  if (state == RECORDING && id == recId) return sendError(OP_READ, 2);  // still being written
  char path[32];
  fileName(id, path);
  txFile = sd.open(path, O_RDONLY);
  if (!txFile) return sendError(OP_READ, 1);
  txSize = txFile.fileSize();
  txOffset = min(offset, txSize);
  txFile.seekSet(txOffset);
  txId = id;
  txActive = true;
}

static void serviceTransfer() {
  if (!txActive) return;
  if (!Bluefruit.connected()) { txFile.close(); txActive = false; return; }
  uint16_t payload = Bluefruit.Connection(Bluefruit.connHandle())->getMtu() - 3 - 5;
  if (payload > 239) payload = 239;
  uint8_t pkt[244];
  uint32_t t0 = millis();
  while (txOffset < txSize && millis() - t0 < 25) {  // ~25 ms per loop pass
    pkt[0] = OP_CHUNK;
    put_u32(pkt + 1, txOffset);
    int n = txFile.read(pkt + 5, payload);
    if (n <= 0) break;
    if (!chData.notify(pkt, 5 + n)) {  // TX queue full: rewind and try next pass
      txFile.seekSet(txOffset);
      break;
    }
    txOffset += n;
  }
  if (txOffset >= txSize) {
    uint8_t end[9] = {OP_READ_END};
    put_u32(end + 1, txId);
    put_u32(end + 5, txSize);
    sendData(end, 9);
    txFile.close();
    txActive = false;
  }
}

static void handleCommand() {
  if (!cmdPending) return;
  uint8_t c[16];
  uint16_t n = cmdLen;
  memcpy(c, cmdBuf, n);
  cmdPending = false;
  lastActivityMs = millis();
  switch (c[0]) {
    case OP_SET_TIME:
      if (n >= 5) epochBase = get_u32(c + 1) - millis() / 1000;
      notifyStatus();
      break;
    case OP_START: startRecording(); break;
    case OP_STOP: stopRecording(); break;
    case OP_SET_GAIN:
      if (n >= 2 && c[1] <= 0x50 && state == RECORDING) PDM.setGain(c[1]);
      break;
    case OP_STATUS: notifyStatus(); break;
    case OP_LIST:
      if (!sdOk) return sendError(OP_LIST, 1);
      listFiles();
      break;
    case OP_READ:
      if (!sdOk || n < 9) return sendError(OP_READ, 1);
      startRead(get_u32(c + 1), get_u32(c + 5));
      break;
    case OP_CANCEL:
      if (txActive) { txFile.close(); txActive = false; }
      break;
    case OP_DELETE: {
      if (!sdOk || n < 5) return sendError(OP_DELETE, 1);
      uint32_t id = get_u32(c + 1);
      char path[32];
      fileName(id, path);
      uint8_t r[6] = {OP_DELETE};
      put_u32(r + 1, id);
      bool busy = (state == RECORDING && id == recId) || (txActive && id == txId);
      r[5] = (!busy && sd.remove(path)) ? 1 : 0;
      if (r[5] && fileCount) fileCount--;
      sendData(r, 6);
      break;
    }
    default: sendError(c[0], 0xFF);
  }
}

static void bleBegin() {
  Bluefruit.configPrphBandwidth(BANDWIDTH_MAX);
  Bluefruit.begin();
  Bluefruit.setTxPower(4);
  Bluefruit.setName(DEVICE_NAME);
  Bluefruit.autoConnLed(false);
  Bluefruit.Security.setIOCaps(true, false, false);  // "display" capability -> static passkey
  Bluefruit.Security.setMITM(true);
  Bluefruit.Security.setPIN(PAIRING_PIN);
  Bluefruit.Periph.setConnectCallback(onConnect);
  Bluefruit.Periph.setDisconnectCallback(onDisconnect);

  memoSvc.begin();
  chCtrl.setProperties(CHR_PROPS_WRITE | CHR_PROPS_WRITE_WO_RESP);
  chCtrl.setPermission(SECMODE_ENC_WITH_MITM, SECMODE_ENC_WITH_MITM);
  chCtrl.setMaxLen(16);
  chCtrl.setWriteCallback(onCtrlWrite);
  chCtrl.begin();
  chData.setProperties(CHR_PROPS_NOTIFY);
  chData.setPermission(SECMODE_ENC_WITH_MITM, SECMODE_NO_ACCESS);
  chData.setMaxLen(244);
  chData.begin();
  chStat.setProperties(CHR_PROPS_READ | CHR_PROPS_NOTIFY);
  chStat.setPermission(SECMODE_ENC_WITH_MITM, SECMODE_NO_ACCESS);
  chStat.setFixedLen(20);
  chStat.begin();
  blebas.begin();

  Bluefruit.Advertising.addFlags(BLE_GAP_ADV_FLAGS_LE_ONLY_GENERAL_DISC_MODE);
  Bluefruit.Advertising.addTxPower();
  Bluefruit.Advertising.addService(memoSvc);
  Bluefruit.ScanResponse.addName();
  Bluefruit.Advertising.restartOnDisconnect(true);
  Bluefruit.Advertising.setInterval(160, 1600);  // 100 ms for 30 s, then 1 s (units of 0.625 ms)
  Bluefruit.Advertising.setFastTimeout(30);
  Bluefruit.Advertising.start(0);
  bleReady = true;
  blebas_update();
}

// ===================================================================================== button
static bool btnDown = false, longDone = false;
static uint32_t btnSince = 0;

static void serviceButton() {
  bool pressed = digitalRead(BUTTON_PIN) == LOW;
  uint32_t now = millis();
  if (pressed && !btnDown && now - btnSince > DEBOUNCE_MS) {
    btnDown = true;
    btnSince = now;
    longDone = false;
  } else if (pressed && btnDown && !longDone && now - btnSince > LONG_PRESS_MS) {
    longDone = true;
    powerOff();
  } else if (!pressed && btnDown && now - btnSince > DEBOUNCE_MS) {
    btnDown = false;
    btnSince = now;
    if (!longDone) {
      lastActivityMs = now;
      if (state == RECORDING) stopRecording(); else startRecording();
    }
  }
}

// ===================================================================================== setup / loop
void setup() {
  pinMode(VBAT_ENABLE, OUTPUT);
  digitalWrite(VBAT_ENABLE, LOW);  // keep the battery divider enabled (safe for P0.31)
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  pinMode(LED_RED, OUTPUT);
  pinMode(LED_GREEN, OUTPUT);
  pinMode(LED_BLUE, OUTPUT);
  led(false, false, false);
  nrf_gpio_cfg_input(17, NRF_GPIO_PIN_NOPULL);  // charger status
  Serial.begin(115200);

  bool wokeByButton = readResetReason() & POWER_RESETREAS_OFF_Msk;
  readBattery();
  bleBegin();
  sdBegin();
  Serial.printf("Memo pendant v%d  sd=%d files=%lu free=%luMB battery=%umV\n", FW_VERSION, sdOk,
                (unsigned long)fileCount, (unsigned long)freeMb, batteryMv);
  if (!sdOk) flash(true, false, false, 5, 80, 80);
  else flash(false, true, false, 1, 300, 0);
  lastActivityMs = millis();
  if (wokeByButton) startRecording();  // pressed while off: on + record in one press
}

static uint32_t lastBattery = 0, lastIdleBlink = 0, lastStatus = 0;

void loop() {
  uint32_t now = millis();
  serviceButton();
  handleCommand();
  if (state == RECORDING) serviceRecording();
  serviceTransfer();

  if (now - lastBattery > BATTERY_CHECK_SECONDS * 1000UL) {
    lastBattery = now;
    readBattery();
    if (batteryMv && batteryMv < LOW_BATTERY_MV && !usbPower) {
      flash(true, false, false, 2, 120, 120);
      powerOff();
    }
  }
  if (phoneConnected && now - lastStatus > 2000) {
    lastStatus = now;
    notifyStatus();
  }
  if (state == IDLE && now - lastIdleBlink > 5000) {
    lastIdleBlink = now;
    led(false, !phoneConnected, phoneConnected);
    delay(20);
    led(false, false, false);
  }
  if (AUTO_OFF_MINUTES && state == IDLE && !phoneConnected && !usbPower && !txActive &&
      now - lastActivityMs > AUTO_OFF_MINUTES * 60000UL) {
    powerOff();
  }
  // sleep a little between passes; the PDM interrupt keeps filling the ring while we wait
  delay(state == RECORDING || txActive ? 2 : 20);
}

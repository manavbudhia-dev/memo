// Memo pendant settings. Change these, then flash again.
#pragma once

// ---- Bluetooth pairing PIN --------------------------------------------------------------
// The phone asks for this 6-digit PIN once, the first time it pairs with the pendant.
// Without it nobody nearby can download your recordings. CHANGE IT before flashing.
#define PAIRING_PIN "246810"

#define DEVICE_NAME "Memo"

// ---- Wiring (XIAO pin names) ------------------------------------------------------------
#define BUTTON_PIN D1   // tactile switch between D1 and GND
#define SD_CS_PIN D2    // microSD socket: CS=D2, SCK=D8, MISO=D9, MOSI=D10, VCC=3V3, GND=GND
#define SD_SPI_MHZ 16

// ---- Audio ------------------------------------------------------------------------------
#define SAMPLE_RATE 16000
#define MIC_GAIN 0x38            // nRF PDM gain: 0x00=-20 dB, 0x28=0 dB, 0x50=+20 dB (0.5 dB steps)
#define RING_SECONDS 3           // RAM buffer that absorbs slow SD card writes
#define SPLIT_MINUTES 30         // start a new file every N minutes (keeps files small)
#define HEADER_SAVE_SECONDS 15   // how often the file header is updated (limits loss on power cut)

// ---- Button -----------------------------------------------------------------------------
#define LONG_PRESS_MS 3000       // hold this long to switch the pendant off
#define DEBOUNCE_MS 40

// ---- Power ------------------------------------------------------------------------------
#define AUTO_OFF_MINUTES 30      // idle + no phone + not charging -> switch off. 0 = never
#define LOW_BATTERY_MV 3450      // stop recording and switch off below this
#define BATTERY_CHECK_SECONDS 30

// ---- Storage ----------------------------------------------------------------------------
#define REC_DIR "/MEMO"
#define MIN_FREE_MB 50           // refuse to record when the card is this full

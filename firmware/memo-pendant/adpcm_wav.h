// IMA ADPCM (4-bit) encoder + WAV header helpers.
//
// Why ADPCM: 16 kHz mono PCM is 32 KB/s (115 MB per hour). IMA ADPCM is 4x smaller
// (about 8 KB/s, 29 MB per hour), cheap to encode on the nRF52840, quick to send over
// Bluetooth, and ffmpeg / Whisper read it directly (codec "adpcm_ima_wav").
//
// File layout: RIFF/WAVE, "fmt " (format 0x0011), "fact" (sample count), "memo"
// (our own 16-byte info chunk, ignored by players), then "data" made of 256-byte blocks.
// Each block = 4-byte header (first sample + step index) + 252 bytes = 505 samples.
//
// Plain C, no Arduino dependencies, so it is unit-tested on a PC (see ../test).
#pragma once
#include <stdint.h>
#include <string.h>

#define ADPCM_BLOCK_BYTES 256
#define ADPCM_SAMPLES_PER_BLOCK 505  // 1 + (256 - 4) * 2

static const int16_t ima_step_table[89] = {
    7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88,
    97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658,
    724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660,
    4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818,
    18500, 20350, 22385, 24623, 27086, 29794, 32767};
static const int8_t ima_index_table[16] = {-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8};

typedef struct {
  int32_t predictor;
  int32_t index;
} adpcm_state_t;

static inline uint8_t adpcm_encode_sample(adpcm_state_t *st, int16_t sample) {
  int32_t step = ima_step_table[st->index];
  int32_t diff = (int32_t)sample - st->predictor;
  uint8_t code = 0;
  if (diff < 0) {
    code = 8;
    diff = -diff;
  }
  int32_t delta = step >> 3;
  if (diff >= step) { code |= 4; diff -= step; delta += step; }
  step >>= 1;
  if (diff >= step) { code |= 2; diff -= step; delta += step; }
  step >>= 1;
  if (diff >= step) { code |= 1; delta += step; }
  st->predictor += (code & 8) ? -delta : delta;
  if (st->predictor > 32767) st->predictor = 32767;
  if (st->predictor < -32768) st->predictor = -32768;
  st->index += ima_index_table[code];
  if (st->index < 0) st->index = 0;
  if (st->index > 88) st->index = 88;
  return code;
}

// Encodes exactly ADPCM_SAMPLES_PER_BLOCK samples into one 256-byte block.
static inline void adpcm_encode_block(adpcm_state_t *st, const int16_t *pcm, uint8_t *out) {
  st->predictor = pcm[0];  // the block header carries the first sample exactly
  out[0] = (uint8_t)(pcm[0] & 0xFF);
  out[1] = (uint8_t)((pcm[0] >> 8) & 0xFF);
  out[2] = (uint8_t)st->index;
  out[3] = 0;
  const int16_t *s = pcm + 1;
  for (int i = 0; i < (ADPCM_BLOCK_BYTES - 4); i++) {
    uint8_t lo = adpcm_encode_sample(st, s[2 * i]);
    uint8_t hi = adpcm_encode_sample(st, s[2 * i + 1]);
    out[4 + i] = (uint8_t)(lo | (hi << 4));
  }
}

static inline void put_u16(uint8_t *p, uint16_t v) { p[0] = v & 0xFF; p[1] = v >> 8; }
static inline void put_u32(uint8_t *p, uint32_t v) { p[0] = v & 0xFF; p[1] = (v >> 8) & 0xFF; p[2] = (v >> 16) & 0xFF; p[3] = v >> 24; }
static inline uint32_t get_u32(const uint8_t *p) { return p[0] | (p[1] << 8) | (p[2] << 16) | ((uint32_t)p[3] << 24); }

// Header layout (fixed offsets, so sizes can be patched in place while recording):
//   0  "RIFF" size "WAVE"
//  12  "fmt " 20  { tag 0x11, ch 1, rate, byteRate, align 256, bits 4, cbSize 2, samplesPerBlock 505 }
//  40  "fact" 4   { total samples }
//  52  "memo" 16  { start_epoch, flags, battery_mv, reserved }
//  76  "JUNK" 12  { zeros }  (padding, so audio data starts at byte 104)
//  96  "data" size   (data starts at 104)
#define WAV_HEADER_BYTES 104
#define WAV_OFF_RIFF_SIZE 4
#define WAV_OFF_FACT_SAMPLES 48
#define WAV_OFF_MEMO 60
#define WAV_OFF_DATA_SIZE 100

static inline void wav_build_header(uint8_t *h, uint32_t sample_rate, uint32_t data_bytes, uint32_t samples,
                                    uint32_t start_epoch, uint32_t flags, uint32_t battery_mv) {
  memset(h, 0, WAV_HEADER_BYTES);
  memcpy(h + 0, "RIFF", 4);
  put_u32(h + 4, WAV_HEADER_BYTES - 8 + data_bytes);
  memcpy(h + 8, "WAVE", 4);
  memcpy(h + 12, "fmt ", 4);
  put_u32(h + 16, 20);
  put_u16(h + 20, 0x0011);  // IMA ADPCM
  put_u16(h + 22, 1);       // mono
  put_u32(h + 24, sample_rate);
  put_u32(h + 28, (sample_rate * ADPCM_BLOCK_BYTES + ADPCM_SAMPLES_PER_BLOCK / 2) / ADPCM_SAMPLES_PER_BLOCK);
  put_u16(h + 32, ADPCM_BLOCK_BYTES);
  put_u16(h + 34, 4);
  put_u16(h + 36, 2);
  put_u16(h + 38, ADPCM_SAMPLES_PER_BLOCK);
  memcpy(h + 40, "fact", 4);
  put_u32(h + 44, 4);
  put_u32(h + 48, samples);
  memcpy(h + 52, "memo", 4);
  put_u32(h + 56, 16);
  put_u32(h + 60, start_epoch);
  put_u32(h + 64, flags);
  put_u32(h + 68, battery_mv);
  put_u32(h + 72, 0);
  memcpy(h + 76, "JUNK", 4);
  put_u32(h + 80, 12);
  memcpy(h + 96, "data", 4);
  put_u32(h + 100, data_bytes);
}

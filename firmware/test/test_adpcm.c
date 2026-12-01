// Host test: encode a test signal with the firmware's encoder, write a WAV exactly like the
// firmware does (header first, patched at the end), then let ffmpeg decode it (run.sh).
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include "../memo-pendant/adpcm_wav.h"

int main(int argc, char **argv) {
  (void)argc;
  const int rate = 16000, seconds = 5;
  const int total = rate * seconds;
  int16_t *pcm = malloc(sizeof(int16_t) * total);
  srand(1);
  for (int i = 0; i < total; i++) {  // speech-like: two tones sweeping + quiet noise + a loud burst
    double t = (double)i / rate;
    double v = 0.35 * sin(2 * M_PI * (200 + 150 * t) * t) + 0.2 * sin(2 * M_PI * 1100 * t) + 0.02 * ((rand() % 2000) / 1000.0 - 1);
    if (t > 3 && t < 3.3) v *= 2.4;
    if (v > 0.99) v = 0.99;
    if (v < -0.99) v = -0.99;
    pcm[i] = (int16_t)(v * 32767);
  }
  FILE *f = fopen(argv[1], "wb");
  FILE *ref = fopen(argv[2], "wb");
  uint8_t hdr[WAV_HEADER_BYTES];
  wav_build_header(hdr, rate, 0, 0, 1764500000u, 1, 3900);
  fwrite(hdr, 1, sizeof hdr, f);
  adpcm_state_t st = {0, 0};
  uint8_t block[ADPCM_BLOCK_BYTES];
  uint32_t blocks = 0;
  for (int i = 0; i + ADPCM_SAMPLES_PER_BLOCK <= total; i += ADPCM_SAMPLES_PER_BLOCK) {
    adpcm_encode_block(&st, pcm + i, block);
    fwrite(block, 1, sizeof block, f);
    fwrite(pcm + i, 2, ADPCM_SAMPLES_PER_BLOCK, ref);
    blocks++;
  }
  uint32_t data = blocks * ADPCM_BLOCK_BYTES, samples = blocks * ADPCM_SAMPLES_PER_BLOCK;
  wav_build_header(hdr, rate, data, samples, 1764500000u, 1, 3900);
  fseek(f, 0, SEEK_SET);
  fwrite(hdr, 1, sizeof hdr, f);
  fclose(f);
  fclose(ref);
  printf("blocks=%u samples=%u bytes=%u\n", blocks, samples, (unsigned)(WAV_HEADER_BYTES + data));
  return 0;
}

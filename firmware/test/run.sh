#!/bin/sh
# Builds the host test, decodes its WAV with ffmpeg and checks the audio matches (SNR).
set -e
cd "$(dirname "$0")"
gcc -O2 -Wall -Wextra -o /tmp/test_adpcm test_adpcm.c -lm
/tmp/test_adpcm /tmp/memo_test.wav /tmp/memo_ref.raw
ffprobe -v error -show_entries stream=codec_name,sample_rate,channels,duration -of default=nw=1 /tmp/memo_test.wav
ffmpeg -v error -y -i /tmp/memo_test.wav -f s16le -ac 1 -ar 16000 /tmp/memo_dec.raw
python3 - <<'PY'
import array, math
ref = array.array("h", open("/tmp/memo_ref.raw", "rb").read())
dec = array.array("h", open("/tmp/memo_dec.raw", "rb").read())
assert len(ref) == len(dec), (len(ref), len(dec))
sig = sum(x * x for x in ref); err = sum((a - b) ** 2 for a, b in zip(ref, dec))
snr = 10 * math.log10(sig / max(err, 1))
print(f"samples={len(dec)}  SNR={snr:.1f} dB")
assert snr > 20, "ADPCM output does not match the input"
print("OK")
PY

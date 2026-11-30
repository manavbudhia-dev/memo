"""Convert raw Omi-device BLE audio (".omi" file written by the Android app) to WAV.

.omi file layout (written by the app):
    b"OMI1"                      4-byte magic
    codec                        1 byte  (Omi codec id: 0, 1, 10, 11, 20)
    then repeated records:
        length                   2 bytes, little-endian
        payload                  `length` bytes = one BLE notification
                                 (3-byte Omi header + audio data)

Omi codec ids (docs.omi.me/doc/developer/Protocol):
    0 = PCM 16 kHz, 1 = PCM 8 kHz, 10 = mu-law 16 kHz, 11 = mu-law 8 kHz, 20 = Opus 16 kHz
"""
import struct
import wave

HEADER = 3
RATES = {0: 16000, 1: 8000, 10: 16000, 11: 8000, 20: 16000}


def read_packets(path: str) -> tuple[int, list[bytes]]:
    with open(path, "rb") as f:
        data = f.read()
    if data[:4] != b"OMI1":
        raise ValueError("not an .omi recording")
    codec = data[4]
    pos, packets = 5, []
    while pos + 2 <= len(data):
        (n,) = struct.unpack_from("<H", data, pos)
        pos += 2
        if pos + n > len(data):
            break                       # truncated last record (e.g. app killed) - ignore
        packets.append(data[pos:pos + n])
        pos += n
    return codec, packets


def _mulaw_to_pcm16(b: bytes) -> bytes:
    out = bytearray()
    for u in b:
        u = ~u & 0xFF
        sign, exp, mant = u & 0x80, (u >> 4) & 0x07, u & 0x0F
        s = ((mant << 3) + 0x84) << exp
        s -= 0x84
        out += struct.pack("<h", -s if sign else s)
    return bytes(out)


def _decode_opus(packets: list[bytes]) -> bytes:
    import av  # bundled with faster-whisper; includes the Opus decoder

    ctx = av.CodecContext.create("libopus", "r")
    ctx.sample_rate = 16000
    ctx.layout = "mono"
    resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)
    pcm = bytearray()
    for p in packets:
        frame_bytes = p[HEADER:]
        if not frame_bytes:
            continue
        try:
            for frame in ctx.decode(av.Packet(frame_bytes)):
                for r in resampler.resample(frame):
                    pcm += bytes(r.planes[0])[: r.samples * 2]
        except av.error.FFmpegError:
            continue                    # skip a corrupt packet instead of failing the meeting
    return bytes(pcm)


def to_wav(src: str, dst: str) -> float:
    """Writes a 16-bit mono WAV. Returns duration in seconds."""
    codec, packets = read_packets(src)
    if codec not in RATES:
        raise ValueError(f"unsupported Omi codec {codec}")
    if codec == 20:
        pcm = _decode_opus(packets)
    elif codec in (0, 1):
        pcm = b"".join(p[HEADER:] for p in packets)
    else:
        pcm = _mulaw_to_pcm16(b"".join(p[HEADER:] for p in packets))
    rate = RATES[codec]
    with wave.open(dst, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return len(pcm) / 2 / rate

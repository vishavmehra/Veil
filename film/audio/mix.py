"""Mixes the narration (public/audio/vo/<id>.wav, placed at PLAN.json line frames) over the score (public/audio/music/score.wav),
ducking the score under speech, and writes public/audio/mix/veil-mix.wav at -14 LUFS integrated (measured on the stereo file) with peaks under -1 dBFS.
Sound effects stay in the Remotion composition (src/kit.tsx Sfx); scripts/master.mjs measures the final file again.
   python audio/mix.py"""
import json
import wave
from pathlib import Path

import numpy as np
import pyloudnorm as pyln
from scipy.signal import resample_poly

SR = 48000
FILM = Path(__file__).resolve().parent.parent
PUB = FILM / "public"
VO_LUFS, MUSIC_LUFS, MASTER_LUFS, DUCK_DB = -18.0, -27.0, -14.0, -11.0


def read(path):
    with wave.open(str(path), "rb") as w:
        sr, ch, n = w.getframerate(), w.getnchannels(), w.getnframes()
        x = np.frombuffer(w.readframes(n), "<i2").astype(np.float64) / 32768
    x = x.reshape(-1, ch).mean(1) if ch > 1 else x
    if sr != SR:
        g = np.gcd(sr, SR)
        x = resample_poly(x, SR // g, sr // g)
    return x


def smooth(env, att, rel):
    out = np.zeros_like(env)
    a, r = np.exp(-1 / (att * SR)), np.exp(-1 / (rel * SR))
    y = 0.0
    for i, v in enumerate(env[::48]):  # 1 ms steps, then held
        c = a if v > y else r ** 48
        y = c * y + (1 - c) * v
        out[i * 48:(i + 1) * 48] = y
    return out


def main():
    plan = json.loads((FILM / "plan" / "PLAN.json").read_text(encoding="utf-8"))
    fps = plan["meta"]["fps"]
    n = int((plan["meta"]["totalFrames"] / fps + 0.5) * SR)
    meter = pyln.Meter(SR)
    vo = np.zeros(n)
    for l in plan["lines"]:
        x = read(PUB / l["file"])
        s = int(l["from"] / fps * SR)
        k = min(len(x), n - s)
        vo[s:s + k] += x[:k]
    vo *= 10 ** ((VO_LUFS - meter.integrated_loudness(vo)) / 20)
    music = read(PUB / "audio" / "music" / "score.wav")
    music = np.pad(music, (0, max(0, n - len(music))))[:n]
    music *= 10 ** ((MUSIC_LUFS - meter.integrated_loudness(music)) / 20)
    speech = (np.abs(vo) > 10 ** (-45 / 20)).astype(float)
    duck = smooth(speech, 0.04, 0.45)
    music *= 10 ** (DUCK_DB * duck / 20)
    mix = vo + music
    mix *= 10 ** ((MASTER_LUFS - meter.integrated_loudness(np.stack([mix, mix], 1))) / 20)  # the file is stereo: both channels count
    peak = np.abs(mix).max()
    ceiling = 10 ** (-1.2 / 20)
    if peak > ceiling:  # soft knee above the ceiling instead of hard clipping
        over = np.abs(mix) > ceiling * 0.8
        mix[over] = np.sign(mix[over]) * (ceiling * 0.8 + (ceiling * 0.2) * np.tanh((np.abs(mix[over]) - ceiling * 0.8) / (ceiling * 0.2)))
    st = np.stack([mix, mix], 1)
    out = PUB / "audio" / "mix"
    out.mkdir(parents=True, exist_ok=True)
    with wave.open(str(out / "veil-mix.wav"), "wb") as w:
        w.setnchannels(2), w.setsampwidth(2), w.setframerate(SR)
        w.writeframes((np.clip(st, -1, 1) * 32767).astype("<i2").tobytes())
    print(f"veil-mix.wav {n / SR:.1f} s  integrated {meter.integrated_loudness(st):.1f} LUFS  peak {20 * np.log10(np.abs(mix).max()):.1f} dBFS")


if __name__ == "__main__":
    main()

"""Synthesized sound design for the Veil film (no samples, nothing to license; pattern from possessed-film/audio/sfx.py).
Quiet and exact: a tap, a tick, an air whoosh for act cards, a two-note glass chime when an answer crosses, a muted thud for a
refusal, a soft stamp for a verified step, a riser and a low impact for the title and the end.
Writes public/audio/sfx/<name>.wav (48 kHz stereo).   python audio/sfx.py"""
import wave
from pathlib import Path

import numpy as np
from scipy.signal import butter, sosfilt

SR = 48000
OUT = Path(__file__).resolve().parent.parent / "public" / "audio" / "sfx"
rng = np.random.default_rng(11)


def t(sec):
    return np.arange(int(sec * SR)) / SR


def filt(x, f, kind):
    return sosfilt(butter(2, f, btype=kind, fs=SR, output="sos"), x)


def norm(x, peak_db):
    return x / (np.abs(x).max() + 1e-9) * 10 ** (peak_db / 20)


def write(name, x, width_ms=0.0):
    OUT.mkdir(parents=True, exist_ok=True)
    d = int(width_ms * SR / 1000)
    r = np.concatenate([np.zeros(d), x])[: len(x)] if d else x
    st = np.stack([x, r], 1)
    with wave.open(str(OUT / f"{name}.wav"), "wb") as w:
        w.setnchannels(2), w.setsampwidth(2), w.setframerate(SR)
        w.writeframes((np.clip(st, -1, 1) * 32767).astype("<i2").tobytes())
    print(f"{name:<8} {len(x) / SR:.2f} s")


def tone(f, tt, decay, harm=(1.0, 0.0, 0.0)):
    return sum(a * np.sin(2 * np.pi * f * (k + 1) * tt) for k, a in enumerate(harm)) * np.exp(-tt * decay)


def tap():
    tt = t(0.08)
    return norm(tone(1700, tt, 90, (1, 0.3)) + 0.5 * filt(rng.standard_normal(len(tt)), [2500, 9000], "band") * np.exp(-tt * 500), -12)


def tick():
    tt = t(0.1)
    return norm(filt(rng.standard_normal(len(tt)), [1200, 5000], "band") * np.exp(-tt * 160) + tone(1320, tt, 60), -14)


def whoosh():
    tt = t(0.9)
    env = np.sin(np.pi * np.clip(tt / 0.9, 0, 1)) ** 2
    n = rng.standard_normal(len(tt))
    sweep = np.concatenate([filt(n[i:i + 4800], [300 + 4000 * i / len(n), 900 + 6000 * i / len(n)], "band") for i in range(0, len(n), 4800)])[: len(tt)]
    return norm(sweep * env, -16)


def cross():
    tt = t(1.6)
    a = tone(880.0, tt, 3.2, (1, 0.18, 0.05))
    b = np.concatenate([np.zeros(int(0.09 * SR)), tone(1318.5, tt, 3.0, (1, 0.15))])[: len(tt)]
    return norm(a + 0.8 * b, -13)


def refuse():
    tt = t(0.45)
    body = tone(92, tt, 11, (1, 0.35, 0.1)) + 0.4 * filt(rng.standard_normal(len(tt)), 400, "low") * np.exp(-tt * 30)
    return norm(body, -9)


def stamp():
    tt = t(0.6)
    knock = filt(rng.standard_normal(len(tt)), [180, 1400], "band") * np.exp(-tt * 45)
    return norm(knock + tone(146.8, tt, 9, (1, 0.25)) + 0.3 * tone(587.3, tt, 6), -11)


def riser():
    tt = t(2.2)
    f = 110 * 2 ** (tt / 2.2 * 2)
    ph = 2 * np.pi * np.cumsum(f) / SR
    x = (np.sin(ph) + 0.3 * np.sin(2 * ph)) * (tt / 2.2) ** 2 + 0.25 * filt(rng.standard_normal(len(tt)), 2000, "high") * (tt / 2.2) ** 3
    return norm(x, -16)


def impact():
    tt = t(3.5)
    f = 55 * np.exp(-tt * 0.6) + 30
    ph = 2 * np.pi * np.cumsum(f) / SR
    boom = np.sin(ph) * np.exp(-tt * 1.6)
    air = filt(rng.standard_normal(len(tt)), [200, 3000], "band") * np.exp(-tt * 3)
    bell = tone(293.7, tt, 1.2, (1, 0.2, 0.08)) + 0.6 * tone(440.0, tt, 1.4, (1, 0.15))
    return norm(boom + 0.25 * air + 0.22 * bell, -8)


if __name__ == "__main__":
    for fn, width in ((tap, 0), (tick, 0), (whoosh, 9), (cross, 6), (refuse, 0), (stamp, 0), (riser, 7), (impact, 5)):
        write(fn.__name__, fn(), width)

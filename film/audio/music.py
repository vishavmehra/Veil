"""The score, synthesized (no samples, nothing to license). One tempo grid for the whole film (88 bpm) and one key (D minor,
resolving to F), so moods change without the pulse jumping. Each mood in plan/PLAN.json `music` is a layer set:
  cold     low drone and a clock tick          intro   Dm9 pad swells
  main     pad and a soft plucked arpeggio      tense   lower pad, b2 colour, muted pulse
  quiet    pad alone                            build   arpeggio in sixteenths, filter opening
  resolve  brighter pad, quarter-note pluck     swell   full pad, arpeggio, low pulse
  end      one long Dm(add9) chord that resolves and fades
Sections crossfade over one second. Accents on PLAN `hits` (title, proof, act, end).
Writes public/audio/music/score.wav (48 kHz stereo).   python audio/music.py"""
import json
import wave
from pathlib import Path

import numpy as np
from scipy.signal import butter, sosfilt

SR = 48000
FILM = Path(__file__).resolve().parent.parent
OUT = FILM / "public" / "audio" / "music"
BPM = 88
BEAT = 60 / BPM
BAR = 4 * BEAT
rng = np.random.default_rng(3)

# Chords as MIDI notes. A progression is indexed by the global bar number, so every mood shares one grid.
CH = {
    "Dm9": [50, 57, 60, 64, 65], "Bbmaj7": [46, 53, 57, 62, 65], "F": [41, 53, 57, 60, 65], "C": [48, 55, 60, 64, 67],
    "Eb": [51, 58, 63, 67, 70], "Gm": [43, 55, 58, 62, 67], "Fadd9": [41, 53, 60, 65, 67],
}
PROG = {
    "cold": ["Dm9"], "intro": ["Dm9", "Bbmaj7"], "main": ["Dm9", "Bbmaj7", "F", "C"], "tense": ["Dm9", "Eb"],
    "quiet": ["Bbmaj7", "Gm"], "build": ["Dm9", "Bbmaj7", "F", "C"], "resolve": ["F", "C", "Dm9", "Bbmaj7"],
    "swell": ["Bbmaj7", "F", "C", "Dm9"], "end": ["Dm9"],
}
LEVEL = {"cold": 0.55, "intro": 0.8, "main": 0.7, "tense": 0.75, "quiet": 0.6, "build": 0.85, "resolve": 0.8, "swell": 0.95, "end": 0.9}


def hz(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def lp(x, f):
    return sosfilt(butter(2, f, btype="low", fs=SR, output="sos"), x)


def pad(notes, n, bright=1.0):
    tt = np.arange(n) / SR
    x = np.zeros(n)
    for m in notes:
        for det in (-0.07, 0.0, 0.06):
            f = hz(m) * 2 ** (det / 12)
            for k in range(1, 6):
                x += np.sin(2 * np.pi * f * k * tt + rng.uniform(0, 6.28)) / k ** (1.6 - 0.3 * bright)
    return lp(x, 900 + 1400 * bright) / (len(notes) * 9)


def pluck(m, n, decay=5.0):
    tt = np.arange(n) / SR
    f = hz(m)
    return (np.sin(2 * np.pi * f * tt) + 0.35 * np.sin(4 * np.pi * f * tt) + 0.1 * np.sin(6 * np.pi * f * tt)) * np.exp(-tt * decay) * np.minimum(1, tt * 400)


def section(mood, t0, t1):
    """Audio for one mood from t0 to t1 (seconds, absolute), aligned to the global bar grid."""
    n = int((t1 - t0) * SR)
    out = np.zeros(n)
    b0, b1 = int(t0 // BAR), int(np.ceil(t1 / BAR)) + 1
    prog = PROG[mood]
    for b in range(b0, b1):
        chord = CH[prog[b % len(prog)]]
        s = int((b * BAR - t0) * SR)
        L = int(BAR * SR) + int(0.6 * SR)
        seg = np.zeros(L)
        env = np.minimum(1, np.arange(L) / (0.5 * SR)) * np.minimum(1, (L - np.arange(L)) / (0.6 * SR))
        if mood != "end":
            bright = {"tense": 0.4, "cold": 0.2, "quiet": 0.6, "resolve": 1.2, "swell": 1.4, "build": 0.8 + 0.6 * ((b - b0) / max(1, b1 - b0))}.get(mood, 0.9)
            notes = [m - 12 for m in chord[:2]] + chord[1:] if mood in ("tense", "cold") else chord
            seg += pad(notes, L, bright) * env * (0.5 if mood == "cold" else 1.0)
        # arpeggios
        step = {"main": BEAT / 2, "build": BEAT / 4, "swell": BEAT / 2, "resolve": BEAT}.get(mood)
        if step:
            arp = chord[1:] + [chord[2] + 12]
            for i in range(int(BAR / step)):
                p = int(i * step * SR)
                m = arp[i % len(arp)] + (12 if mood == "build" and i % 8 >= 4 else 0)
                k = min(L - p, int(1.2 * SR))
                vel = 0.16 if i % 2 == 0 else 0.11
                seg[p:p + k] += vel * pluck(m, k, 6.5 if mood == "build" else 4.5)
        if mood in ("tense", "swell"):
            for i in range(8):
                p = int(i * BEAT / 2 * SR)
                k = min(L - p, int(0.25 * SR))
                seg[p:p + k] += 0.22 * pluck(chord[0] - 12, k, 18)
        if mood == "cold":
            for i in range(4):
                p = int(i * BEAT * SR)
                k = min(L - p, int(0.05 * SR))
                seg[p:p + k] += 0.05 * rng.standard_normal(k) * np.exp(-np.arange(k) / SR * 120)
        a, z = max(0, s), min(n, s + L)
        if z > a:
            out[a:z] += seg[a - s:z - s]
    if mood == "end":
        tt = np.arange(n) / SR
        chord = CH["Dm9"] + [69]
        fin = pad(chord, n, 1.0) * np.minimum(1, tt / 0.8) * np.exp(-np.maximum(0, tt - 2.0) * 0.45)
        out += 1.3 * fin + 0.25 * sum(pluck(m + 12, n, 0.8) for m in chord[1:4])
    return out * LEVEL[mood]


def main():
    plan = json.loads((FILM / "plan" / "PLAN.json").read_text(encoding="utf-8"))
    fps = plan["meta"]["fps"]
    total = plan["meta"]["totalFrames"] / fps + 1.0
    n = int(total * SR)
    mix = np.zeros(n)
    X = 1.0  # crossfade seconds
    for sec in plan["music"]:
        t0, t1 = sec["from"] / fps, sec["to"] / fps
        a0, a1 = max(0.0, t0 - X / 2), min(total, t1 + X / 2)
        x = section(sec["mood"], a0, a1)
        k = int(X * SR)
        ramp = np.ones(len(x))
        if t0 > 0:
            ramp[:k] = np.linspace(0, 1, k)
        if a1 < total - 0.01 and sec["mood"] != "end":
            ramp[-k:] = np.minimum(ramp[-k:], np.linspace(1, 0, k))
        s = int(a0 * SR)
        mix[s:s + len(x)] += (x * ramp)[: n - s]
    for h in plan["hits"]:  # a low swell into each hit
        at = int(h["at"] / fps * SR)
        k = int(1.4 * SR)
        a = max(0, at - k)
        sw = np.linspace(0, 1, at - a) ** 2 * 0.12
        mix[a:at] += sw * np.sin(2 * np.pi * hz(38) * np.arange(at - a) / SR)
    mix = mix / (np.abs(mix).max() + 1e-9) * 0.7
    st = np.stack([mix, np.concatenate([np.zeros(240), mix])[:n]], 1)  # 5 ms Haas width
    OUT.mkdir(parents=True, exist_ok=True)
    with wave.open(str(OUT / "score.wav"), "wb") as w:
        w.setnchannels(2), w.setsampwidth(2), w.setframerate(SR)
        w.writeframes((np.clip(st, -1, 1) * 32767).astype("<i2").tobytes())
    print(f"score.wav {total:.1f} s, {len(plan['music'])} sections")


if __name__ == "__main__":
    main()

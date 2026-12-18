"""Narration for the Veil film through edge-tts (free Microsoft neural voices, no key), with word timings.
Adapted from possessed-film/audio/tts.py.

  python audio/tts.py audition          N01 + N10 in four voices -> audio/auditions/<voice>.wav, stats to audio/auditions/stats.json
  python audio/tts.py render [voice] [--only=N11,N13]   every line (or only those; a line may set its own "rate") -> public/audio/vo/<id>.wav and audio/vo-lines.json (words with times)

Each line is decoded to 48 kHz mono, leading and trailing silence trimmed, long inner pauses tightened (word times shifted).
"""
import asyncio
import json
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

FILM = Path(__file__).resolve().parent.parent
AUDIO = FILM / "audio"
VO = FILM / "public" / "audio" / "vo"
SCRIPT = json.loads((FILM / "plan" / "script.json").read_text(encoding="utf-8"))
SR = 48000
VOICES = {  # voice -> (rate, pitch): calm, exact, a little slower than default
    "en-US-AndrewMultilingualNeural": ("+3%", "-2Hz"),
    "en-US-AvaMultilingualNeural": ("-4%", "+0Hz"),
    "en-US-BrianMultilingualNeural": ("-4%", "-2Hz"),
    "en-GB-OliverNeural": ("-6%", "-2Hz"),
}


async def edge(text, voice, rate=None):
    import edge_tts
    base, pitch = VOICES.get(voice, ("-4%", "+0Hz"))
    rate = rate or base
    for attempt in range(5):
        mp3, words = bytearray(), []
        try:
            async for c in edge_tts.Communicate(text, voice, rate=rate, pitch=pitch, boundary="WordBoundary").stream():
                if c["type"] == "audio":
                    mp3 += c["data"]
                elif c["type"] == "WordBoundary":
                    words.append({"text": c["text"], "start": c["offset"] / 1e7, "end": (c["offset"] + c["duration"]) / 1e7})
            if mp3:
                break
        except Exception as e:  # network hiccup
            print("retry", attempt, e)
            await asyncio.sleep(2 + attempt)
    if not mp3:
        raise RuntimeError(f"edge-tts gave no audio for {voice}: {text[:40]}")
    pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", "pipe:0", "-f", "s16le", "-ac", "1", "-ar", str(SR), "pipe:1"],
                         input=bytes(mp3), capture_output=True, check=True).stdout
    return np.frombuffer(pcm, "<i2").astype(np.float32) / 32768.0, words


def trim(x, words, pad=0.05, floor_db=-48.0):
    win = int(0.01 * SR)
    n = len(x) // win
    db = 20 * np.log10(np.sqrt((x[: n * win].reshape(n, win) ** 2).mean(1)) + 1e-9)
    on = np.where(db > floor_db)[0]
    a, b = max(0, on[0] * win - int(pad * SR)), min(len(x), (on[-1] + 1) * win + int(pad * SR))
    s = a / SR
    return x[a:b], [{**w, "start": round(max(0, w["start"] - s), 3), "end": round(max(0, w["end"] - s), 3)} for w in words]


def tighten(x, words, max_gap=0.5, keep=0.42, floor_db=-42.0):
    """Shorten silences between words that run longer than max_gap to `keep` seconds (word times shifted to match)."""
    win = int(0.01 * SR)
    n = len(x) // win
    quiet = 20 * np.log10(np.sqrt((x[: n * win].reshape(n, win) ** 2).mean(1)) + 1e-9) < floor_db
    cuts, i = [], 0
    while i < n:
        if quiet[i]:
            j = i
            while j < n and quiet[j]:
                j += 1
            if i > 0 and j < n and (j - i) * 0.01 > max_gap:
                cuts.append((i * 0.01, j * 0.01))
            i = j
        else:
            i += 1
    rm = [(a + keep / 2, b - keep / 2) for a, b in cuts]
    out, last = [], 0
    for ra, rb in rm:
        out.append(x[last:int(ra * SR)])
        last = int(rb * SR)
    out.append(x[last:])
    shift = lambda t: t - sum(rb - ra for ra, rb in rm if rb <= t + 1e-6)
    return np.concatenate(out), [{**w, "start": round(shift(w["start"]), 3), "end": round(shift(w["end"]), 3)} for w in words]


def write(path, x):
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(SR)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())


def stats(x):
    peak = float(np.abs(x).max())
    rms = float(np.sqrt((x ** 2).mean()))
    return {"peakDb": round(20 * np.log10(peak + 1e-9), 2), "rmsDb": round(20 * np.log10(rms + 1e-9), 2)}


def audition():
    lines = {l["id"]: l for l in SCRIPT["lines"]}
    out = {}
    for voice in VOICES:
        xs, info = [], []
        for lid in ["N01", "N10"]:
            x, words = asyncio.run(edge(lines[lid]["text"], voice))
            x, words = trim(x, words)
            xs += [x, np.zeros(int(0.5 * SR), np.float32)]
            sec = len(x) / SR
            info.append({"line": lid, "seconds": round(sec, 2), "wpm": round(len(words) / sec * 60), **stats(x)})
            print(voice, lid, info[-1])
        write(AUDIO / "auditions" / f"{voice}.wav", np.concatenate(xs))
        out[voice] = info
    (AUDIO / "auditions" / "stats.json").write_text(json.dumps(out, indent=1), encoding="utf-8")


def render(voice, only=None):
    """Renders every line, or only the ids in `only` (the others are kept from audio/vo-lines.json)."""
    old = {}
    if only and (AUDIO / "vo-lines.json").exists():
        old = {r["id"]: r for r in json.loads((AUDIO / "vo-lines.json").read_text(encoding="utf-8"))["lines"]}
    rows, total = [], 0.0
    for line in SCRIPT["lines"]:
        if only and line["id"] not in only and line["id"] in old and old[line["id"]]["text"] == line["text"]:
            rows.append(old[line["id"]])
            total += old[line["id"]]["seconds"]
            continue
        x, words = asyncio.run(edge(line["text"], voice, line.get("rate")))
        x, words = trim(x, words)
        x, words = tighten(x, words)
        write(VO / f"{line['id']}.wav", x)
        sec = len(x) / SR
        total += sec
        rows.append({"id": line["id"], "shot": line["shot"], "text": line["text"], "seconds": round(sec, 3),
                     "wpm": round(len(words) / sec * 60), "words": words})
        print(f"{line['id']:<5} {sec:5.2f} s {rows[-1]['wpm']} wpm  {line['text'][:60]}")
    rate, pitch = VOICES.get(voice, ("-4%", "+0Hz"))
    (AUDIO / "vo-lines.json").write_text(json.dumps({"engine": "edge-tts", "voice": voice, "rate": rate, "pitch": pitch, "sampleRate": SR,
                                                      "totalSeconds": round(total, 2), "lines": rows}, indent=1), encoding="utf-8")
    print(f"total {total:.1f} s")


if __name__ == "__main__":
    if sys.argv[1] == "audition":
        audition()
    else:
        args = [a for a in sys.argv[2:] if not a.startswith("--only=")]
        only = next((a.split("=", 1)[1].split(",") for a in sys.argv[2:] if a.startswith("--only=")), None)
        render(args[0] if args else SCRIPT["voice"], only)

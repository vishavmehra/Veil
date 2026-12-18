"""Builds plan/PLAN.json, the single source of truth for every frame number in the film, from plan/timeline.json (shots),
plan/script.json (narration), audio/vo-lines.json (rendered narration with word timings), plan/live.json (which live
slots exist) and plan/edits.json (in-points, speed and crop for each captured clip). Adapted from possessed-film.

  python audio/plan.py            writes plan/PLAN.json and prints the running order
  python audio/plan.py --all      every conditional shot and line kept, whatever live.json says
  python audio/plan.py --none     every conditional beat dropped (its fallback kept); TWO_SITES stays as live.json says
A shot with `pair` lasts as long as the longer of itself and its pair, so the cut is the same length either way.
"""
import json
import re
import sys
from pathlib import Path

FILM = Path(__file__).resolve().parent.parent
PLAN_DIR = FILM / "plan"
CAP = FILM / "public" / "captures"
FPS, W, H = 30, 1920, 1080
MAX_CUE = 72
LIMIT_SECONDS = 300  # the rules: under five minutes


def load(name, default=None):
    p = PLAN_DIR / name
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else default


def split_text(text):
    parts = [p for p in re.split(r"(?<=[.?!:])\s+", text.strip()) if p]
    out = []
    for p in parts:
        if out and len(out[-1]) + len(p) + 1 <= MAX_CUE and (len(p) < 28 or len(out[-1]) < 28):
            out[-1] += " " + p
        else:
            out.append(p)
    final = []
    for p in out:  # a sentence longer than one caption splits at a comma near its middle, else at a space
        while len(p) > MAX_CUE:
            cands = [m.end() for m in re.finditer(r",\s", p)] or [m.end() for m in re.finditer(r"\s", p)]
            k = min(cands, key=lambda c: abs(c - len(p) / 2))
            final.append(p[:k].strip())
            p = p[k:].strip()
        final.append(p)
    return final


def vo_cues(line, f0):
    """Caption cues from word timings: each piece starts on its first word and ends on its last."""
    words = line["words"]
    pieces = split_text(line["text"])
    cues, wi = [], 0
    for p in pieces:
        n = len(re.findall(r"[\w'’]+", p))
        ws = words[wi: wi + max(1, n)] or words[-1:]
        wi += n
        cues.append({"from": f0 + round(ws[0]["start"] * FPS), "to": f0 + round(ws[-1]["end"] * FPS), "text": p})
    for a, b in zip(cues, cues[1:]):
        a["to"] = min(a["to"] + 6, b["from"])
    cues[-1]["to"] = f0 + round(line["seconds"] * FPS)
    return cues


def as_list(v):
    return v if isinstance(v, list) else [v]


def keep(item, flags):
    """`if: X` keeps it only when X is true; `unless: X` (or a list) only when X (every flag listed) is false."""
    if "if" in item and not flags.get(item["if"], False):
        return False
    if "unless" in item and any(flags.get(x, False) for x in as_list(item["unless"])):
        return False
    return True


def natural(s, flags, script, vo, gap):
    """Seconds a shot needs for its own narration under `flags` (pre + lines + gaps + post, at least `min`)."""
    mine = [l for l in script["lines"] if l["shot"] == s["id"] and keep(l, flags)]
    talk = sum(vo[l["id"]]["seconds"] for l in mine) + gap * max(0, len(mine) - 1)
    return max(s.get("pre", 0.3) + talk + s.get("post", 0.4), s.get("min", 0))


def as_kept(s, flags):
    """`flags` changed just enough that shot `s` is kept (its own if/unless made true)."""
    f = dict(flags)
    if "if" in s:
        f[s["if"]] = True
    for x in as_list(s.get("unless", [])):
        f[x] = False
    return f


def span(s, timeline, flags, script, vo, gap):
    """Seconds slot `s` takes in the cut: the longer of itself and its `pair` partner, each as if kept. A list pair (one shot
    that stands for several, e.g. a merged fallback card) takes the sum of their spans."""
    find = lambda i: next(x for x in timeline["shots"] if x["id"] == i)
    p = s.get("pair")
    if isinstance(p, list):
        return sum(span(find(i), timeline, flags, script, vo, gap) for i in p)
    own = natural(s, as_kept(s, flags), script, vo, gap)
    return own if p is None else max(own, natural(find(p), as_kept(find(p), flags), script, vo, gap))


def slot_info(slot, edits):
    mp4 = CAP / f"{slot}.mp4"
    meta = CAP / f"{slot}.json"
    e = edits.get(slot, {})
    info = {"slot": slot, "captured": mp4.exists(), "file": f"captures/{slot}.mp4", "in": e.get("in", 0.0), "rate": e.get("rate", 1.0),
            "crop": e.get("crop"), "cuts": e.get("cuts", [])}
    if meta.exists():
        m = json.loads(meta.read_text(encoding="utf-8"))
        info["seconds"] = m.get("seconds")
        if m.get("net"):
            info["net"] = m["net"]
    return info


def main():
    all_, none_ = "--all" in sys.argv, "--none" in sys.argv
    timeline = load("timeline.json")
    script = load("script.json")
    flags = dict(load("live.json", {}).get("flags", {}))
    if all_ or none_:
        flags = {k: (all_ or k == "TWO_SITES" and v) for k, v in flags.items()}
    edits = load("edits.json", {})
    vo = {r["id"]: r for r in json.loads((FILM / "audio" / "vo-lines.json").read_text(encoding="utf-8"))["lines"]}
    gap = timeline.get("gap", 0.35)

    t, shots, lines = 0.0, [], []
    for s in timeline["shots"]:
        if not keep(s, flags):
            continue
        mine = [l for l in script["lines"] if l["shot"] == s["id"] and keep(l, flags)]
        f_start = round(t * FPS)
        cur = t + s.get("pre", 0.3)
        for i, l in enumerate(mine):
            r = vo[l["id"]]
            if r["text"] != l["text"]:
                raise SystemExit(f"{l['id']}: script text changed since the narration was rendered; run audio/tts.py render")
            f0 = round(cur * FPS)
            lines.append({"id": l["id"], "shot": s["id"], "from": f0, "to": f0 + round(r["seconds"] * FPS), "text": l["text"],
                          "file": f"audio/vo/{l['id']}.wav", "cues": vo_cues(r, f0),
                          "words": [{"t": w["text"], "f": f0 + round(w["start"] * FPS)} for w in r["words"]]})
            cur = f0 / FPS + r["seconds"] + (gap if i < len(mine) - 1 else 0)
        end = max(cur + s.get("post", 0.4), t + s.get("min", 0))
        if "pair" in s:  # as long as its live-or-fallback partner would be, so the cut's length does not depend on the flags
            end = max(end, t + span(s, timeline, flags, script, vo, gap))
        shot = {k: v for k, v in s.items() if k not in ("if", "unless")}
        shot["chips"] = [c if isinstance(c, str) else c["text"] for c in s.get("chips", []) if isinstance(c, str) or keep(c, flags)]
        ov = s.get("overlay")
        if isinstance(ov, dict):
            shot["overlay"] = ov["comp"] if keep(ov, flags) else None
        shot.update({"from": f_start, "to": round(end * FPS)})
        for key in ("slot", "left", "right"):
            if key in s:
                shot[key + "Info"] = slot_info(s[key], edits)
        shots.append(shot)
        t = shot["to"] / FPS

    total = shots[-1]["to"]
    music, hits = [], []
    for s in shots:
        if music and music[-1]["mood"] == s["music"]:
            music[-1]["to"] = s["to"]
        else:
            music.append({"mood": s["music"], "from": s["from"], "to": s["to"]})
        if s.get("hit"):
            hits.append({"kind": s["hit"], "at": s["from"]})
        if s["kind"] == "act":
            hits.append({"kind": "act", "at": s["from"]})
    plan = {"meta": {"fps": FPS, "width": W, "height": H, "totalFrames": total, "seconds": round(total / FPS, 2),
                     "voice": json.loads((FILM / "audio" / "vo-lines.json").read_text(encoding="utf-8"))["voice"], "flags": flags, "allConditionals": all_, "noConditionals": none_},
            "shots": shots, "lines": lines, "music": music, "hits": hits}
    (PLAN_DIR / "PLAN.json").write_text(json.dumps(plan, indent=1, ensure_ascii=False), encoding="utf-8")
    secs = total / FPS
    print(f"film {total} frames = {secs:.2f} s ({int(secs // 60)}:{secs % 60:05.2f})  flags={flags}")
    for s in shots:
        slots = ",".join(x for x in (s.get("slot"), s.get("left"), s.get("right")) if x)
        print(f"  {s['id']:<7} {s['from'] / FPS:7.2f} - {s['to'] / FPS:7.2f}  ({(s['to'] - s['from']) / FPS:5.2f} s)  {s['kind']:<6} {slots}")
    if secs >= LIMIT_SECONDS:
        raise SystemExit(f"TOO LONG: {secs:.1f} s; the rules require under five minutes")


if __name__ == "__main__":
    main()

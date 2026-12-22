#!/usr/bin/env python3
"""Generate the voiceover and line/word timings for one reel.

Usage: python3 engine/voice.py reels/001-homepage-checklist

Reads reel.json, speaks every line with Kokoro (voice am_adam, the
"Deep Voice B" picked in Dec 2026), one sentence at a time with small
pauses and slight speed variation so it sounds less robotic, then
polishes the voice with ffmpeg.

Writes into the reel folder:
  voiceover.wav   48 kHz mono, polished voice
  build/timings.json   start/end of every line and word (seconds)
"""
import json, os, random, re, subprocess, sys

import numpy as np
import soundfile as sf

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODEL_DIR = os.environ.get("KOKORO_DIR", os.path.join(ROOT, ".models", "kokoro"))

SR = 24000
LEAD_IN = 0.10       # voice starts almost immediately (hook first)
GAP_LINE = 0.17      # pause between sentences in the same scene
GAP_SCENE = 0.30     # pause when the scene changes
TAIL = 1.40          # hold on the outro after the last word


def say_text(line):
    if isinstance(line, str):
        return line
    return line.get("say") or line.get("show")


def show_text(line):
    if isinstance(line, str):
        return line
    return line.get("show") or line.get("say")


def trim(audio, thresh=0.012, pad=0.035):
    idx = np.where(np.abs(audio) > thresh)[0]
    if len(idx) == 0:
        return audio
    a = max(0, idx[0] - int(pad * SR))
    b = min(len(audio), idx[-1] + int(pad * SR))
    return audio[a:b]


def word_weights(words):
    w = []
    for word in words:
        core = re.sub(r"[^\w$%]", "", word)
        weight = 1.2 + len(core) * 0.55
        if re.search(r"\d", core):
            weight += 2.5          # numbers are spoken as several words
        if word.endswith((",", ".", "?", "!", ":")):
            weight += 1.4          # small pause after punctuation
        w.append(weight)
    return w


def main(reel_dir):
    from kokoro_onnx import Kokoro

    spec = json.load(open(os.path.join(reel_dir, "reel.json")))
    voice = spec.get("voice", "am_adam")
    base_speed = spec.get("speed", 1.05)
    rng = random.Random(spec.get("id", "reel"))

    kokoro = Kokoro(os.path.join(MODEL_DIR, "kokoro-v1.0.onnx"),
                    os.path.join(MODEL_DIR, "voices-v1.0.bin"))

    chunks = [np.zeros(int(LEAD_IN * SR), dtype=np.float32)]
    t = LEAD_IN
    lines_out = []
    scenes_out = []
    for si, scene in enumerate(spec["scenes"]):
        if si > 0:
            chunks.append(np.zeros(int(GAP_SCENE * SR), dtype=np.float32))
            t += GAP_SCENE
        scene_start = t
        for li, line in enumerate(scene["lines"]):
            if li > 0:
                gap = GAP_LINE + rng.uniform(-0.03, 0.05)
                chunks.append(np.zeros(int(gap * SR), dtype=np.float32))
                t += gap
            speed = base_speed * (1 + rng.uniform(-0.03, 0.03))
            audio, sr = kokoro.create(say_text(line), voice=voice, speed=speed, lang="en-us")
            assert sr == SR
            audio = trim(audio.astype(np.float32))
            dur = len(audio) / SR
            words = show_text(line).split()
            ws = word_weights(words)
            total_w = sum(ws)
            acc = 0.0
            wt = []
            for word, wgt in zip(words, ws):
                ws_ = t + 0.03 + (dur - 0.06) * acc / total_w
                acc += wgt
                we = t + 0.03 + (dur - 0.06) * acc / total_w
                wt.append({"w": word, "start": round(ws_, 3), "end": round(we, 3)})
            lines_out.append({
                "scene": si, "index": li, "start": round(t, 3), "end": round(t + dur, 3),
                "text": show_text(line),
                "tone": (line.get("tone") if isinstance(line, dict) else None),
                "words": wt,
            })
            chunks.append(audio)
            t += dur
        scenes_out.append({"start": round(scene_start, 3), "voice_end": round(t, 3)})

    chunks.append(np.zeros(int(TAIL * SR), dtype=np.float32))
    total = t + TAIL
    raw = np.concatenate(chunks)

    build = os.path.join(reel_dir, "build")
    os.makedirs(build, exist_ok=True)
    raw_path = os.path.join(build, "voice_raw.wav")
    sf.write(raw_path, raw, SR)

    # Light polish: cut rumble, a little warmth and presence, gentle compression.
    af = ("highpass=f=75,"
          "equalizer=f=170:t=q:w=1.0:g=2.5,"
          "equalizer=f=3200:t=q:w=1.2:g=2,"
          "equalizer=f=7500:t=q:w=1.5:g=-1.5,"
          "acompressor=threshold=-20dB:ratio=2.5:attack=8:release=120:makeup=2,"
          "aresample=48000")
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", raw_path, "-af", af,
                    "-ac", "1", "-ar", "48000", os.path.join(reel_dir, "voiceover.wav")], check=True)

    # Scene windows: each scene runs until the next one's voice starts
    # (minus a short lead so the visual change lands just before the words).
    for i, s in enumerate(scenes_out):
        s["start_visual"] = 0.0 if i == 0 else round(s["start"] - 0.22, 3)
    for i, s in enumerate(scenes_out):
        s["end_visual"] = scenes_out[i + 1]["start_visual"] if i + 1 < len(scenes_out) else round(total, 3)

    json.dump({"total": round(total, 3), "scenes": scenes_out, "lines": lines_out},
              open(os.path.join(build, "timings.json"), "w"), indent=1)
    print(f"{spec['id']}: voice {t:.2f}s, total {total:.2f}s, {len(lines_out)} lines")


if __name__ == "__main__":
    main(sys.argv[1])

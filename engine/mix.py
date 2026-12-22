#!/usr/bin/env python3
"""Build the music bed and sound effects, mix them under the voice and
mux the final reel.

Usage: python3 engine/mix.py reels/001-homepage-checklist

Needs voiceover.wav, build/timings.json, build/video.mp4 and
build/events.json (written by voice.py and render.mjs).
Writes reel.mp4 in the reel folder.
"""
import json, os, re, subprocess, sys

import numpy as np
import soundfile as sf

SR = 48000


def env_exp(n, decay):
    return np.exp(-np.arange(n) / (decay * SR))


def onepole_lp(x, cutoff):
    a = np.exp(-2 * np.pi * cutoff / SR)
    y = np.empty_like(x); acc = 0.0
    for i in range(len(x)):
        acc = (1 - a) * x[i] + a * acc
        y[i] = acc
    return y


def fast_lp(x, cutoff):
    """Cheap low-pass: moving average sized to the cutoff, applied twice."""
    k = max(1, int(SR / cutoff / 2))
    ker = np.ones(k) / k
    return np.convolve(np.convolve(x, ker, mode="same"), ker, mode="same")


def midi(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def music_bed(total, seed):
    rng = np.random.default_rng(seed)
    n = int(total * SR)
    t = np.arange(n) / SR
    bpm = 100
    beat = 60 / bpm
    bar = beat * 4
    # Fmaj7 - Am7 - Cmaj7 - G6, soft and warm
    chords = [[53, 57, 60, 64], [57, 60, 64, 67], [48, 55, 59, 64], [55, 59, 62, 64]]
    roots = [41, 45, 36, 43]
    pad = np.zeros(n)
    bass = np.zeros(n)
    nbars = int(np.ceil(total / bar)) + 1
    for b in range(nbars):
        ci = b % 4
        s0 = int(b * bar * SR); s1 = min(n, int((b + 1) * bar * SR) + int(0.3 * SR))
        if s0 >= n:
            break
        seg_t = np.arange(s1 - s0) / SR
        e = np.minimum(1, seg_t / 0.35) * np.minimum(1, (s1 - s0) / SR - seg_t + 0.001) ** 0.3
        for m in chords[ci]:
            f = midi(m + 12)
            for det in (-0.12, 0.12):
                ph = rng.uniform(0, 6.28)
                fr = f * 2 ** (det / 12)
                # soft saw-ish: a few harmonics
                v = sum(np.sin(2 * np.pi * fr * k * seg_t + ph * k) / k ** 1.6 for k in range(1, 5))
                pad[s0:s1] += v * e * 0.05
        # bass: root on each beat with a soft pluck
        for q in range(4):
            q0 = s0 + int(q * beat * SR)
            if q0 >= n:
                break
            q1 = min(n, q0 + int(beat * SR))
            qt = np.arange(q1 - q0) / SR
            bass[q0:q1] += np.sin(2 * np.pi * midi(roots[ci]) * qt) * np.exp(-qt / 0.35) * 0.32
    # kick on 1 and 3, soft hats on off-beats
    drums = np.zeros(n)
    k_len = int(0.35 * SR); kt = np.arange(k_len) / SR
    kick = np.sin(2 * np.pi * (50 * kt + 70 * 0.04 * (1 - np.exp(-kt / 0.04)))) * np.exp(-kt / 0.12) * 0.5
    h_len = int(0.06 * SR)
    hat_noise = rng.standard_normal(h_len)
    hat = (hat_noise - fast_lp(hat_noise, 6000)) * np.exp(-np.arange(h_len) / (0.012 * SR)) * 0.06
    nb = int(total / beat) + 1
    for i in range(nb):
        s = int(i * beat * SR)
        if i % 2 == 0 and s + k_len < n:
            drums[s:s + k_len] += kick
        hs = int((i + 0.5) * beat * SR)
        if hs + h_len < n:
            drums[hs:hs + h_len] += hat
    mix = pad + bass + drums
    # fade in/out
    fi = int(0.4 * SR); fo = int(1.2 * SR)
    mix[:fi] *= np.linspace(0, 1, fi)
    mix[-fo:] *= np.linspace(1, 0, fo)
    return mix


def sfx_bank(seed):
    rng = np.random.default_rng(seed)
    bank = {}
    # whoosh: filtered noise swell
    n = int(0.42 * SR); tt = np.arange(n) / SR
    noise = rng.standard_normal(n)
    sweep = onepole_lp(noise, 900) * 0.6 + (noise - fast_lp(noise, 2500)) * 0.15
    envw = np.sin(np.pi * np.clip(tt / 0.42, 0, 1)) ** 2
    bank["whoosh"] = sweep * envw * 0.5
    # pop
    n = int(0.09 * SR); tt = np.arange(n) / SR
    f = 520 + 600 * (tt / 0.09)
    bank["pop"] = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-tt / 0.025) * 0.35
    # tick
    n = int(0.04 * SR); tt = np.arange(n) / SR
    bank["tick"] = np.sin(2 * np.pi * 2200 * tt) * np.exp(-tt / 0.008) * 0.25
    # click
    n = int(0.03 * SR); tt = np.arange(n) / SR
    bank["click"] = (np.sin(2 * np.pi * 3000 * tt) + rng.standard_normal(n) * 0.3) * np.exp(-tt / 0.005) * 0.3
    # chime: two bell tones
    n = int(0.9 * SR); tt = np.arange(n) / SR
    bank["chime"] = (np.sin(2 * np.pi * 1318.5 * tt) * np.exp(-tt / 0.35)
                     + 0.6 * np.sin(2 * np.pi * 1975.5 * tt) * np.exp(-tt / 0.25) * (tt > 0.07)
                     + 0.25 * np.sin(2 * np.pi * 2637 * tt) * np.exp(-tt / 0.15)) * 0.12
    # alert: two short low buzzes
    n = int(0.32 * SR); tt = np.arange(n) / SR
    buzz = np.sign(np.sin(2 * np.pi * 160 * tt)) * ((tt < 0.1) | ((tt > 0.16) & (tt < 0.26)))
    bank["alert"] = fast_lp(buzz.astype(float), 1200) * 0.12
    # hit: deep boom for the hook
    n = int(0.9 * SR); tt = np.arange(n) / SR
    boom = np.sin(2 * np.pi * (42 * tt + 90 * 0.05 * (1 - np.exp(-tt / 0.05)))) * np.exp(-tt / 0.35)
    bank["hit"] = (boom + rng.standard_normal(n) * np.exp(-tt / 0.01) * 0.3) * 0.55
    return bank


def main(reel_dir):
    spec = json.load(open(os.path.join(reel_dir, "reel.json")))
    build = os.path.join(reel_dir, "build")
    tm = json.load(open(os.path.join(build, "timings.json")))
    events = json.load(open(os.path.join(build, "events.json")))
    total = tm["total"]
    seed = abs(hash(spec["id"])) % (2 ** 31)
    n = int(total * SR) + SR

    music = music_bed(total + 1, 7)[:n]
    sfx = np.zeros(n)
    bank = sfx_bank(11)
    for name, at in events:
        clip = bank.get(name)
        if clip is None:
            continue
        s = int(max(0, at) * SR)
        e = min(n, s + len(clip))
        sfx[s:e] += clip[:e - s]
    sf.write(os.path.join(build, "music.wav"), (music * 0.9).astype(np.float32), SR)
    sf.write(os.path.join(build, "sfx.wav"), sfx.astype(np.float32), SR)

    voice = os.path.join(reel_dir, "voiceover.wav")
    music_db = spec.get("music_db", -19)
    graph = (
        f"[1:a]volume={music_db}dB[m];"
        "[0:a]asplit=2[v][vsc];"
        "[m][vsc]sidechaincompress=threshold=0.03:ratio=6:attack=15:release=350[md];"
        "[2:a]volume=-6dB[s];"
        "[v][md][s]amix=inputs=3:normalize=0:duration=first[mix]"
    )
    pre = os.path.join(build, "mix_pre.wav")
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", voice, "-i", os.path.join(build, "music.wav"),
                    "-i", os.path.join(build, "sfx.wav"), "-filter_complex", graph, "-map", "[mix]",
                    "-ar", str(SR), "-ac", "2", pre], check=True)
    # two-pass loudness to -14 LUFS (Instagram), true peak -1.5 dB
    r = subprocess.run(["ffmpeg", "-hide_banner", "-i", pre, "-af",
                        "loudnorm=I=-14:TP=-1.5:LRA=9:print_format=json", "-f", "null", "-"],
                       capture_output=True, text=True)
    m = json.loads(r.stderr[r.stderr.rindex("{"):r.stderr.rindex("}") + 1])
    ln = (f"loudnorm=I=-14:TP=-1.5:LRA=9:measured_I={m['input_i']}:measured_TP={m['input_tp']}:"
          f"measured_LRA={m['input_lra']}:measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true")
    out = os.path.join(reel_dir, "reel.mp4")
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", os.path.join(build, "video.mp4"), "-i", pre,
                    "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-af", ln + ",aresample=48000",
                    "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-t", str(total),
                    "-movflags", "+faststart", out], check=True)
    print(f"{spec['id']}: mixed -> reel.mp4")


if __name__ == "__main__":
    main(sys.argv[1])

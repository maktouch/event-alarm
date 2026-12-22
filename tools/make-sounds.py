#!/usr/bin/env python3
"""Writes the alarm sounds, assets/sounds/*.wav: python3 tools/make-sounds.py
Each is synthesized here, about 24 s of a repeating pattern, 22.05 kHz mono."""
import math, struct, wave, os

SR, LENGTH = 22050, 24.0
OUT = os.path.join(os.path.dirname(__file__), '..', 'assets', 'sounds')

def blank(): return [0.0] * int(SR * LENGTH)

def strike(buf, at, partials, gain=1.0, attack=0.004):
    """partials: (hz, level, seconds to fall to 1/e)."""
    start = int(at * SR)
    longest = max(p[2] for p in partials)
    for i in range(int(longest * 6 * SR)):
        n = start + i
        if n >= len(buf): break
        t = i / SR
        rise = min(1.0, t / attack)
        buf[n] += gain * rise * sum(level * math.exp(-t / fall) * math.sin(2 * math.pi * hz * t) for hz, level, fall in partials)

def write(name, buf):
    peak = max(abs(x) for x in buf) or 1.0
    fade = int(0.02 * SR)
    with wave.open(os.path.join(OUT, name + '.wav'), 'wb') as f:
        f.setnchannels(1); f.setsampwidth(2); f.setframerate(SR)
        frames = bytearray()
        for i, x in enumerate(buf):
            edge = min(1.0, i / fade, (len(buf) - 1 - i) / fade)
            frames += struct.pack('<h', int(max(-1.0, min(1.0, x / peak * 0.89 * edge)) * 32767))
        f.writeframes(bytes(frames))

def bell():  # a ring bell, three strikes
    buf, f0 = blank(), 587.0
    tone = [(f0 * r, l, d) for r, l, d in [(0.5, 0.35, 1.6), (1.0, 1.0, 1.2), (1.19, 0.5, 0.9), (1.5, 0.4, 0.7), (2.0, 0.6, 0.6), (2.74, 0.35, 0.4), (4.07, 0.2, 0.25)]]
    t = 0.05
    while t < LENGTH - 2:
        for k in range(3): strike(buf, t + k * 0.34, tone)
        t += 2.6
    write('bell', buf)

def chime():  # three soft rising notes
    buf, t = blank(), 0.05
    while t < LENGTH - 2:
        for k, hz in enumerate([659.25, 830.61, 987.77]):
            strike(buf, t + k * 0.32, [(hz, 1.0, 0.7), (hz * 2, 0.25, 0.35), (hz * 3, 0.08, 0.2)], attack=0.012)
        t += 2.3
    write('chime', buf)

def digital():  # the travel clock: four beeps, a breath
    buf, hz, t = blank(), 1976.0, 0.05
    while t < LENGTH - 1:
        for k in range(4):
            start, count = int((t + k * 0.14) * SR), int(0.075 * SR)
            for i in range(count):
                if start + i >= len(buf): break
                x = i / SR
                edge = min(1.0, i / 60, (count - i) / 60)
                buf[start + i] += edge * (math.sin(2 * math.pi * hz * x) + 0.33 * math.sin(2 * math.pi * 3 * hz * x))
        t += 1.0
    write('digital', buf)

def rising():  # a marimba figure that starts quiet and grows
    buf, t, loop = blank(), 0.05, 0
    while t < LENGTH - 2:
        gain = min(1.0, 0.22 + loop * 0.13)
        for k, hz in enumerate([523.25, 659.25, 783.99, 1046.5, 783.99, 659.25]):
            strike(buf, t + k * 0.2, [(hz, 1.0, 0.28), (hz * 4, 0.3, 0.06), (hz * 10, 0.08, 0.02)], gain=gain, attack=0.002)
        t += 1.9; loop += 1
    write('rising', buf)

for make in (bell, chime, digital, rising): make()

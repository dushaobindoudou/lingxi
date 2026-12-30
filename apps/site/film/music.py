#!/usr/bin/env python3
"""灵犀 20 秒短片配乐 —— 纯 Python(numpy) 合成。

96 BPM、F 大调、8 小节正好 20.0 秒：
  1-2 小节  音乐盒 + 铺底和弦（清晨、宁静）
  3-4 小节  加入电钢琴、贝斯、木琴（明亮起来）
  5-6 小节  沙锤、指鼓、跳跃的拨弦（活泼律动）
  7 小节    上行琶音 + 闪烁钟琴（魔法感）
  8 小节    落在 Fmaj9，渐弱收束

运行：python3 apps/site/film/music.py  → 生成 apps/site/film/music.wav
依赖：numpy
"""
from __future__ import annotations

import os
import wave

import numpy as np

SR = 44100
DUR = 20.0
N = int(SR * DUR)
BPM = 96.0
BEAT = 60.0 / BPM       # 0.625 s
BAR = BEAT * 4          # 2.5 s
rng = np.random.default_rng(20261230)


def midi(n: int) -> float:
    return 440.0 * 2 ** ((n - 69) / 12)


# note name helper: c4 = 60
NOTE = {'C': 0, 'C#': 1, 'D': 2, 'Eb': 3, 'E': 4, 'F': 5, 'F#': 6, 'G': 7, 'Ab': 8, 'A': 9, 'Bb': 10, 'B': 11}


def n(name: str, octave: int) -> int:
    return 12 * (octave + 1) + NOTE[name]


class Mixer:
    def __init__(self) -> None:
        self.buf = np.zeros((N, 2), dtype=np.float64)

    def add(self, mono: np.ndarray, t: float, gain: float = 1.0, pan: float = 0.0) -> None:
        """pan: -1 left … +1 right (equal power)."""
        i0 = int(round(t * SR))
        if i0 >= N:
            return
        seg = mono[: max(0, N - i0)]
        a = (pan + 1) * np.pi / 4
        self.buf[i0:i0 + len(seg), 0] += seg * gain * np.cos(a)
        self.buf[i0:i0 + len(seg), 1] += seg * gain * np.sin(a)


def env_ad(n: int, attack: float, decay: float, curve: float = 1.0) -> np.ndarray:
    t = np.arange(n) / SR
    a = np.clip(t / max(attack, 1e-4), 0, 1)
    d = np.exp(-t / max(decay, 1e-3)) ** curve
    return a * d


def music_box(freq: float, dur: float = 1.6, bright: float = 1.0) -> np.ndarray:
    """Celesta / music-box: inharmonic bell partials with fast decay."""
    t = np.arange(int(SR * dur)) / SR
    parts = [(1.0, 1.0, 1.15), (2.76, 0.30 * bright, 0.42), (5.40, 0.14 * bright, 0.20), (8.93, 0.05 * bright, 0.10)]
    y = np.zeros_like(t)
    for mult, amp, dec in parts:
        f = freq * mult
        if f < SR / 2.2:
            y += amp * np.sin(2 * np.pi * f * t + rng.uniform(0, 0.4)) * np.exp(-t / dec)
    y *= np.clip(t / 0.003, 0, 1)
    # tiny strike noise
    k = int(SR * 0.012)
    y[:k] += rng.normal(0, 1, k) * np.linspace(0.12, 0, k) ** 2 * 0.5
    return y


def epiano(freq: float, dur: float = 2.4) -> np.ndarray:
    """Soft electric piano: fundamental + warm overtones, slow attack."""
    t = np.arange(int(SR * dur)) / SR
    y = np.zeros_like(t)
    for mult, amp, dec in [(1.0, 1.0, 1.6), (2.0, 0.26, 0.9), (3.0, 0.10, 0.45), (4.02, 0.04, 0.25)]:
        y += amp * np.sin(2 * np.pi * freq * mult * t + 0.002 * np.sin(2 * np.pi * 4.6 * t))
    y *= np.clip(t / 0.07, 0, 1) * np.exp(-t / (dur * 0.62))
    return y


def pad(freqs: list[float], dur: float = 2.8) -> np.ndarray:
    """Warm string-ish pad: detuned saw-lite via few harmonics, slow swell."""
    t = np.arange(int(SR * dur)) / SR
    y = np.zeros_like(t)
    for f in freqs:
        for det in (-0.0035, 0.0, 0.0035):
            ff = f * (1 + det)
            for mult, amp in [(1, 1.0), (2, 0.34), (3, 0.16), (4, 0.08), (5, 0.04)]:
                y += amp * np.sin(2 * np.pi * ff * mult * t + rng.uniform(0, 6.28))
    swell = np.clip(t / 0.55, 0, 1) * np.clip((dur - t) / 0.9, 0, 1)
    return y * swell


def bass(freq: float, dur: float = 1.15) -> np.ndarray:
    t = np.arange(int(SR * dur)) / SR
    y = np.sin(2 * np.pi * freq * t) + 0.32 * np.sin(2 * np.pi * 2 * freq * t) + 0.08 * np.sin(2 * np.pi * 3 * freq * t)
    return y * np.clip(t / 0.012, 0, 1) * np.exp(-t / 0.62)


def pluck(freq: float, dur: float = 0.5) -> np.ndarray:
    """Marimba-ish pluck."""
    t = np.arange(int(SR * dur)) / SR
    y = np.sin(2 * np.pi * freq * t) + 0.3 * np.sin(2 * np.pi * 4.0 * freq * t) * np.exp(-t / 0.045)
    return y * np.clip(t / 0.004, 0, 1) * np.exp(-t / 0.19)


def kick(dur: float = 0.32) -> np.ndarray:
    t = np.arange(int(SR * dur)) / SR
    f = 48 + 78 * np.exp(-t / 0.032)
    ph = 2 * np.pi * np.cumsum(f) / SR
    return np.sin(ph) * np.exp(-t / 0.1) * np.clip(t / 0.004, 0, 1)


def shaker(dur: float = 0.085, bright: float = 1.0) -> np.ndarray:
    k = int(SR * dur)
    noise = rng.normal(0, 1, k)
    # crude high-pass: difference
    hp = np.diff(noise, prepend=0)
    hp = np.diff(hp, prepend=0)
    env = np.linspace(1, 0, k) ** 3
    return hp * env * 0.35 * bright


def snap(dur: float = 0.14) -> np.ndarray:
    k = int(SR * dur)
    t = np.arange(k) / SR
    noise = rng.normal(0, 1, k)
    hp = np.diff(noise, prepend=0)
    body = np.sin(2 * np.pi * 1900 * t) * np.exp(-t / 0.018) * 0.25
    return hp * np.exp(-t / 0.026) * 0.4 + body


def chime(freq: float, dur: float = 2.2) -> np.ndarray:
    t = np.arange(int(SR * dur)) / SR
    y = np.zeros_like(t)
    for mult, amp, dec in [(1, 1.0, 1.1), (2.0, 0.4, 0.6), (3.0, 0.18, 0.38), (4.2, 0.1, 0.22), (6.3, 0.05, 0.12)]:
        y += amp * np.sin(2 * np.pi * freq * mult * t) * np.exp(-t / dec)
    return y * np.clip(t / 0.002, 0, 1)


def bubble_pop(pitch: int = 84, dur: float = 0.12) -> np.ndarray:
    t = np.arange(int(SR * dur)) / SR
    f = midi(pitch) * (1 + 0.55 * np.exp(-t / 0.02))
    ph = 2 * np.pi * np.cumsum(f) / SR
    return np.sin(ph) * np.exp(-t / 0.035) * np.clip(t / 0.002, 0, 1)


def whoosh(dur: float = 0.9, f0: float = 400, f1: float = 5200) -> np.ndarray:
    k = int(SR * dur)
    t = np.arange(k) / SR
    noise = rng.normal(0, 1, k)
    # moving bandpass via ring modulation sweep approximation (sum of swept sines on noise)
    out = np.zeros(k)
    steps = 24
    for s in range(steps):
        frac = s / steps
        fc = f0 * (f1 / f0) ** frac
        a = np.clip(t - frac * dur * 0.85, 0, None)
        w = np.where((t >= frac * dur * 0.85) & (t < frac * dur * 0.85 + 0.09), np.sin(2 * np.pi * a / 0.09) ** 2, 0)
        out += noise * w * np.cos(2 * np.pi * fc * t)
    env = np.sin(np.pi * np.clip(t / dur, 0, 1)) ** 1.4
    return out * env * 0.5


def reverb(x: np.ndarray, mix: float = 0.26) -> np.ndarray:
    """Lightweight multi-tap stereo reverb (Schroeder-ish)."""
    out = x.copy()
    taps = [(0.031, 0.55), (0.043, 0.45), (0.059, 0.38), (0.077, 0.30), (0.103, 0.24), (0.137, 0.18), (0.191, 0.12), (0.241, 0.08)]
    for i, (dt, g) in enumerate(taps):
        k = int(dt * SR)
        # alternate channels slightly for width
        src = x[:, 0] * g * (0.7 if i % 2 else 1.0) + x[:, 1] * g * (0.3 if i % 2 else 0.0)
        src2 = x[:, 1] * g * (0.7 if not i % 2 else 1.0) + x[:, 0] * g * (0.3 if not i % 2 else 0.0)
        out[k:, 0] += src[:-k] * mix
        out[k:, 1] += src2[:-k] * mix
    # second bounce
    y = out.copy()
    k1, k2 = int(0.117 * SR), int(0.171 * SR)
    out[k1:, 0] += y[:-k1, 1] * mix * 0.35
    out[k2:, 1] += y[:-k2, 0] * mix * 0.35
    return out


# ── score ──────────────────────────────────────────────────────────────
def build() -> np.ndarray:
    dry = Mixer()   # instruments going into the room (reverb)
    drums = Mixer()  # tight dry drums
    sfx = Mixer()

    bars = [
        # (root, chord tones)
        (n('F', 2), [n('F', 4), n('A', 4), n('C', 5), n('E', 5)]),          # 1 Fmaj7
        (n('D', 2), [n('D', 4), n('F', 4), n('A', 4), n('C', 5)]),          # 2 Dm7
        (n('Bb', 1), [n('Bb', 3), n('D', 4), n('F', 4), n('A', 4)]),        # 3 Bbmaj7
        (n('C', 2), [n('C', 4), n('E', 4), n('G', 4), n('D', 5)]),          # 4 Cadd9
        (n('F', 2), [n('F', 4), n('A', 4), n('C', 5), n('E', 5)]),          # 5 Fmaj7
        (n('A', 1), [n('A', 3), n('C', 4), n('E', 4), n('G', 4)]),          # 6 Am7
        (n('Bb', 1), [n('Bb', 3), n('D', 4), n('F', 4), n('A', 4)]),        # 7 Bb → C
        (n('F', 2), [n('F', 3), n('A', 3), n('C', 4), n('E', 4), n('G', 4)]),  # 8 Fmaj9
    ]

    # music-box arpeggio figures per bar (offsets in beats, note index within chord or explicit midi)
    def mb_note(m: int, t: float, gain: float, pan: float | None = None) -> None:
        p = rng.uniform(-0.45, 0.45) if pan is None else pan
        dry.add(music_box(midi(m)), t, gain, p)

    # 1-2: sparse music box, quarter/eighth gentle arpeggio
    for b in range(2):
        chord = bars[b][1]
        pat = [0, 1, 2, 3, 2, 1, 2, 3]
        for i, idx in enumerate(pat):
            if b == 0 and i in (0, 1):
                pass
            t = b * BAR + i * BEAT / 2
            gain = 0.30 if i % 2 == 0 else 0.20
            mb_note(chord[idx] + 12, t, gain)

    # 3-4: melody on top (simple motif), still music box + soft bell doubling
    mel_34 = [(0, n('A', 5), 0.34), (0.5, n('C', 6), 0.26), (1.0, n('D', 6), 0.36), (2.0, n('C', 6), 0.28), (2.5, n('A', 5), 0.24),
              (4.0, n('G', 5), 0.34), (4.5, n('A', 5), 0.24), (5.0, n('C', 6), 0.30), (6.0, n('E', 6), 0.36), (6.5, n('D', 6), 0.26)]
    for off, m, g in mel_34:
        mb_note(m, 2 * BAR + off * BEAT, g)
    for b in (2, 3):
        chord = bars[b][1]
        for i, idx in enumerate([0, 1, 2, 3, 2, 1, 2, 1]):
            dry.add(music_box(midi(chord[idx] + 12), 1.4, 0.9), b * BAR + i * BEAT / 2, 0.15, rng.uniform(-0.6, 0.6))

    # 5-6: lift melody + sparkling counter-arpeggio
    mel_56 = [(0, n('C', 6), 0.34), (0.5, n('A', 5), 0.24), (1.0, n('F', 5), 0.30), (1.5, n('A', 5), 0.22), (2.0, n('C', 6), 0.30), (3.0, n('E', 6), 0.32),
              (4.0, n('E', 6), 0.30), (4.5, n('C', 6), 0.24), (5.0, n('A', 5), 0.28), (5.5, n('C', 6), 0.22), (6.0, n('E', 6), 0.32), (7.0, n('G', 6), 0.34)]
    for off, m, g in mel_56:
        mb_note(m, 4 * BAR + off * BEAT, g)

    # 7: rising figure Bb (2 beats) → C (2 beats)
    bar7a = [n('D', 6), n('F', 6), n('Bb', 6), n('D', 7)]
    for i, m in enumerate(bar7a):
        mb_note(m, 6 * BAR + i * BEAT / 2, 0.24 + 0.03 * i)
    bar7b = [n('E', 6), n('G', 6), n('C', 7), n('E', 7)]
    for i, m in enumerate(bar7b):
        mb_note(m, 6 * BAR + 2 * BEAT + i * BEAT / 2, 0.28 + 0.04 * i)

    # pads: whole-bar warm chords (low level, mono-ish wide)
    for b, (root, chord) in enumerate(bars):
        freqs = [midi(m) for m in chord[:3]]
        if b == 7:
            freqs += [midi(n('C', 5)), midi(n('G', 5))]
        g = 0.9 if b < 2 else 1.0
        t0 = b * BAR
        dur = BAR + (2.6 if b == 7 else 1.1)
        dry.add(pad(freqs, dur), t0, 0.055 * g, -0.15)
        dry.add(pad(freqs, dur), t0, 0.055 * g, 0.15)

    # electric piano chords: bars 3-6 on each bar start with gentle rhythm, plus bar 7/8
    ep_rhythm = {
        2: [(0, 2.2), (2.5, 1.2)],
        3: [(0, 1.0), (1.5, 0.9), (2.5, 1.2)],
        4: [(0, 1.0), (1.5, 0.8), (2.5, 0.9), (3.5, 0.6)],
        5: [(0, 1.0), (1.5, 0.8), (2.5, 0.9), (3.5, 0.6)],
        6: [(0, 1.2), (2.0, 1.2)],
        7: [(0, 3.2)],
    }
    for b, hits in ep_rhythm.items():
        chord = bars[b][1]
        for off, dec in hits:
            for j, m in enumerate(chord):
                dry.add(epiano(midi(m), 2.6), b * BAR + off * BEAT, 0.10 * (dec / 1.2) ** 0.4, (-0.35 + 0.23 * j))

    # bass: bars 3-7 roots (beat 1 & 3 with fifth pickup), bar 8 long root
    for b in range(2, 8):
        root = bars[b][0]
        if b == 7:
            dry.add(bass(midi(n('F', 1)), 2.8), 7 * BAR, 0.50)
            break
        chord = bars[b][1]
        dry.add(bass(midi(root), 1.2), b * BAR, 0.48)
        dry.add(bass(midi(root), 0.7), b * BAR + 2.5 * BEAT, 0.34)
        if b >= 4:
            dry.add(bass(midi(root), 0.5), b * BAR + 3.5 * BEAT, 0.28)
    # bar 7: Bb then C
    dry.add(bass(midi(n('Bb', 1)), 1.2), 6 * BAR, 0.46)
    dry.add(bass(midi(n('C', 2)), 1.2), 6 * BAR + 2 * BEAT, 0.46)

    # marimba plucks (bars 5-7): staccato pattern eighth/sixteenth
    pluck_pat = [0, 2, 1, 3, 2, 3, 1, 2]
    for b in (4, 5):
        chord = bars[b][1]
        for i in range(16):
            if i % 4 == 3 and b == 4:
                continue
            m = chord[pluck_pat[i % 8]] + 12
            dry.add(pluck(midi(m), 0.42), b * BAR + i * BEAT / 4, 0.12 if i % 2 else 0.16, rng.uniform(-0.35, 0.35))
    for i in range(8):
        chord = bars[6][1] if i < 4 else bars[3][1]
        m = chord[pluck_pat[i % 8]] + 12
        dry.add(pluck(midi(m), 0.42), 6 * BAR + i * BEAT / 2, 0.15, rng.uniform(-0.35, 0.35))

    # drums: bars 5-7 (from 10.0s to 17.5s)
    for b in (4, 5, 6):
        t0 = b * BAR
        for beat in range(4):
            tb = t0 + beat * BEAT
            if beat in (0, 2):
                drums.add(kick(), tb, 0.55, 0.0)
            if beat in (1, 3):
                drums.add(snap(), tb, 0.30, 0.12 if beat == 3 else -0.12)
        # shaker eighths with accented offbeats
        for i in range(8):
            ts = t0 + i * BEAT / 2
            g = 0.16 if i % 2 else 0.10
            drums.add(shaker(), ts, g, -0.25 if i % 2 else 0.25)
        if b == 6:
            # little build on last two beats
            for s in range(8):
                drums.add(shaker(0.05, 1.2), t0 + 2 * BEAT + s * BEAT / 8, 0.05 + 0.015 * s, 0.1)

    # chimes / magic (bar 7-8)
    sparkle_notes = [n('F', 6), n('G', 6), n('A', 6), n('C', 7), n('D', 7), n('F', 7), n('A', 7)]
    for i, m in enumerate(sparkle_notes):
        dry.add(chime(midi(m), 2.0), 6 * BAR + i * BEAT / 4, 0.16 + 0.01 * i, -0.5 + 0.16 * i)
    # rising run into the resolve at 17.5s
    run = [n('C', 6), n('D', 6), n('F', 6), n('G', 6), n('A', 6), n('C', 7), n('D', 7), n('F', 7)]
    for i, m in enumerate(run):
        dry.add(chime(midi(m), 1.8), 6 * BAR + 2 * BEAT + i * BEAT / 4, 0.13 + 0.012 * i, -0.4 + 0.1 * i)
    # final resolve shimmer (17.5s → 20s)
    final_chime = [(n('F', 6), 0.0, 0.22, -0.3), (n('A', 6), 0.22, 0.18, 0.2), (n('C', 7), 0.44, 0.18, -0.1), (n('F', 7), 0.7, 0.20, 0.35), (n('A', 7), 1.0, 0.12, -0.25), (n('C', 7), 1.35, 0.10, 0.15)]
    for m, dt, g, pan in final_chime:
        dry.add(chime(midi(m), 2.6), 7 * BAR + dt, g, pan)
    # final music-box cadence: F-C-A-C
    for m, dt, g in [(n('C', 6), 0.0, 0.30), (n('A', 5), 0.31, 0.24), (n('F', 5), 0.62, 0.28), (n('C', 6), 1.25, 0.18), (n('F', 6), 1.56, 0.16)]:
        dry.add(music_box(midi(m), 2.2), 7 * BAR + dt, g, rng.uniform(-0.3, 0.3))

    # ── SFX synced to the film timeline ──
    # bubble pops as companion cards switch (3.5 → 6.92s, every 0.38s), rising pentatonic
    pop_pitches = [n('C', 6), n('D', 6), n('F', 6), n('G', 6), n('A', 6), n('C', 7), n('D', 7), n('F', 7), n('G', 7), n('A', 7)]
    for i in range(10):
        t = 3.5 + i * 0.38 + 0.16
        sfx.add(bubble_pop(pop_pitches[i]), t, 0.10, -0.25 + 0.05 * i)
    # whoosh into stage (10.75s) and into ult (14.25s)
    sfx.add(whoosh(1.0, 300, 4200), 10.62, 0.22, 0.1)
    sfx.add(whoosh(0.9, 500, 7000), 14.2, 0.26, 0.0)
    # ult impact shimmer at 14.55 and echo at 16.6
    for t, g in [(14.52, 0.16), (16.62, 0.12)]:
        for m, pan in [(n('F', 6), -0.4), (n('C', 7), 0.1), (n('F', 7), 0.45)]:
            sfx.add(chime(midi(m), 1.6), t, g, pan)
    # soft pop as Furina lands for finale (17.6s)
    sfx.add(bubble_pop(n('F', 6), 0.16), 17.62, 0.09, -0.3)

    room = reverb(dry.buf, 0.30)
    mix = room + drums.buf * 0.9 + sfx.buf

    # gentle high-pass (remove DC / sub rumble) via first-difference blend
    mix = mix - 0.985 * np.vstack([np.zeros((1, 2)), mix[:-1]])

    # bus: soft compression (tanh), fades
    mix *= 1.0
    mix = np.tanh(mix * 1.7) / 1.45
    t = np.arange(N) / SR
    fade = np.clip(t / 0.04, 0, 1) * np.clip((DUR - t) / 1.1, 0, 1) ** 1.4
    mix *= fade[:, None]
    peak = np.max(np.abs(mix))
    mix *= 0.93 / peak
    return mix


def main() -> None:
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'music.wav')
    mix = build()
    pcm = np.int16(np.clip(mix, -1, 1) * 32767)
    with wave.open(out, 'wb') as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    rms = float(np.sqrt(np.mean(mix ** 2)))
    print(f'wrote {out}  {len(mix)/SR:.2f}s  peak={np.max(np.abs(mix)):.3f}  rms={20*np.log10(rms):.1f} dBFS')


if __name__ == '__main__':
    main()

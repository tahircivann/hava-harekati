"""Cuts the sounds of the game out of public domain recordings (docs/sounds.md lists them).

python3 tools/sounds/cut.py <folder with the recordings as <freesound id>.mp3>   needs ffmpeg and numpy
"""
import subprocess
import sys
from pathlib import Path

import numpy as np

RATE = 44100
SOURCE = Path(sys.argv[1])
TARGET = Path(__file__).parents[2] / 'public' / 'sounds'
# Must match LOOP_SECONDS and SEAM_SECONDS in src/presentation/audio/recordings.ts.
LOOP, SEAM = 3.0, 0.25


def load(name, start=0.0, seconds=None, speed=1.0):
    """One channel, `seconds` long after the change of speed."""
    cut = ['-t', str(seconds * speed + 0.1)] if seconds else []
    raw = subprocess.run(['ffmpeg', '-loglevel', 'error', '-ss', str(start), *cut, '-i', str(SOURCE / f'{name}.mp3'), '-ac', '1', '-ar', str(round(RATE / speed)), '-f', 'f32le', '-'], capture_output=True).stdout
    data = np.frombuffer(raw, '<f4').astype(float)
    return data[: round(seconds * RATE)] if seconds else data


def band(x, low=0.0, high=1e9, soft=0.25):
    """Keeps what lies between two frequencies, with soft edges measured in octaves."""
    spectrum = np.fft.rfft(x)
    octave = np.log2(np.maximum(np.fft.rfftfreq(len(x), 1 / RATE), 1))
    keep = np.ones(len(octave))
    if low > 0:
        keep /= 1 + np.exp((np.log2(low) - octave) / soft * 2)
    if high < RATE:
        keep /= 1 + np.exp((octave - np.log2(high)) / soft * 2)
    return np.fft.irfft(spectrum * keep, len(x))


def ending(x, seconds):
    n = min(len(x), round(seconds * RATE))
    x = x.copy()
    x[-n:] *= np.cos(np.linspace(0, np.pi / 2, n)) ** 2
    return x


def add(into, x, gain=1.0, at=0.0):
    a = round(at * RATE)
    n = min(len(x), len(into) - a)
    into[a : a + n] += x[:n] * gain
    return into


def level(x, peak=0.95):
    return x * peak / np.abs(x).max()


def even(x, seconds):
    """Takes swells out of a recording that passes by."""
    n = round(seconds * RATE)
    power = np.convolve(np.pad(x**2, n, mode='reflect'), np.hanning(n) / np.hanning(n).sum(), 'same')[n:-n]
    return x / np.sqrt(power + 1e-9)


def fading(x, seconds):
    """Lets a sound die away steadily. What came back from hills and walls in the recording would else be heard as an echo."""
    steady = even(x, 0.12)
    t = np.arange(len(x)) / RATE
    # The bang itself stays as it was.
    start = np.minimum(1, np.maximum(0, (t - 0.05) / 0.06))
    level_then = np.sqrt((x[round(0.03 * RATE) : round(0.11 * RATE)] ** 2).mean())
    return x * (1 - start) + steady * level_then * np.exp(-(t - 0.05).clip(0) / seconds) * start


def onsets(x, gap, share=0.45):
    """Where something bangs: jumps in loudness at least `gap` seconds apart."""
    step = RATE // 500
    loud = np.sqrt(np.add.reduceat(x**2, np.arange(0, len(x), step)))
    rise = np.maximum(0, loud[1:] - loud[:-1])
    found = []
    for i in np.argsort(rise)[::-1]:
        if rise[i] < share * rise.max():
            break
        if all(abs(i - j) * step > gap * RATE for j in found):
            found.append(i)
    return [max(0, (i + 1) * step - RATE // 400) / RATE for i in sorted(found)]


def save(name, *channels, quality=5):
    TARGET.mkdir(parents=True, exist_ok=True)
    data = np.stack(channels, 1).astype('<f4')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'f32le', '-ar', str(RATE), '-ac', str(len(channels)), '-i', '-', '-map_metadata', '-1', '-codec:a', 'libmp3lame', '-q:a', str(quality), str(TARGET / f'{name}.mp3')], input=data.tobytes(), check=True)


def loop(name, *channels):
    """Written a little too long: the game blends the end into the start."""
    longest = round((LOOP + SEAM + 0.05) * RATE)
    assert all(len(c) >= longest for c in channels), name
    most = max(np.abs(c[:longest]).max() for c in channels)
    save(name, *(c[:longest] * 0.9 / most for c in channels))


def crack(low):
    """The sharp part of one round fired close by."""
    burst = load('482122')
    start = onsets(burst, 0.06, 0.3)[3]
    return level(ending(band(burst[round(start * RATE) :][: round(0.06 * RATE)], low), 0.045))


def machine_guns():
    burst = load('482122')
    starts = onsets(burst, 0.06, 0.3)
    last = burst[round(starts[-1] * RATE) :]
    heavy = load('249146', 12.48, 0.35)
    for n, start in enumerate(starts[1:7]):
        shot = ending(burst[round(start * RATE) :][: round(0.082 * RATE)], 0.03)
        out = np.zeros(round(0.2 * RATE))
        add(out, shot)
        # What rings on after a shot can only be heard after the last one.
        tail = last[: len(out)].copy()
        ramp = round(0.052 * RATE)
        tail[:ramp] = 0
        tail[ramp : ramp + round(0.03 * RATE)] *= np.linspace(0, 1, round(0.03 * RATE)) ** 0.5
        tail *= np.exp(-np.arange(len(tail)) / RATE / 0.07)
        add(out, tail)
        add(out, ending(level(band(heavy, 0, 130)), 0.25)[: len(out)], 0.45)
        add(out, ending(level(band(heavy, 130, 900)), 0.25)[: len(out)], 0.3)
        save(f'machineGun{n + 1}', level(ending(np.tanh(out * 1.5), 0.11)))


def cannons():
    burst = load('854186')
    for n, start in enumerate(onsets(burst, 0.2)[:3]):
        shot = burst[round(start * RATE) :][: round(0.2 * RATE)]
        shot = level(shot + band(shot, 0, 120) * 1.3 + band(shot, 500) * 0.7)
        add(shot, crack(1500), 0.4)
        save(f'cannon{n + 1}', level(ending(shot, 0.13)))


def rotary_cannon():
    """Pieces out of the middle of a long burst. Played one after the other they are a long burst again."""
    piece, blend = 1 / 18, 0.022
    # It was recorded from the ground, far away. The pilot sits next to it.
    near = crack(1200)
    punch = level(ending(band(load('854186', 0, 0.12), 0, 170), 0.09))
    n = 0
    for start, seconds in ((8.62, 0.5), (10.95, 0.5)):
        burst = even(load('205582', start, seconds), 0.12)
        for at in np.arange(0, seconds - piece - blend, piece * 1.2)[:4]:
            shot = burst[round(at * RATE) :][: round((piece + blend) * RATE)].copy()
            edge = round(blend * RATE)
            shot[:edge] *= np.sin(np.linspace(0, np.pi / 2, edge))
            shot = level(ending(shot, blend))
            for round_fired in range(5):
                add(shot, near, 0.42 - 0.04 * (round_fired % 3), round_fired / 90)
            add(shot, punch, 0.5)
            n += 1
            save(f'gatling{n}', level(ending(np.tanh(shot * 1.3), 0.015)))


def explosions():
    grenade = load('752629', 0, 0.35)
    for n, (name, start, speed) in enumerate((('187767', 0.13, 0.85), ('187767', 6.36, 0.8), ('187767', 0.13, 0.7))):
        whole = load(name, start, 2.6, speed)
        # The crack is over at once, the deep rumble lasts.
        out = ending(fading(band(whole, 700), 0.16) + fading(band(whole, 150, 700), 0.32) + fading(band(whole, 0, 150), 0.6), 1.2)
        out = level(out + band(out, 0, 90) * 0.5 + band(out, 700) * 0.9)
        add(out, ending(grenade, 0.2), 0.9, np.argmax(np.abs(out) > 0.4 * np.abs(out).max()) / RATE)
        save(f'explosion{n + 1}', level(np.tanh(out * 2.6), 0.98))


def rockets():
    save('missile', level(ending(load('854476', 0, 2.6), 1.5), 0.9))
    save('rocket', level(ending(load('854476', 0, 1.3, 1.25), 0.9), 0.9))


def hits():
    series = load('116645')
    starts = onsets(series, 0.2, 0.25)
    for n, start in enumerate(starts[:4]):
        save(f'metal{n + 1}', level(ending(series[round(start * RATE) :][: round(0.36 * RATE)], 0.22), 0.9))
    for n, start in enumerate(starts[4:7]):
        save(f'mark{n + 1}', level(ending(band(series[round(start * RATE) :][: round(0.14 * RATE)], 250), 0.11), 0.6))


def engines():
    long = LOOP + SEAM + 0.1
    merlin = load('276597', 49, long, 1.5)
    # The recording is close to the exhausts, so it lacks the low end that the propeller adds.
    save_as = merlin + band(merlin, 0, 130) * 0.5 + band(merlin, 900) * 1.2
    loop('inline', save_as)
    bomber = load('437850', 118, long, 1.15)
    hiss = load('437825', 44, long)
    loop('radial', bomber / bomber.std() + band(hiss / hiss.std(), 500) * 0.55)
    low = load('437850', 126, long, 1.0)
    loop('twin', hiss / hiss.std() + band(low / low.std(), 0, 220) * 0.9)


def jets():
    long = LOOP + SEAM + 0.1
    roar = [load('437922', at, long) for at in (20, 40)]
    loop('jet', *(x + band(x, 0, 160) * 0.6 for x in roar))
    loop('turbine', band(load('187734', 8, long), 1300))
    loop('afterburner', *(even(load('829068', at, long, 0.8), 0.35) for at in (1.95, 2.25)))


for make in (machine_guns, cannons, rotary_cannon, explosions, rockets, hits, engines, jets):
    make()

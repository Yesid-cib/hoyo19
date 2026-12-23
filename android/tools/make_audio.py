"""Makes the game's audio files, audio/*, from the originals, and their copies for Safari, web/audio/*.

usage: python3 -I android/tools/make_audio.py FOLDER_WITH_THE_ORIGINALS [m4a]      (m4a: only the copies for Safari)

Songs lose their cover art and go to Opus at 72 kbps; the one that came light already (Fairway Breeze) keeps its MP3 data as it is.
Weather loops are cut to a length that comes round without a seam: the end is faded over the beginning, and each file carries
PAD seconds of its own loop on both sides, so that the player may loop anywhere inside. index.html has the same lengths (LOOPS).
Safari plays Ogg only since iOS 18.4: in the web version it gets the same sounds in M4A (AAC), made from the originals too.
"""
import array
import math
import random
import subprocess
import sys
from pathlib import Path

OUT = Path(__file__).resolve().parents[2] / 'audio'
SAFARI = OUT.parent / 'web' / 'audio'
AAC = ['-c:a', 'libfdk_aac', '-movflags', '+faststart', '-map_metadata', '-1']
SR, PAD = 48000, .5
SONGS = {  # file made: (part of the original's name, True to keep its MP3 data)
    'fairway-breeze.mp3': ('Fairway_Breeze', True),
    'green-horizon.ogg': ('Green_Horizon', False),
    'que-suba-la-marea.ogg': ('Que_Suba_La_Marea', False),
    'vieja-escuela.ogg': ('Vieja_Escuela', False),
    'playa-y-rumba.ogg': ('Playa_y_Rumba', False),
    'fuego-en-la-disco.ogg': ('Fuego_en_la_Disco', False),
    'golfito-alegre.ogg': ('Golfito_Alegre', False),
}
FF = ['ffmpeg', '-v', 'error', '-y']


def ff(*a, stdin=None):
    r = subprocess.run([*FF, *a], input=stdin, capture_output=True)
    if r.returncode:
        sys.exit('make_audio: ' + r.stderr.decode()[-600:])
    return r.stdout


def find(folder, part):
    f = [p for p in folder.iterdir() if part in p.name and p.suffix == '.mp3']
    if len(f) != 1:
        sys.exit(f'make_audio: expected 1 file with {part!r} in its name, found {len(f)}')
    return str(f[0])


def read(f, start=0, length=None, af='anull'):
    """Both channels, as lists of floats at SR, through the ffmpeg filter af."""
    a = array.array('f')
    a.frombytes(ff('-ss', str(start), *(['-t', str(length)] if length else []), '-i', f, '-vn', '-af', af, '-ac', '2', '-ar', str(SR), '-f', 'f32le', '-'))
    return [a[0::2], a[1::2]]


def rms(ch):
    return math.sqrt(sum(x * x for c in ch for x in c) / sum(len(c) for c in ch))


def join(parts, fade):
    """The parts one after another, each faded over the end of the last with equal power (they are noise, not in step)."""
    n = int(fade * SR)
    out = [array.array('f', c) for c in parts[0]]
    w = [(math.cos(i / n * math.pi / 2), math.sin(i / n * math.pi / 2)) for i in range(n)]
    for p in parts[1:]:
        for o, c in zip(out, p):
            k = len(o) - n
            for i, (a, b) in enumerate(w):
                o[k + i] = o[k + i] * a + c[i] * b
            o.extend(c[n:])
    return out


def loop(ch, length, fade):
    """A piece of `length` seconds whose end runs into its beginning, with PAD seconds of itself on both sides."""
    n, f, p = int(length * SR), int(fade * SR), int(PAD * SR)
    out = []
    for c in ch:
        if len(c) < n + f:
            sys.exit('make_audio: the loop needs more sound')
        a = array.array('f', c[:n])
        for i in range(f):  # what follows the end fades out over the beginning
            x = i / f * math.pi / 2
            a[i] = c[i] * math.sin(x) + c[n + i] * math.cos(x)
        out.append(a[-p:] + a + a[:p])
    return out


def level(ch, db, peak=.89):
    k = min(10 ** (db / 20) / rms(ch), peak / max(max(abs(x) for x in c) for c in ch))
    return [array.array('f', (x * k for x in c)) for c in ch]


def write(name, ch, kbps, ogg):
    a = array.array('f', bytes(8 * len(ch[0])))
    a[0::2], a[1::2] = ch
    raw = ['-f', 'f32le', '-ar', str(SR), '-ac', '2', '-i', '-']
    if ogg:
        ff(*raw, '-c:a', 'libopus', '-b:a', f'{kbps}k', '-map_metadata', '-1', str(OUT / name), stdin=a.tobytes())
    ff(*raw, *AAC, '-b:a', '128k', str(SAFARI / name.replace('.ogg', '.m4a')), stdin=a.tobytes())


def main():
    if len(sys.argv) not in (2, 3) or sys.argv[2:] not in ([], ['m4a']):
        sys.exit(__doc__)
    src, ogg = Path(sys.argv[1]), len(sys.argv) == 2
    OUT.mkdir(exist_ok=True)
    SAFARI.mkdir(parents=True, exist_ok=True)
    for name, (part, keep) in SONGS.items():
        codec = ['-c:a', 'copy', '-write_xing', '1', '-id3v2_version', '0'] if keep else ['-ar', str(SR), '-c:a', 'libopus', '-b:a', '72k']
        song = ['-i', find(src, part), '-map', '0:a:0', '-map_chapters', '-1']
        if ogg:
            ff(*song, '-map_metadata', '-1', *codec, str(OUT / name))
        if not keep:  # Safari plays MP3
            ff(*song, '-ar', str(SR), *AAC, '-b:a', '96k', str(SAFARI / name.replace('.ogg', '.m4a')))

    # rain: fifteen even minutes in the original, twenty seconds are enough
    write('lluvia.ogg', level(loop(read(find(src, 'lluvia-fuerte'), 300, 22), 20, 1.5), -23), 56, ogg)

    # storm: the original has its own thunder until second 11. Its rain alone lasts 6 s: pieces of it, in no order, make a longer run
    storm = find(src, 'heavy-thunderstorm')
    rain, rnd, parts = read(storm, 13.4, 6.4), random.Random(19), []
    for k in range(8):
        a = int(rnd.uniform(0, 3.2) * SR)
        parts.append(level([c[a:a + int(3.1 * SR)] for c in rain], -20))
    write('tormenta.ogg', level(loop(join(parts, .8), 16, 1.2), -20), 64, ogg)
    far = read(storm, 0, 11.5)
    n = int(2.5 * SR)
    for c in far:  # in over the rain already sounding, and out
        for i in range(n):
            c[-1 - i] *= math.sin(i / n * math.pi / 2)
        for i in range(int(.4 * SR)):
            c[i] *= i / (.4 * SR)
    write('trueno-lejano.ogg', level(far, -17), 56, ogg)

    # the clap starts at once: the half second of silence before it goes
    write('trueno.ogg', level(read(find(src, 'thunder-clap'), .5), -17), 64, ogg)
    # birds: without the rumble under them. Below 64 kbps the two sides of the seam no longer match
    write('pajaros.ogg', level(loop(read(find(src, 'pajaros'), .7, 14, 'highpass=f=400,highpass=f=400'), 13, .9), -30), 64, ogg)
    for d in (OUT, SAFARI):
        for f in sorted(d.iterdir()):
            print(f'{f.name:24} {f.stat().st_size / 1e6:6.2f} MB')
        print(f'total {sum(f.stat().st_size for f in d.iterdir()) / 1e6:.2f} MB')


if __name__ == '__main__':
    main()

"""Composed lines before / after, to look at: per line, the waveform and the pitch track (pYIN, the join measure's
settings) of each tag's render of the same line with the same slot values (voice-joins.cjs --from), the parts' joins
marked, and the pitch / level step at each join (the voice-joins.py measure: median f0 of the last / first 150 ms of
voiced speech either side, active level over 400 ms).
  python -I tools/voice-join-lines.py <dir> <tagA> <tagB> --lines id[:rep],id[:rep],... --png out.png [--title "..."]
(tagB = tagA, or -, for one tag's lines alone)"""
import sys, os, json
import numpy as np
import soundfile as sf
import librosa

args = sys.argv[1:]
def opt(n, d=None):
    return args[args.index(n) + 1] if n in args else d
D, A, B = args[0], args[1], args[2]
B = A if B == '-' else B
PNG, TITLE = opt('--png'), opt('--title', '')
want = [(x.split(':')[0], int(x.split(':')[1]) if ':' in x else 0) for x in opt('--lines').split(',')]
J = {t: {(l['id'], l['rep']): l for l in json.load(open(os.path.join(D, f'joins-{t}.json'), encoding='utf-8'))['lines']} for t in {A, B}}


def track(y, sr):
    # exactly voice-joins.py f0_track (the file read as float32): pYIN's octave choice on creaky frames can follow it
    y16 = librosa.resample(y, orig_sr=sr, target_sr=16000)
    f0, vf, _ = librosa.pyin(y16, fmin=60, fmax=450, sr=16000, frame_length=1024, hop_length=80)
    t = librosa.times_like(f0, sr=16000, hop_length=80)
    return t, np.where(vf, f0, np.nan)


def edge(t, f, lo, hi, side, span=0.15):
    m = (t >= lo) & (t <= hi) & np.isfinite(f)
    if m.sum() < 3:
        return None
    tt, ff = t[m], f[m]
    return float(np.median(ff[tt >= tt.max() - span])) if side == 'end' else float(np.median(ff[tt <= tt.min() + span]))


def level(y, sr, lo, hi, side, win=0.4):
    a, b = int(lo * sr), int(hi * sr); x = y[a:b]; h = int(0.01 * sr); n = len(x) // h
    if n < 6:
        return None
    p = (x[:n * h].reshape(n, h).astype(np.float64) ** 2).mean(1) + 1e-12; db = 10 * np.log10(p)
    on = np.where(db > db.max() - 35)[0]; s, e = on[0], on[-1] + 1; w = int(win / 0.01)
    q = p[max(s, e - w):e] if side == 'end' else p[s:min(e, s + w)]; qd = 10 * np.log10(q)
    return float(10 * np.log10(np.mean(q[qd > qd.max() - 20])))


import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
rows = [(k, t) for k in want for t in ((A, B) if B != A else (A,)) if k in J[t]]
fig, axs = plt.subplots(len(rows), 1, figsize=(13, 2.3 * len(rows)), squeeze=False)
for ax, (k, tag) in zip(axs[:, 0], rows):
    l = J[tag][k]
    y, sr = sf.read(os.path.join(D, l['file']), dtype='float32')
    pad = l.get('pad', 0.0)  # the render's lead-in before the line (part times are from the line's start)
    if y.ndim > 1: y = y.mean(1)
    tt = np.arange(len(y)) / sr
    ax.plot(tt, y, color='0.75', lw=0.4)
    ax.set_ylim(-1, 1); ax.set_yticks([])
    a2 = ax.twinx(); t, f = track(y, sr); y = y.astype(np.float64)
    st = 12 * np.log2(f / 100.0)
    a2.plot(t, st, color='C3' if tag == B else 'C0', lw=1.4)
    a2.set_ylim(-6, 26); a2.set_ylabel('st re 100 Hz', fontsize=7); a2.tick_params(labelsize=7)
    P = l['parts']; steps = []
    for i in range(1, len(P)):
        pa, pb = P[i - 1], P[i]
        a0, a1, b0, b1 = pad + pa['at'], pad + pa['at'] + pa['dur'], pad + pb['at'], pad + pb['at'] + pb['dur']
        ea, sb = edge(t, f, a0, a1, 'end'), edge(t, f, b0, b1, 'start')
        la, lb = level(y, sr, a0, a1, 'end'), level(y, sr, b0, b1, 'start')
        s = None if ea is None or sb is None else 12 * np.log2(sb / ea)
        d = None if la is None or lb is None else lb - la
        steps.append((s, d))
        ax.axvline(b0, color='k', lw=0.8, ls='--')
        ax.text(b0 + 0.02, 0.82, ('%+.1f st' % s if s is not None else 'n/a') + ('  %+.1f dB' % d if d is not None else ''), fontsize=8, color='k',
                bbox=dict(facecolor='white', alpha=0.8, lw=0))
    lab = ' | '.join('%s#%d' % (p['id'].replace('name.host.', 'name.').replace('num.host.', 'num.').replace('ord.host.', 'ord.').replace('pa.end.', ''), p['k']) for p in P)
    ax.set_title('%s  [%s]  "%s"\n%s' % (k[0], tag, l['caption'][:90], lab[:150]), fontsize=8, loc='left')
    ax.set_xlim(0, max(tt[-1], 0.5)); ax.tick_params(labelsize=7)
if TITLE:
    fig.suptitle(TITLE, fontsize=10)
fig.tight_layout(rect=(0, 0, 1, 1 - 0.4 / fig.get_figheight())); fig.savefig(PNG, dpi=80)
print('wrote', PNG)

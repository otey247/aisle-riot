"""Pitch and level steps at the joins of spliced voice lines (renders from tools/voice-joins.cjs).

Pitch (the wave-4 review's method, r3_joins.py): pYIN f0 (60-450 Hz, 16 kHz, 5 ms hop) over the whole rendered
line; at each join the median of the last 150 ms of voiced frames inside the part before it against the first 150 ms
of voiced frames inside the part after it, in semitones (+ = the next part starts higher).
Level, two ways:
  * active: the mean power of the 10 ms frames within 20 dB of the loudest, over the last / first 400 ms of speech in
    each part (scripts/joins.py, the measure the index's per-take `lv` uses);
  * rms150: plain RMS over the last 150 ms of sound before the gap and the first 150 ms after it (the live measure in
    tools/voice-timeline.cjs, which counts a phrase's falling tail).
Join kinds come from the parts' clip kinds: frag, name, num, ord, count, met ("frag>num" is a fragment into a number).

  python -I tools/voice-joins.py <dir> <tag> [<tag2> ...] [--png out.png] [--json out.json] [--title "..."]
Prints a summary per tag (all host joins, the host's number / place joins, the host's name joins, the PA) and, with
two tags, the paired change on the same lines."""
import sys, os, json
import numpy as np
import soundfile as sf
import librosa
from concurrent.futures import ProcessPoolExecutor

args = [a for a in sys.argv[1:]]
def opt(name, d=None):
    if name in args:
        i = args.index(name); v = args[i + 1]; del args[i:i + 2]; return v
    return d
PNG, OJ, TITLE = opt('--png'), opt('--json'), opt('--title', '')
D, TAGS = args[0], args[1:]


def kind(pid):
    h = pid.split('.')[0]
    return h if h in ('name', 'num', 'ord', 'count', 'met') else 'frag'


def f0_track(y, sr):
    y16 = librosa.resample(y, orig_sr=sr, target_sr=16000)
    f0, vf, _ = librosa.pyin(y16, fmin=60, fmax=450, sr=16000, frame_length=1024, hop_length=80)
    return librosa.times_like(f0, sr=16000, hop_length=80), f0, vf


def edge(t, f0, vf, a, b, side, span=0.15):
    m = (t >= a) & (t <= b) & vf & np.isfinite(f0)
    if m.sum() < 3:
        return None
    tt = t[m]
    sel = (tt >= tt.max() - span) if side == 'end' else (tt <= tt.min() + span)
    return float(np.median(12 * np.log2(f0[m][sel] / 100.0)))


def frames(y, sr, hop=0.01):
    h = int(hop * sr)
    n = len(y) // h
    return (y[:n * h].reshape(n, h) ** 2).mean(1) + 1e-12


def active(y, sr, a, b, side, win=0.4):
    """active level over the last / first `win` s of speech inside [a, b] (speech: within 35 dB of the part's peak)"""
    seg = y[int(a * sr):int(b * sr)]
    if len(seg) < int(0.06 * sr):
        return None
    p = frames(seg, sr)
    db = 10 * np.log10(p)
    on = np.where(db > db.max() - 35)[0]
    if not len(on):
        return None
    lo, hi = on[0], on[-1] + 1
    w = int(win / 0.01)
    q = p[max(lo, hi - w):hi] if side == 'end' else p[lo:min(hi, lo + w)]
    qd = 10 * np.log10(q)
    return float(10 * np.log10(np.mean(q[qd > qd.max() - 20])))


def rms150(y, sr, j0, j1, top_db):
    """voice-timeline.cjs: walk out of the gap [j0, j1] to sound within 35 dB of the line's top, then the RMS of the
    150 ms before / after"""
    p = frames(y, sr)
    db = 10 * np.log10(p)
    thr = top_db - 35
    i0, i1 = int(j0 / 0.01), int(j1 / 0.01)
    i0 = min(max(i0, 0), len(db) - 1); i1 = min(max(i1, 0), len(db) - 1)
    while i0 > 0 and db[i0] < thr:
        i0 -= 1
    while i1 < len(db) - 1 and db[i1] < thr:
        i1 += 1
    pre = p[max(0, i0 - 15):i0 + 1]; post = p[i1:i1 + 15]
    if not len(pre) or not len(post):
        return None, None
    return float(10 * np.log10(post.mean()) - 10 * np.log10(pre.mean())), (i1 - i0) * 0.01


def one(job):
    fn, L = job
    y, sr = sf.read(fn, dtype='float32')
    t, f0, vf = f0_track(y, sr)
    top = 10 * np.log10(frames(y, sr).max())
    P, pad, rows = L['parts'], L['pad'], []
    for i in range(len(P) - 1):
        a, b = P[i], P[i + 1]
        a0, a1 = pad + a['at'], pad + a['at'] + a['dur']
        b0, b1 = pad + b['at'], pad + b['at'] + b['dur']
        ea, sb = edge(t, f0, vf, a0, a1, 'end'), edge(t, f0, vf, b0, b1, 'start')
        la, lb = active(y, sr, a0, a1, 'end'), active(y, sr, b0, b1, 'start')
        r150, gap = rms150(y, sr, a1, b0, top)
        rows.append({'line': L['id'], 'rep': L['rep'], 'voice': L['voice'], 'join': i, 'kind': kind(a['id']) + '>' + kind(b['id']),
                     'a': '%s#%d' % (a['id'], a['k']), 'b': '%s#%d' % (b['id'], b['k']),
                     'st': None if ea is None or sb is None else round(sb - ea, 2),
                     'lv': None if la is None or lb is None else round(lb - la, 2),
                     'rms150': None if r150 is None else round(r150, 2), 'gap': None if gap is None else round(gap, 2)})
    return rows


def run(tag):
    j = json.load(open(os.path.join(D, 'joins-%s.json' % tag), encoding='utf-8'))
    jobs = [(os.path.join(D, L['file']), L) for L in j['lines'] if L.get('file')]
    with ProcessPoolExecutor(min(16, os.cpu_count() or 4)) as ex:
        out = [r for rows in ex.map(one, jobs, chunksize=4) for r in rows]
    return out


def stats(v):
    v = np.asarray([x for x in v if x is not None], dtype=float)
    if not len(v):
        return None
    a = np.abs(v)
    return {'n': int(len(v)), 'median': round(float(np.median(v)), 2), 'abs_median': round(float(np.median(a)), 2),
            'abs_p90': round(float(np.percentile(a, 90)), 2), 'share_abs_le3': round(float(np.mean(a <= 3)), 3), 'share_abs_gt6': round(float(np.mean(a > 6)), 3)}


GROUPS = {
    'host: all joins': lambda r: r['voice'] == 'host',
    'host: number / place joins': lambda r: r['voice'] == 'host' and any(k in ('num', 'ord') for k in r['kind'].split('>')),
    'host: into a number / place': lambda r: r['voice'] == 'host' and r['kind'].split('>')[1] in ('num', 'ord'),
    'host: out of a number / place': lambda r: r['voice'] == 'host' and r['kind'].split('>')[0] in ('num', 'ord'),
    'host: name joins': lambda r: r['voice'] == 'host' and 'name' in r['kind'] and not any(k in ('num', 'ord') for k in r['kind'].split('>')),
    'pa: all joins': lambda r: r['voice'] == 'pa',
    'pa: number / count joins': lambda r: r['voice'] == 'pa' and any(k in ('num', 'count') for k in r['kind'].split('>')),
}


def summarize(rows):
    s = {}
    for g, f in GROUPS.items():
        sel = [r for r in rows if f(r)]
        s[g] = {'joins': len(sel), 'pitch_st': stats([r['st'] for r in sel]), 'level_active_db': stats([r['lv'] for r in sel]),
                'level_rms150_db': stats([r['rms150'] for r in sel])}
    kinds = sorted({r['kind'] for r in rows if r['voice'] == 'host'})
    s['host by kind'] = {k: {'pitch_st': stats([r['st'] for r in rows if r['voice'] == 'host' and r['kind'] == k]),
                             'level_active_db': stats([r['lv'] for r in rows if r['voice'] == 'host' and r['kind'] == k])} for k in kinds}
    return s


def fmt(x):
    return '-' if x is None else '|med| %5.2f  p90 %5.2f  (n %d)' % (x['abs_median'], x['abs_p90'], x['n'])


if __name__ == '__main__':
    res, summ = {}, {}
    for tag in TAGS:
        res[tag] = run(tag)
        summ[tag] = summarize(res[tag])
        print('== %s' % tag)
        for g in GROUPS:
            x = summ[tag][g]
            print('  %-30s pitch %s   level(active) %s   level(rms150) %s' % (g, fmt(x['pitch_st']), fmt(x['level_active_db']), fmt(x['level_rms150_db'])))
        for k, x in summ[tag]['host by kind'].items():
            print('    host %-12s pitch %s   level %s' % (k, fmt(x['pitch_st']), fmt(x['level_active_db'])))
    paired = {}
    if len(TAGS) == 2:
        A = {(r['line'], r['rep'], r['join']): r for r in res[TAGS[0]]}
        for g, f in GROUPS.items():
            pr = [(A[(r['line'], r['rep'], r['join'])], r) for r in res[TAGS[1]] if (r['line'], r['rep'], r['join']) in A and f(r)]
            pp = [(a['st'], b['st']) for a, b in pr if a['st'] is not None and b['st'] is not None]
            if pp:
                pp = np.abs(np.array(pp))
                paired[g] = {'n': len(pp), 'before_abs_median': round(float(np.median(pp[:, 0])), 2), 'after_abs_median': round(float(np.median(pp[:, 1])), 2),
                             'improved_share': round(float(np.mean(pp[:, 1] < pp[:, 0] - 0.25)), 3), 'worse_share': round(float(np.mean(pp[:, 1] > pp[:, 0] + 0.25)), 3)}
                print('  paired %-30s |pitch| %.2f -> %.2f  better %.0f%%  worse %.0f%%  (n %d)' % (g, paired[g]['before_abs_median'], paired[g]['after_abs_median'], 100 * paired[g]['improved_share'], 100 * paired[g]['worse_share'], len(pp)))
    if OJ:
        json.dump({'summary': summ, 'paired': paired, 'rows': res}, open(OJ, 'w'), indent=1)
    if PNG:
        import matplotlib
        matplotlib.use('Agg')
        import matplotlib.pyplot as plt
        cols = ['#1f77b4', '#d62728', '#2ca02c', '#9467bd']
        panels = [('host: all joins', 'st', 'pitch step, all host joins (st)'), ('host: number / place joins', 'st', 'pitch step, host number / place joins (st)'),
                  ('host: all joins', 'lv', 'level step (active, 400 ms), all host joins (dB)'), ('pa: all joins', 'st', 'pitch step, all PA joins (st)')]
        fig, ax = plt.subplots(1, 4, figsize=(22, 5.2))
        for i, (g, key, title) in enumerate(panels):
            for c, tag in enumerate(TAGS):
                v = np.sort(np.abs([r[key] for r in res[tag] if GROUPS[g](r) and r[key] is not None]))
                if len(v):
                    ax[i].plot(v, np.linspace(0, 1, len(v)), color=cols[c % 4], lw=1.6, label='%s: median %.2f, p90 %.2f (n %d)' % (tag, np.median(v), np.percentile(v, 90), len(v)))
            lim = 3
            ax[i].axvline(lim, color='green', lw=0.8, ls='--'); ax[i].axhline(0.5, color='k', lw=0.4); ax[i].axhline(0.9, color='k', lw=0.4, ls=':')
            if key == 'st':
                ax[i].axvline(6, color='orange', lw=0.8, ls='--')
            ax[i].set_xlim(0, 14); ax[i].grid(alpha=0.3); ax[i].legend(fontsize=8, loc='lower right'); ax[i].set_title(title, fontsize=10)
            ax[i].set_xlabel('|step|'); ax[i].set_ylabel('share of joins')
        fig.suptitle(TITLE or 'Joins of spliced lines, as the director plays them (pYIN 150 ms edges; active level 400 ms)', fontsize=11)
        fig.tight_layout(); fig.savefig(PNG, dpi=80)

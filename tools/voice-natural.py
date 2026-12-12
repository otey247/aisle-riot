"""The voices' own prosody at phrase boundaries, as a yardstick for the spliced joins.

A spliced line joins takes at phrase boundaries ("Takes the lead with... | 42 boxes. | Smile at camera two."). The
join measure (tools/voice-joins.py: pYIN edge medians over 150 ms, active level over 400 ms) reads a step there even
when the speech is one unbroken take, because a voice falls to the end of a sentence and starts the next one higher
and louder. This tool measures that step INSIDE the pack's unspliced takes (the whole lines and the fragments of more
than one phrase), with the same measure, at every boundary the take's own word times mark:
  * sentence: after a word that ends in . ! or ?
  * clause:   after a word that ends in , : ; or an ellipsis
and, with --joins, sets the spliced joins of a tools/voice-joins.py run beside it, class by class (a join's class is
the closing mark of the part before it).

  python -I tools/voice-natural.py <pack dir> [--joins <joins json from voice-joins.py --json> ...] [--tags a,b]
         [--json out.json] [--png out.png] [--min-gap 0.1]
The pack dir holds vo-index.json and the banks (assets/voice). Needs ffmpeg on the PATH."""
import sys, os, json, re, subprocess
import numpy as np
import librosa
from concurrent.futures import ProcessPoolExecutor

SR, DELAY = 24000, 1105
args = list(sys.argv[1:])


def opt(name, d=None, many=False):
    out = []
    while name in args:
        i = args.index(name); out.append(args[i + 1]); del args[i:i + 2]
    return out if many else (out[0] if out else d)


JOINS, TAGS, OJ, PNG, MIN_GAP = opt('--joins', many=True), opt('--tags'), opt('--json'), opt('--png'), float(opt('--min-gap', '0.1'))
PACK = args[0] if args else '.'


def dec(data):
    p = subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-f', 'mp3', '-i', 'pipe:0', '-f', 'f32le', '-ac', '1', '-ar', str(SR), 'pipe:1'],
                       input=data, capture_output=True, check=True)
    return np.frombuffer(p.stdout, np.float32)[DELAY:]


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


def active(y, sr, a, b, side, win=0.4):
    seg = y[int(a * sr):int(b * sr)]
    if len(seg) < int(0.06 * sr):
        return None
    h = int(0.01 * sr); n = len(seg) // h
    p = (seg[:n * h].reshape(n, h).astype(np.float64) ** 2).mean(1) + 1e-12
    db = 10 * np.log10(p)
    on = np.where(db > db.max() - 35)[0]
    if not len(on):
        return None
    lo, hi = on[0], on[-1] + 1
    w = int(win / 0.01)
    q = p[max(lo, hi - w):hi] if side == 'end' else p[lo:min(hi, lo + w)]
    qd = 10 * np.log10(q)
    return float(10 * np.log10(np.mean(q[qd > qd.max() - 20])))


def cls_of(tok):
    """the boundary class after a word / a part's text: 's' sentence, 'c' clause, None"""
    t = tok.rstrip('"\')] ')
    if re.search(r'(\.\.\.|…)$', t):
        return 'c'
    if re.search(r'[.!?]$', t):
        return 's'
    if re.search(r'[,:;—-]$', t):
        return 'c'
    return None


def one(job):
    key, voice, data, dur, words = job
    y = dec(data)[:int(round(dur * SR))]
    t, f0, vf = f0_track(y, SR)
    rows = []
    for i in range(len(words) - 1):
        c = cls_of(words[i][0])
        if not c:
            continue
        gap = words[i + 1][1] - words[i][2]
        mid = (words[i][2] + words[i + 1][1]) / 2
        ea, sb = edge(t, f0, vf, 0, mid, 'end'), edge(t, f0, vf, mid, dur, 'start')
        la, lb = active(y, SR, 0, mid, 'end'), active(y, SR, mid, dur, 'start')
        rows.append({'take': key, 'voice': voice, 'cls': c, 'after': words[i][0], 'next': words[i + 1][0], 'gap': round(gap, 3),
                     'st': None if ea is None or sb is None else round(sb - ea, 2), 'lv': None if la is None or lb is None else round(lb - la, 2)})
    return rows


def stats(v):
    v = np.asarray([x for x in v if x is not None], dtype=float)
    if not len(v):
        return None
    a = np.abs(v)
    return {'n': int(len(v)), 'median': round(float(np.median(v)), 2), 'abs_median': round(float(np.median(a)), 2), 'abs_p75': round(float(np.percentile(a, 75)), 2),
            'abs_p90': round(float(np.percentile(a, 90)), 2), 'share_abs_gt6': round(float(np.mean(a > 6)), 3)}


def fmt(x):
    return '-' if x is None else 'median %+5.2f  |med| %5.2f  p75 %5.2f  p90 %5.2f  >6: %3.0f%%  (n %d)' % (x['median'], x['abs_median'], x['abs_p75'], x['abs_p90'], 100 * x['share_abs_gt6'], x['n'])


if __name__ == '__main__':
    idx = json.load(open(os.path.join(PACK, 'vo-index.json'), encoding='utf-8'))
    banks = {b: open(os.path.join(PACK, b), 'rb').read() for b in idx['banks']}
    C = idx['clips']
    jobs = []
    for cid, c in C.items():
        if c['kind'] not in ('line', 'frag'):
            continue
        for k, tk in enumerate([c] + (c.get('alt') or [])):
            if any(cls_of(w[0]) for w in tk['words'][:-1]):
                jobs.append(('%s#%d' % (cid, k), c['voice'], banks[c['bank']][tk['off']:tk['off'] + tk['len']], tk['dur'], tk['words']))
    with ProcessPoolExecutor(min(16, os.cpu_count() or 4)) as ex:
        nat = [r for rows in ex.map(one, jobs, chunksize=4) for r in rows]
    out = {'natural': {}, 'spliced': {}, 'rows': nat}
    print('natural boundaries inside %d unspliced takes (pause between the words >= %.2f s):' % (len(jobs), MIN_GAP))
    for v in ('host', 'pa'):
        for c, name in (('s', 'sentence'), ('c', 'clause')):
            sel = [r for r in nat if r['voice'] == v and r['cls'] == c and r['gap'] >= MIN_GAP]
            out['natural']['%s %s' % (v, name)] = {'pitch_st': stats([r['st'] for r in sel]), 'level_db': stats([r['lv'] for r in sel])}
            print('  %-4s %-8s pitch %s' % (v, name, fmt(out['natural']['%s %s' % (v, name)]['pitch_st'])))
            print('  %-4s %-8s level %s' % ('', '', fmt(out['natural']['%s %s' % (v, name)]['level_db'])))
    tags = TAGS.split(',') if TAGS else None
    spl = {}
    for jf in JOINS:
        J = json.load(open(jf, encoding='utf-8'))
        for tag, rows in J['rows'].items():
            if tags and tag not in tags:
                continue
            for r in rows:
                cid = r['a'].rsplit('#', 1)[0]
                r['cls'] = cls_of(C[cid]['text']) if cid in C else None
            spl[tag] = rows
            print('spliced joins, %s:' % tag)
            out['spliced'][tag] = {}
            for v in ('host', 'pa'):
                for c, name in (('s', 'sentence'), ('c', 'clause')):
                    sel = [r for r in rows if r['voice'] == v and r.get('cls') == c]
                    g = {'pitch_st': stats([r['st'] for r in sel]), 'level_db': stats([r['lv'] for r in sel])}
                    out['spliced'][tag]['%s %s' % (v, name)] = g
                    print('  %-4s %-8s pitch %s' % (v, name, fmt(g['pitch_st'])))
                    print('  %-4s %-8s level %s' % ('', '', fmt(g['level_db'])))
    if OJ:
        json.dump(out, open(OJ, 'w'), indent=1)
    if PNG:
        import matplotlib
        matplotlib.use('Agg')
        import matplotlib.pyplot as plt
        cols = ['#d62728', '#1f77b4', '#2ca02c', '#9467bd']
        fig, ax = plt.subplots(2, 4, figsize=(22, 9))
        for i, (v, c, name) in enumerate((('host', 's', 'sentence'), ('host', 'c', 'clause'), ('pa', 's', 'sentence'), ('pa', 'c', 'clause'))):
            for row, (key, unit) in enumerate((('st', 'st'), ('lv', 'dB'))):
                a = ax[row][i]
                x = np.sort([r[key] for r in nat if r['voice'] == v and r['cls'] == c and r['gap'] >= MIN_GAP and r[key] is not None])
                if len(x):
                    a.plot(x, np.linspace(0, 1, len(x)), color='k', lw=2.2, label='inside unspliced takes: median %+.1f, |p90| %.1f (n %d)' % (np.median(x), np.percentile(np.abs(x), 90), len(x)))
                for n, (tag, rows) in enumerate(spl.items()):
                    x = np.sort([r[key] for r in rows if r['voice'] == v and r.get('cls') == c and r[key] is not None])
                    if len(x):
                        a.plot(x, np.linspace(0, 1, len(x)), color=cols[n % 4], lw=1.5, label='spliced, %s: median %+.1f, |p90| %.1f (n %d)' % (tag, np.median(x), np.percentile(np.abs(x), 90), len(x)))
                a.axvline(0, color='k', lw=0.4); a.axhline(0.5, color='k', lw=0.4); a.grid(alpha=0.3); a.legend(fontsize=7, loc='upper left', framealpha=0.9)
                a.set_xlim((-16, 16) if key == 'st' else (-20, 20)); a.set_ylim(-0.02, 1.38); a.set_yticks([0, 0.25, 0.5, 0.75, 1.0])
                a.set_title('%s, %s boundary: %s step (%s; + = the next phrase starts %s)' % (v, name, 'pitch' if key == 'st' else 'level', unit, 'higher' if key == 'st' else 'louder'), fontsize=9)
                a.set_xlabel('step (signed)'); a.set_ylabel('share of boundaries')
        fig.suptitle('Steps at phrase boundaries: the voice inside its own unspliced takes (black) against the spliced joins (pYIN 150 ms edges; active level 400 ms)', fontsize=11)
        fig.tight_layout(); fig.savefig(PNG, dpi=80)

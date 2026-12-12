"""Pictures of a voice-timeline.cjs run, one per scene, to look at.
  python tools/voice-plot.py <timeline_dir> <png_dir> [scene,scene]
Per scene (<png_dir>/<scene>-timeline.png): the voice bus level (10 ms RMS, dBFS) with every line's span (host blue,
PA orange; scheduled to planned end, cut lines end at the cut, a restart or quit ends whatever was talking) and its
clip joins (dotted), the caption strip (when the line's text went up, and each word's reveal as a tick against the
word's spoken start), the mixer's voice ducks on music and crowd (dB), and the master level (50 ms RMS). Also <png_dir>/<scene>-spectrogram.png (ffmpeg
showspectrumpic of the master). Needs numpy, soundfile, matplotlib and ffmpeg."""
import os, sys, json, subprocess
import numpy as np
import soundfile as sf
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt


def env_db(x, sr, win=0.01):
    h = int(sr * win)
    n = len(x) // h
    if n == 0:
        return np.zeros(0), np.zeros(0)
    y = x[:n * h].reshape(n, h)
    return np.arange(n) * win, 10 * np.log10(np.mean(y ** 2, axis=1) + 1e-12)


def main():
    tdir, pdir = sys.argv[1], sys.argv[2]
    want = set(sys.argv[3].split(',')) if len(sys.argv) > 3 else None
    os.makedirs(pdir, exist_ok=True)
    o = json.load(open(os.path.join(tdir, 'timeline.json'), encoding='utf-8'))
    log, caps, ducks = o['log'], o['caps'], o.get('ducks', [])
    sched = [e for e in log if e['ev'] == 'scheduled']
    cuts = [e for e in log if e['ev'].startswith('cut') or e['ev'] == 'paused']
    scenes = [e['t'] for e in log if e['ev'] == 'scene']  # restart / quit: whatever was talking fades out (~0.1 s)
    for sc in o['scenes']:
        if want and sc['name'] not in want:
            continue
        t0, t1 = sc['t0'], sc['t1']
        m, sr = sf.read(os.path.join(tdir, sc['name'] + '.wav'), dtype='float32')
        v, _ = sf.read(os.path.join(tdir, sc['name'] + '-vox.wav'), dtype='float32')
        fig, ax = plt.subplots(4, 1, figsize=(16, 9.5), sharex=True, gridspec_kw={'height_ratios': [3, 1.2, 1.6, 1.6]})
        tv, dv = env_db(v, sr)
        ax[0].plot(t0 + tv, dv, lw=0.6, color='#333')
        ax[0].set_ylim(-90, 0); ax[0].set_ylabel('voice bus dBFS')
        for e in sched:
            if e['start'] > t1 or e['end'] < t0:
                continue
            end = e['end']
            for c in cuts:
                if c.get('line') == e['line'] and c['t'] >= e['t'] and c.get('end') is not None and c['end'] < end:
                    end = c['end']; break
            for ts in scenes:
                if e['t'] <= ts < end:
                    end = ts + 0.1; break
            if end <= e['start']:
                continue  # dropped before it started
            col = '#1f77b4' if e.get('src') == 'host' else '#ff7f0e'
            ax[0].axvspan(e['start'], end, color=col, alpha=0.12)
            ax[0].text(e['start'], -8, e['line'], fontsize=7, color=col, va='top')
            for p in (e.get('parts') or [])[1:]:
                ax[0].axvline(p[1], color=col, ls=':', lw=0.8)
            # caption: text up, words revealed
            words = ' '.join(w[0] for w in e.get('words') or [])
            up = next((c for c in caps if c['t'] >= e['start'] - 0.25 and c['vis'] and c['text'] == words), None)
            if up:
                ax[1].plot([up['t']], [1], 'v', color=col, ms=6)
                for k, w in enumerate(e.get('words') or []):
                    if w[1] >= end:
                        break
                    r = next((c for c in caps if c['t'] >= up['t'] and c['text'] == words and c['shown'] >= k + 1), None)
                    ax[1].plot([w[1], w[1]], [0.05, 0.45], color='#888', lw=0.8)
                    if r:
                        ax[1].plot([r['t'], r['t']], [0.5, 0.95], color=col, lw=0.8)
        vis = [(c['t'], 1 if c['vis'] else 0) for c in caps if t0 - 1 <= c['t'] <= t1]
        if vis:
            ax[1].step([x[0] for x in vis], [x[1] * 1.1 for x in vis], where='post', color='#2ca02c', lw=0.8)
        ax[1].set_ylim(0, 1.2); ax[1].set_yticks([]); ax[1].set_ylabel('caption\n(grey: spoken,\ncolour: shown)', fontsize=8)
        # the sampler records changes only: carry the value from before the scene in, and the last one out to its end
        before = [x for x in ducks if x[0] < t0]
        d = ([[t0, before[-1][1], before[-1][2]]] if before else []) + [x for x in ducks if t0 <= x[0] <= t1]
        if d:
            d.append([t1, d[-1][1], d[-1][2]])
            tt = [x[0] for x in d]
            ax[2].step(tt, [20 * np.log10(max(1e-4, x[1])) for x in d], where='post', label='music duck', color='#9467bd')
            ax[2].step(tt, [20 * np.log10(max(1e-4, x[2])) for x in d], where='post', label='crowd duck', color='#8c564b')
            ax[2].legend(loc='lower right', fontsize=7)
        ax[2].set_ylim(-10, 1); ax[2].set_ylabel('voice duck dB')
        tm, dm = env_db(m.mean(axis=1) if m.ndim > 1 else m, sr, 0.05)
        ax[3].plot(t0 + tm, dm, lw=0.7, color='#d62728', label='master')
        mu = os.path.join(tdir, 'timeline.json')
        ax[3].set_ylim(-70, 0); ax[3].set_ylabel('master dBFS (50 ms)'); ax[3].set_xlabel('audio clock (s)')
        L = sc.get('loud') or {}
        fig.suptitle('%s: master %s LUFS-I, true peak %s dBTP, LRA %s LU' % (sc['name'], L.get('I'), L.get('TP'), L.get('LRA')), fontsize=11)
        ax[0].set_xlim(t0, t1)
        fig.tight_layout()
        fig.savefig(os.path.join(pdir, sc['name'] + '-timeline.png'), dpi=90)
        plt.close(fig)
        subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-i', os.path.join(tdir, sc['name'] + '.wav'), '-lavfi',
                        'showspectrumpic=s=1400x520:legend=1:scale=log:fscale=log:color=intensity:drange=100', '-frames:v', '1',
                        os.path.join(pdir, sc['name'] + '-spectrogram.png')], check=False)
        print('wrote', sc['name'])


if __name__ == '__main__':
    main()

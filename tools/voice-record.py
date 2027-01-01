"""Records new lines for the host (and contestants' names for the store PA) from a sheet (tools/voice-sheets/*.json) and
adds them to the voice pack.

Both are synthetic voices designed for this game with Qwen3-TTS VoiceDesign. New lines are rendered with the same model
family's Base model, cloning only that voice's own shipped clips (the sheet's `refs`, `refsPa`): never a real person.

  python tools/voice-record.py render <sheet> --work DIR [--takes 4] [--only prefix]
  python tools/voice-record.py pick   <sheet> --work DIR            every take measured, the best chosen (report.json)
  python tools/voice-record.py pack   <sheet> --work DIR            the bank, vo-index.json and the credits

Needs qwen-tts, faster-whisper, librosa, scipy, pyloudnorm and ffmpeg (libmp3lame), and the two models in the Hugging
Face cache (Qwen/Qwen3-TTS-12Hz-1.7B-Base, Systran/faster-whisper-small.en). Runs on a CPU: about 15 s of speech a
minute on four cores, longer batches faster. A take ships only if a recogniser reads it back word for word, and its
voice match, pace, pitch and pauses are inside the range of the clips already shipped.

Sheet: `clips` id -> {text (the caption), say (the words to read, when they differ), kind ("frag": part of a line;
"name": a contestant's name, name.<host|pa>.<name>.<inflection>; otherwise the clip is a line of its own), cue (an announcement that comes in this many seconds after its call, without
the store chime)}; `{d}` in an id or a text takes every value in `each.d`; `metres` adds the
distances ("18.6 metres."). `lines` id -> parts: a clip id or a slot, {a!} {a.} {a?} by the name's inflection, {m.} the
distance. {n.} a box
count, {count.} a number of contestants (clips count.host.N); {parts, cue} for a line with a cue. `calls` the simulation's own strings -> the line that speaks them (`you`: when
the name is "You"; {*} is any words, and a letter before ? may be missing).
"""
import sys, os, re, json, glob, subprocess, hashlib, time
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VOICE = os.path.join(ROOT, 'assets', 'voice')
SR = 24000
args = sys.argv[1:]
def opt(n, d=None): return args[args.index(n) + 1] if n in args else d
CMD, SHEET, WORK = args[0], json.load(open(args[1], encoding='utf-8')), opt('--work')
IDX = json.load(open(os.path.join(VOICE, 'vo-index.json'), encoding='utf-8'))
PRIME = IDX['prime']
RAW = os.path.join(WORK, 'raw'); os.makedirs(RAW, exist_ok=True)

# ---------- the sheet ----------
ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split()
TENS = '_ _ twenty thirty forty fifty sixty seventy eighty ninety'.split()
def number(n): return ONES[n] if n < 20 else TENS[n // 10] + ('' if n % 10 == 0 else '-' + ONES[n % 10])
def slug(s): return re.sub(r'\s+', '-', s.lower())

def clips():
    out = {}
    for cid, c in SHEET['clips'].items():
        for d in (SHEET['each']['d'] if '{d}' in cid else [None]):
            f = (lambda s: s.replace('{d}', d)) if d else (lambda s: s)
            out[cid.replace('{d}', slug(d)) if d else cid] = {'text': f(c['text']), 'say': f(c.get('say', c['text'])), 'kind': c.get('kind', 'line'), **({'cue': c['cue']} if 'cue' in c else {})}
    m = SHEET.get('metres')
    if m:
        for t in range(round(m['from'] * 10), round(m['to'] * 10) + 1):
            a, b = divmod(t, 10)
            out[f'met.host.{a}.{b}'] = {'text': f'{a}.{b} metres.', 'say': (number(a) + ' point ' + number(b) + ' metres.').capitalize(), 'kind': 'met'}
    return out
CLIPS = clips()
def voice(cid): return 'pa' if cid.startswith(('name.pa.', 'pa.')) else 'host'

# ---------- audio ----------
_banks = {}
def shipped(cid, k=0):
    """A clip of the pack as the game plays it."""
    c = IDX['clips'][cid]; t = c if k == 0 else c['alt'][k - 1]; n = c['bank']
    if n not in _banks: _banks[n] = open(os.path.join(VOICE, n), 'rb').read()
    y = decode(_banks[n][t['off']:t['off'] + t['len']]); a = round(PRIME * SR)
    return y[a:a + round(t['dur'] * SR)]
def decode(b):
    p = subprocess.run(['ffmpeg', '-v', 'error', '-f', 'mp3', '-i', 'pipe:0', '-f', 'f32le', '-ac', '1', '-ar', str(SR), 'pipe:1'], input=b, capture_output=True, check=True)
    return np.frombuffer(p.stdout, dtype=np.float32)
def encode(y):
    # a stream that decodes on its own: CBR, no Xing / LAME header, no tags (the index's `format`)
    p = subprocess.run(['ffmpeg', '-v', 'error', '-f', 'f32le', '-ac', '1', '-ar', str(SR), '-i', 'pipe:0', '-c:a', 'libmp3lame', '-b:a', '56k', '-write_xing', '0',
                        '-id3v2_version', '0', '-write_id3v1', '0', '-f', 'mp3', 'pipe:1'], input=y.astype(np.float32).tobytes(), capture_output=True, check=True)
    assert len(p.stdout) % 168 == 0 and p.stdout[0] == 0xFF, 'not whole 168-byte frames'
    return p.stdout

def frames_db(y, h=120):
    n = len(y) // h
    return 10 * np.log10((y[:n * h].reshape(n, h) ** 2).mean(1) + 1e-12)
def trim(y, head=0.04, tail=0.04):
    """40 ms of room either side of the speech, faded."""
    db = frames_db(y); on = np.where(db > db.max() - 42)[0]; a, b = on[0] * 120, (on[-1] + 1) * 120
    y = np.concatenate([np.zeros(SR // 10, np.float32), y, np.zeros(SR // 10, np.float32)]); a += SR // 10; b += SR // 10
    z = y[a - round(head * SR):b + round(tail * SR)].copy(); i, o = round(.012 * SR), round(.03 * SR)
    z[:i] *= np.linspace(0, 1, i); z[-o:] *= np.linspace(1, 0, o)
    return z

def f0(y):
    import librosa
    z = librosa.resample(y, orig_sr=SR, target_sr=16000)
    f, _, _ = librosa.pyin(z, fmin=60, fmax=450, sr=16000, frame_length=1024, hop_length=80)
    return f[~np.isnan(f)]
def edges(y):
    """The index's per-take measures: pitch over the first / last 150 ms of voiced speech, level over 400 ms of speech."""
    f = f0(y); p = [round(float(np.median(x)), 1) if len(x) >= 6 else None for x in (f[:30], f[-30:])]
    db = frames_db(y, 240); on = db[db > db.max() - 20]
    lv = [round(float(10 * np.log10((10 ** (x / 10)).mean())), 1) for x in (on[:40], on[-40:])]
    return p, lv, (float(np.median(f)) if len(f) else 0.0)
BANDS = [80, 160, 315, 630, 1250, 2500, 5000, 8000, 11000]
def spectrum(y):
    import librosa
    s = np.abs(librosa.stft(y, n_fft=1024, hop_length=256)) ** 2; on = s.sum(0) > s.sum(0).max() * 1e-3
    s = s[:, on].mean(1); fr = np.linspace(0, SR / 2, 513)
    e = np.array([10 * np.log10(s[(fr >= a) & (fr < b)].mean() + 1e-12) for a, b in zip(BANDS, BANDS[1:])])
    return e - e[1:6].mean()

# ---------- words ----------
def words(s):
    say = lambda n: number(n).replace('-', ' ')
    s = s.lower().replace('\u2019', "'").replace('-', ' ').replace('2004', 'two thousand and four')
    s = re.sub(r'(\d)\s*m\b', r'\1 metres', s)  # "22.7 m"
    s = re.sub(r'(\d+)\s*\.\s*(\d)\b', lambda m: say(int(m[1])) + ' point ' + say(int(m[2])), s)
    s = re.sub(r'\b([1-9])00\b', lambda m: say(int(m[1])) + ' hundred', s)
    s = re.sub(r'\d+', lambda m: say(int(m[0])) if int(m[0]) < 100 else m[0], s)
    s = re.sub(r"[^a-z' ]+", ' ', s).replace("'", '')
    for heard, same in ((r'meter', 'metre'), (r'liter', 'litre'), (r'kart', 'cart'), (r'cheque', 'check'), (r'bye', 'by'), (r'through', 'threw'), (r'isle', 'aisle'), (r'in to', 'into'), (r'peek', 'peak'), (r'whos', 'whose'), (r'any more', 'anymore'), (r'fae|fay', 'faye'), (r'wren', 'ren')): s = re.sub(rf'\b{heard}(s?)\b', rf'{same}\1', s)  # one sound, two spellings
    s = re.sub(r'\b(front|glow|loose)(runner|box)', r'\1 \2', s).replace('box is', 'boxes')
    return s.split()
class Ears:
    def __init__(self):
        from faster_whisper import WhisperModel
        p = glob.glob(os.path.join(os.environ.get('HF_HOME', os.path.expanduser('~/.cache/huggingface')), 'hub/models--Systran--faster-whisper-small.en/snapshots/*'))[0]
        self.w = WhisperModel(p, device='cpu', compute_type='int8', cpu_threads=4)
    def __call__(self, y, glossary=None):
        """[word, start, end, confidence]. glossary: the names a player would know (the store's departments)."""
        import librosa
        z = librosa.resample(np.concatenate([y, np.zeros(SR // 4, np.float32)]), orig_sr=SR, target_sr=16000)
        segs, _ = self.w.transcribe(z, beam_size=5, word_timestamps=True, language='en', condition_on_previous_text=False, initial_prompt=glossary)
        out = []
        for x in (x for s in segs for x in s.words):
            t = x.word.strip()
            if out and re.match(r'\.\d', t): out[-1][0] += t; out[-1][2] = float(x.end)  # "18", ".6"
            else: out.append([t, float(x.start), float(x.end), float(x.probability)])
        return out
def caption_words(text, heard, dur):
    """The caption's own words with the recogniser's times: both split into spoken words and walked side by side."""
    # how many spoken words each token adds, counted on the text so far: "glowbox", "is" are "glow", "boxes" (2, 0)
    def adds(tokens):
        n = [len(words(' '.join(tokens[:k]))) for k in range(len(tokens) + 1)]
        return [max(0, b - a) for a, b in zip(n, n[1:])]
    at = []
    for (t, a, b, _), n in zip(heard, adds([h[0] for h in heard])):
        if n: at += [[a + (b - a) * i / n, a + (b - a) * (i + 1) / n] for i in range(n)]
        elif at: at[-1][1] = b
    out, i, toks = [], 0, text.split()
    for t, n in zip(toks, adds(toks)):
        if n: a, b = at[i][0], at[min(i + n, len(at)) - 1][1]
        else:  # its sound is the end of the word before ("box is")
            a = b = (out[-1][1] + out[-1][2]) / 2; b, out[-1][2] = out[-1][2], a
        out.append([t, round(a, 3), round(b, 3)]); i += n
    out[0][1] = 0.04; out[-1][2] = round(max(out[-1][1] + 0.08, dur - 0.05), 3)
    for x, z in zip(out, out[1:]): x[2] = min(x[2], z[1])
    for k, x in enumerate(out):  # a word the recogniser gave no length: up to the next one, or back towards the last
        if x[2] - x[1] < .04: x[2] = min(x[1] + .4, out[k + 1][1] if k + 1 < len(out) else dur)
        if x[2] - x[1] < .04: x[1] = round(max(x[2] - .25, out[k - 1][2] if k else .04), 3)
    return out

# ---------- render ----------
def reference(k, n=9, v='host'):
    r = SHEET['refs' if v == 'host' else 'refsPa']; ids = (r[k % len(r):] + r[:k % len(r)])[:n]; gap = np.zeros(round(.28 * SR), np.float32)
    return np.concatenate([np.concatenate([shipped(i), gap]) for i in ids]), ' '.join(IDX['clips'][i]['text'] for i in ids)
def model():
    import torch
    from qwen_tts import Qwen3TTSModel
    torch.set_num_threads(os.cpu_count() or 4)
    p = glob.glob(os.path.join(os.environ.get('HF_HOME', os.path.expanduser('~/.cache/huggingface')), 'hub/models--Qwen--Qwen3-TTS-12Hz-1.7B-Base/snapshots/*'))[0]
    return Qwen3TTSModel.from_pretrained(p, device_map='cpu', dtype=torch.bfloat16, attn_implementation='sdpa')
def few_at_a_time(m, ref):
    """The package turns a whole batch into sound at once, each clip behind the full reference: gigabytes for a few long
    lines. Six at a time behind the reference's last 8 s come out the same (the difference is 38 dB down, under what the
    package's half precision costs: the decoder runs in full here); the part left out is silence the caller cuts."""
    tok = m.model.speech_tokenizer; tok.model.float(); whole = getattr(tok, '_whole', tok.decode); tok._whole = whole; skip = max(0, ref - 100)
    def decode(items):
        out, sr = [], SR
        for i in range(0, len(items), 6):
            part = items[i:i + 6]; ws, sr = whole([{'audio_codes': x['audio_codes'][skip:]} for x in part])
            for x, w in zip(part, ws): out.append(np.concatenate([np.zeros(round(len(w) / (len(x['audio_codes']) - skip) * skip), np.float32), w]))
        return out, sr
    tok.decode = decode
def raw(cid, k): return os.path.join(RAW, f'{cid}#{k}.wav')
def render():
    import torch, soundfile as sf
    m, only, t0 = model(), opt('--only', ''), time.time()
    # --until N: another take only for the clips with fewer than N good ones so far (after a `pick`)
    rp = os.path.join(WORK, 'report.json'); rep = json.load(open(rp)) if '--until' in args and os.path.exists(rp) else {}
    good = lambda c: sum(k.rsplit('#', 1)[0] == c and r['ok'] for k, r in rep.items() if k[0] != '_')
    done = {c for c in CLIPS if good(c) >= int(opt('--until', 99))}
    for k in range(int(opt('--takes', 4))):
        for v, met in (('host', False), ('host', True), ('pa', False)):  # the distances are a breath each: one reference clip is enough for them
            todo = [c for c in CLIPS if c.startswith(only) and c not in done and voice(c) == v and (CLIPS[c]['kind'] == 'met') == met and not os.path.exists(raw(c, k))]
            if not todo: continue
            ref, txt = reference(k, 1 if met else 9, v); prompt = m.create_voice_clone_prompt(ref_audio=(ref, SR), ref_text=txt)
            few_at_a_time(m, len(prompt[0].ref_code)); todo.sort(key=lambda c: len(CLIPS[c]['say']))
            while todo:
                n = 48 if met else 20; batch, todo = todo[-n:], todo[:-n]
                torch.manual_seed(int(hashlib.sha1((batch[0] + str(k)).encode()).hexdigest()[:7], 16))
                says = [CLIPS[c]['say'] for c in batch]
                w, sr = m.generate_voice_clone(text=says, language=['English'] * len(says), voice_clone_prompt=prompt * len(says), max_new_tokens=int(25 + max(map(len, says)) * 1.25))
                assert sr == SR
                for c, y in zip(batch, w): sf.write(raw(c, k), y, SR)
                print(f'take {k}: {len(todo)} left, {time.time() - t0:.0f} s', flush=True)

# ---------- pick ----------
# least voice match; words a second. A name is half a second of sound, so even the shipped ones match their own voice less
# closely (0.942 at worst); the store PA's pitch is higher, and a name on its own can go anywhere in its range
GATE = {'line': (0.972, 1.7, 4.6), 'frag': (0.962, 1.5, 5.5), 'met': (0.955, 2.2, 5.6), 'name': (0.938, 1.35, 2.4)}
PITCH = {'host': (82, 165), 'pa': (150, 290), 'host name': (60, 240)}
def pick():
    import soundfile as sf
    m, ears = model(), Ears()
    def emb(y):
        e = m.model.extract_speaker_embedding(audio=y.astype(np.float32), sr=SR).float().cpu().numpy().ravel(); return e / np.linalg.norm(e)
    sample = lambda v, every: [k for k in IDX['clips'] if k.startswith(v + '.') and 2 < IDX['clips'][k]['dur'] < 7][::every][:36]
    host = sample('host', 9); cen = {}
    for v, ks in (('host', host), ('pa', sample('pa', 2) if any(voice(c) == 'pa' for c in CLIPS) else [])):
        if ks: cen[v] = np.mean([emb(shipped(k)) for k in ks], 0); cen[v] /= np.linalg.norm(cen[v])
    old = np.mean([spectrum(shipped(k)) for k in host], 0)
    only = opt('--only', ''); rep_path = os.path.join(WORK, 'report.json'); rep = json.load(open(rep_path)) if os.path.exists(rep_path) else {}
    rep['_old'] = old.tolist()
    for f in sorted(glob.glob(os.path.join(RAW, '*.wav'))):
        key = os.path.basename(f)[:-4]; cid = key.rsplit('#', 1)[0]
        if key in rep or cid not in CLIPS or not cid.startswith(only): continue
        c = CLIPS[cid]; y = trim(sf.read(f, dtype='float32')[0]); dur = len(y) / SR; heard = ears(y)
        want, got = words(c['say']), words(' '.join(h[0] for h in heard))
        if want != got and 'glossary' in SHEET:
            again = ears(y, SHEET['glossary'])
            if words(' '.join(h[0] for h in again)) == want: heard, got = again, want
        db = frames_db(y, 240); quiet = db < db.max() - 34; run = best = 0
        for q in quiet[6:-6]: run = run + 1 if q else 0; best = max(best, run)
        sim, (p, lv, med), wps = float(emb(y) @ cen[voice(cid)]), edges(y), len(want) / dur
        lo, slow, fast = GATE[c['kind']]; low, high = PITCH['host name' if cid.startswith('name.host.') else voice(cid)]; why = []
        if want != got: why.append('words: ' + ' '.join(got))
        if sim < lo: why.append(f'voice {sim:.3f}')
        if not slow <= wps <= fast: why.append(f'pace {wps:.1f}')
        if best * .01 > 1.0: why.append(f'pause {best * .01:.2f}')
        if (med or c['kind'] != 'name') and not low <= med <= high: why.append(f'pitch {med:.0f}')
        if c['kind'] == 'name' and c['say'].endswith('?') != (heard[-1][0].endswith('?') if heard else False): why.append('tone')  # a question has to sound like one
        rep[key] = {'ok': not why, 'why': why, 'dur': round(dur, 3), 'sim': round(sim, 4), 'wps': round(wps, 2), 'f0': p, 'lv': lv, 'med': round(med, 1), 'conf': round(float(np.mean([h[3] for h in heard])) if heard else 0, 3),
                    'spec': spectrum(y).round(2).tolist(), 'heard': heard}
        if len(rep) % 20 == 0: json.dump(rep, open(rep_path, 'w')); print(len(rep), flush=True)
    json.dump(rep, open(rep_path, 'w'))
    takes = {}
    for k, r in rep.items():
        if k[0] != '_': takes.setdefault(k.rsplit('#', 1)[0], []).append((k, r))
    R = [r for k, r in rep.items() if k[0] != '_']
    print(f"{len(R)} takes, {sum(r['ok'] for r in R)} pass; clips without one: {[c for c in CLIPS if not any(r['ok'] for _, r in takes.get(c, []))]}")
    from collections import Counter
    print(Counter(w.split(':')[0].split(' ')[0] for r in R for w in r['why']))

# ---------- pack ----------
def join_cost(a, b):  # as src/client/vo/bank.ts joinCost
    c = abs(12 * np.log2(b['f0'][0] / a['f0'][1])) if a['f0'][1] and b['f0'][0] else 3
    return c + .3 * max(0, abs(b['lv'][0] - a['lv'][1]) - 2)
PART = re.compile(r'^\{(\w+)([!.?])\}$'); INFL = {'!': 'ex', '.': 'st', '?': 'q'}
def pack():
    import soundfile as sf, pyloudnorm
    from scipy.signal import firwin2, fftconvolve, resample_poly
    rep = json.load(open(os.path.join(WORK, 'report.json'))); old = np.array(rep.pop('_old')); I = json.loads(json.dumps(IDX)); bank = SHEET['bank']
    for cid in [k for k, c in I['clips'].items() if c['bank'] == bank]: del I['clips'][cid]
    ok = {c: [(k, r) for k, r in rep.items() if k.rsplit('#', 1)[0] == c and r['ok']] for c in CLIPS}
    assert all(ok.values()), [c for c in CLIPS if not ok[c]]
    # the parts that meet: names from the pack, this sheet's own clips and distances
    names = {i: [t for k, c in I['clips'].items() if k.startswith('name.host.') and k.endswith('.' + i) for t in [c, *c.get('alt', [])]] for i in ('ex', 'st', 'q')}
    near = {}
    nums = [t for k, c in I['clips'].items() if k.startswith('num.host.') for t in [c, *c.get('alt', [])]]
    own = lambda pre: [r for c in CLIPS if c.startswith(pre) for _, r in ok[c]] or [t for k, c in I['clips'].items() if k.startswith(pre) for t in [c, *c.get('alt', [])]]  # this sheet's, else the pack's
    pool = lambda p: (own('met.host.') if p == '{m.}' else own('count.host.') if p == '{count.}' else nums if p == '{n.}' else names[INFL[PART.match(p)[2]]] if PART.match(p) else [r for _, r in ok[p]])
    lines = {k: v if isinstance(v, dict) else {'parts': v} for k, v in SHEET['lines'].items()}
    for parts in (l['parts'] for l in lines.values()):
        for a, b in zip(parts, parts[1:]): near.setdefault(a, ([], []))[1].append(b); near.setdefault(b, ([], []))[0].append(a)
    pools = {p: pool(p)[::max(1, len(pool(p)) // 60)] for p in near}
    def score(cid, r):
        pre, post = near.get('{m.}' if CLIPS[cid]['kind'] == 'met' else '{count.}' if cid.startswith('count.host.') else cid, ([], []))
        j = [np.mean([join_cost(x, r) for x in pools[p]]) for p in pre] + [np.mean([join_cost(r, x) for x in pools[p]]) for p in post]
        return (np.mean(j) if j else 0) - 120 * r['sim'] - 6 * r['conf']
    chosen = {c: sorted(ok[c], key=lambda kr: score(c, kr[1]))[:2 if CLIPS[c]['kind'] in ('frag', 'name') else 1] for c in CLIPS}
    json.dump({c: [k for k, _ in v] for c, v in chosen.items()}, open(os.path.join(WORK, 'chosen.json'), 'w'), indent=1)  # which takes shipped
    # the takes come out a little duller than the shipped host (they were cloned from compressed clips): one gentle
    # treble correction for the whole bank, 7 dB at most
    long = [r['spec'] for v in chosen.values() for _, r in v if r['dur'] > 1.6]
    if len(long) < 8: long = [r['spec'] for v in ok.values() for _, r in v if r['dur'] > 1.6]  # (one short sheet: every good take counts)
    d = old - np.mean(long, 0)
    gain = np.clip(np.where(np.arange(8) < 5, 0, d), 0, 7); mid = [np.sqrt(a * b) for a, b in zip(BANDS, BANDS[1:])]
    print('treble correction (dB)', dict(zip([round(x) for x in mid], gain.round(1))))
    fir = firwin2(255, [0, *mid, SR / 2], 10 ** (np.array([0, *gain, gain[-1]]) / 20), fs=SR)
    meter = pyloudnorm.Meter(SR); cal = I['calib']; data = bytearray(open(os.path.join(VOICE, 'vo-host-lines.mp3'), 'rb').read()[cal['off']:cal['off'] + cal['len']]); n = 0; lufs = []
    for cid, takes in chosen.items():
        c = CLIPS[cid]; entry = None
        for key, r in takes:
            y = trim(fftconvolve(trim(sf.read(os.path.join(RAW, key + '.wav'), dtype='float32')[0]), fir, 'same').astype(np.float32))
            y = y * 10 ** ((I['loudness']['target_lufs'] - meter.integrated_loudness(np.concatenate([y, y]) if len(y) < SR else y)) / 20)
            # what still peaks over the ceiling is turned down for a few milliseconds, not clipped
            top = 10 ** ((I['loudness']['true_peak_max_dbtp'] - .6) / 20); up = np.abs(resample_poly(y, 4, 1)).reshape(-1, 4).max(1)[:len(y)]
            g = np.minimum(1, top / np.maximum(up, 1e-9)); w = 97
            g = np.lib.stride_tricks.sliding_window_view(np.pad(g, w, constant_values=1), 2 * w + 1).min(1); g = np.convolve(np.pad(g, w // 2, mode='edge'), np.ones(w) / w, 'valid')
            y = (y * g[:len(y)]).astype(np.float32); lufs.append(meter.integrated_loudness(np.concatenate([y, y])))
            b = encode(np.concatenate([y, np.zeros(720, np.float32)])); dur = len(y) / SR; back = decode(b)
            assert len(back) >= round((PRIME + dur) * SR), key
            z = back[round(PRIME * SR):][:len(y)]; p, lv, _ = edges(z)
            at, far, k = round(PRIME * SR), 1100, y[:SR]; seg = np.pad(back, far)[at:at + len(k) + 2 * far]  # the clip against itself, up to 46 ms either way
            en = np.sqrt(np.convolve(seg ** 2, np.ones(len(k)), 'valid')) + 1e-9; lag = int(np.argmax(np.correlate(seg, k, 'valid')[:len(en)] / en)) - far
            assert abs(lag) <= 12, f'{key}: {lag} samples off the index\'s decoder delay'
            t = {'off': len(data), 'len': len(b), 'start': round(len(data) / 168 * .024, 3), 'dur': round(dur, 3), 'words': caption_words(c['text'], r['heard'], dur), 'f0': p, 'lv': lv}
            data += b; n += 1
            if entry is None: entry = {**t, 'bank': bank, 'text': c['text'], 'voice': voice(cid), 'kind': c['kind']}
            else: entry.setdefault('alt', []).append(t)
        if c['say'] != c['text']: entry['spoken'] = c['say']
        I['clips'][cid] = entry
        if c['kind'] == 'line': I['lines'][cid] = {'voice': 'host', 'caption': c['text'], 'parts': [{'clip': cid}], **({'cue': c['cue']} if 'cue' in c else {})}
    for lid, l in lines.items():
        out, cap, parts = [], [], l['parts']
        for i, p in enumerate(parts):
            m = PART.match(p); e = {'slot': m[1], 'infl': INFL[m[2]]} if m else {'clip': p}
            if i < len(parts) - 1: e['gap'] = .2 if (m and m[2] == '!') or (not m and CLIPS[p]['text'].endswith('...')) else .298
            out.append(e); cap.append(p if m else CLIPS[p]['text'])
        I['lines'][lid] = {'voice': 'host', 'caption': ' '.join(cap), 'parts': out, **({'cue': l['cue']} if 'cue' in l else {})}
    mine = {c['line'] for c in SHEET['calls']}
    I['pa']['patterns'] = [p for p in I['pa']['patterns'] if p['line'] not in mine]; I['pa']['exact'] = {k: v for k, v in I['pa']['exact'].items() if v not in mine}
    for c in SHEET['calls']:
        if '{' not in c['text']: I['pa']['exact'][c['text']] = c['line']; continue
        r = re.sub(r'([.()+*\[\]^$|\\])', r'\\\1', c['text']).replace('{m}', r'(?<m>\d+\.\d)').replace('{n}', r'(?<n>\d+)').replace('{\\*}', '.+?').replace('{*}', '.+?')
        r = re.sub(r'\{(\w+)\}', r'(?<\1>.+?)', r)
        I['pa']['patterns'].append({'re': '^' + r + '$', 'line': c['line'], 'slots': re.findall(r'\{(\w+)\}', c['text']), **({'you': c['you']} if 'you' in c else {})})
    I['slots']['m'] = 'met.<voice>.<metres to one decimal>, 6.0 .. 27.9 ("18.6 metres."). Outside that: no voice for that line (caption only).'
    I['slots']['count'] = 'count.pa.<n>, n = 2..16 ("3 shoppers."); count.host.<n>, n = 2..9 ("3 contestants.")'
    I['banks'][bank] = {'json': bank.replace('.mp3', '.json'), 'bytes': len(data), 'clips': len(chosen), 'takes': n, 'dur': round(len(data) / 168 * .024, 2), 'sha1': hashlib.sha1(data).hexdigest()}
    open(os.path.join(VOICE, bank), 'wb').write(data)
    json.dump(I, open(os.path.join(VOICE, 'vo-index.json'), 'w', encoding='utf-8', newline='\n'), ensure_ascii=False, separators=(',', ':'))
    cp = os.path.join(ROOT, 'assets', '_meta', 'credits.voice.json'); cr = [x for x in json.load(open(cp, encoding='utf-8')) if x['file'] != 'voice/' + bank]
    src = next(x for x in cr if x['file'] == 'voice/vo-host-lines.mp3'); cr.insert(len(cr) - 1, {**src, 'file': 'voice/' + bank, 'title': SHEET['credit'],
        'note': src['note'].replace(' Model weights:', f" These lines were cloned from {'each voice' if 'refsPa' in SHEET else 'the host'}'s own earlier clips. Model weights:")})
    json.dump(cr, open(cp, 'w', encoding='utf-8', newline='\n'), ensure_ascii=False, indent=2); open(cp, 'a').write('\n')
    print(f'{bank}: {len(chosen)} clips, {n} takes, {len(data) / 1e6:.2f} MB, {len(data) / 168 * .024:.0f} s; loudness {np.percentile(lufs, [5, 50, 95]).round(1)} LUFS')

{'render': render, 'pick': pick, 'pack': pack}[CMD]()

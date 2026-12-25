// Title, tonight's line-up, locker, settings, how-to and the commercial break (pause).
// One focus model drives mouse, touch, keyboard and gamepad.
import type { Mode } from '../../sim/defs';
import type { UiHost, NavKey } from '../api';
import { MODE_INFO } from '../api';
import {
  ACTIONS, Action, DEFAULT_KEYS, DEFAULT_PAD, UNLOCKS, STAMPS, levelOf, levelProgress, XP_PER_LEVEL, isUnlocked, ordinal, Settings,
} from '../settings';
import { div, span, el, keyLabel, padLabel, clamp } from './dom';
import { ico } from './icons';
import { chipCss } from './hud';
import { CONTESTANTS } from '../../sim/defs';
import { CAST } from '../cast';
import { SPONSORS } from '../sponsors';
import { BUNDLED, assetCredits, groupCredits, safeUrl, shortUrl, type Credit } from '../credits';

interface NavProps { act?: () => void; adj?: (d: -1 | 1) => void; deny?: boolean; }
type SheetId = 'locker' | 'settings' | 'how' | 'lineup' | 'credits';
type Tab = 'controls' | 'gameplay' | 'video' | 'audio' | 'access' | 'credits';
const TABS: [Tab, string][] = [['controls', 'CONTROLS'], ['gameplay', 'GAMEPLAY'], ['video', 'VIDEO'], ['audio', 'AUDIO'], ['access', 'ACCESSIBILITY'], ['credits', 'CREDITS']];

const DIFF = ['ROOKIE', 'REGULAR', 'RUTHLESS'];
const DIFF_NOTE = ['Rivals dawdle and fumble steals.', 'A fair floor. Thieves know what they are doing.', 'Fifteen sharks. Guard your handle.'];
const LINEUP_LINE: Record<Mode, string> = {
  toyrun: 'Sixteen kids, one toy store, zero supervision. Most sealed boxes at the buzzer takes the prize package.',
  lss: 'Sixteen walk in. One walks out with the prize package. Everybody else meets the gunk tank.',
  practice: '',
};
// dark type on the bright jerseys, white on the rest
const bibInk = (i: number) => { const c = CONTESTANTS[i % CONTESTANTS.length]; return c.lit >= 56 || (c.hue >= 40 && c.hue <= 190 && c.lit >= 42) ? '#000' : '#fff'; };

export class Menus {
  root: HTMLElement;
  private props = new WeakMap<HTMLElement, NavProps>();
  private focus: HTMLElement | null = null;
  private col: HTMLElement; private colBody: HTMLElement;
  private sheet: HTMLElement; private sheetTitle: HTMLElement; private sheetBody: HTMLElement; private sheetTabs: HTMLElement;
  private sheetOpen: SheetId | null = null; private opener: HTMLElement | null = null;
  private tab: Tab = 'controls'; private bindDevice: 'kbm' | 'pad' = 'kbm';
  private mode: Mode = 'toyrun';
  private practiceWas = false;
  private kind: 'title' | 'pause' | null = null;
  private capturing = false;
  private confirmQuit = false;
  private adTimer = 0; private adIx = Math.floor(Math.random() * SPONSORS.length);
  device: 'kbm' | 'pad' = 'kbm';

  constructor(parent: HTMLElement, private host: UiHost) {
    this.root = div('menus off', parent);
    div('menus-scrim', this.root);
    this.col = div('col', this.root);
    this.colBody = div('col-body', this.col);
    this.sheet = div('sheet off', this.root);
    const head = div('sheet-head', this.sheet);
    this.sheetTitle = div('sheet-title', head);
    const back = this.button(head, 'btn btn-ghost sheet-back', 'BACK', () => this.closeSheet(true));
    span('key sm', back, 'ESC');
    this.sheetTabs = div('sheet-tabs off', this.sheet);
    this.sheetBody = div('sheet-body', this.sheet);
    if (!host.profile.practiceDone) this.mode = 'practice';
    this.practiceWas = host.profile.practiceDone;
  }

  get open() { return this.kind !== null; }

  // ---------- focus ----------
  private reg<T extends HTMLElement>(e: T, p: NavProps): T {
    e.classList.add('nav');
    this.props.set(e, p);
    e.addEventListener('pointerenter', () => { if (this.focus !== e && !this.capturing) { this.setFocus(e); this.host.sound('hover'); } });
    e.addEventListener('click', ev => { ev.stopPropagation(); if (this.capturing) return; this.setFocus(e); this.activate(e); });
    return e;
  }
  private setFocus(e: HTMLElement | null, scroll = false) {
    if (this.focus === e) return;
    if (this.focus) this.focus.classList.remove('is-focus');
    this.focus = e;
    if (e) { e.classList.add('is-focus'); if (scroll) e.scrollIntoView({ block: 'nearest' }); }
  }
  private activate(e: HTMLElement) {
    const p = this.props.get(e);
    if (!p) return;
    if (p.deny) { this.host.sound('deny'); return; }
    if (p.act) p.act();
  }
  private scope(): HTMLElement { return this.sheetOpen ? this.sheet : this.col; }
  private focusables(): HTMLElement[] {
    const out: HTMLElement[] = [];
    this.scope().querySelectorAll<HTMLElement>('.nav').forEach(e => { if (e.offsetParent !== null) out.push(e); });
    return out;
  }
  private focusFirst(pref?: string) {
    const list = this.focusables();
    const e = (pref ? list.find(x => x.matches(pref)) : null) ?? list[0] ?? null;
    this.setFocus(e, true);
  }
  nav(k: NavKey) {
    if (!this.open || this.capturing) return;
    if (k === 'back') {
      this.host.sound('back');
      if (this.sheetOpen) this.closeSheet(true);
      else if (this.kind === 'pause') { if (this.confirmQuit) { this.confirmQuit = false; this.buildPause(); } else this.host.resume(); }
      return;
    }
    if (k === 'tabPrev' || k === 'tabNext') {
      if (this.sheetOpen === 'settings') {
        const tabs: Tab[] = TABS.map(t => t[0]);
        const i = (tabs.indexOf(this.tab) + (k === 'tabNext' ? 1 : tabs.length - 1)) % tabs.length;
        this.tab = tabs[i]; this.host.sound('click'); this.renderSheet(); this.focusFirst('.row .nav, .bind');
      }
      return;
    }
    if (!this.focus || !this.focus.isConnected || this.focus.offsetParent === null) { this.focusFirst(); return; }
    if (k === 'accept') { this.host.sound('click'); this.activate(this.focus); return; }
    const p = this.props.get(this.focus);
    if ((k === 'left' || k === 'right') && p && p.adj) { p.adj(k === 'left' ? -1 : 1); return; }
    // spatial move
    const cur = this.focus.getBoundingClientRect();
    const cx = cur.left + cur.width / 2, cy = cur.top + cur.height / 2;
    let best: HTMLElement | null = null, bs = Infinity;
    for (const e of this.focusables()) {
      if (e === this.focus) continue;
      const r = e.getBoundingClientRect();
      const ex = clamp(cx, r.left, r.right), ey = clamp(cy, r.top, r.bottom);
      const dx = ex - cx, dy = ey - cy;
      let main: number, cross: number;
      if (k === 'up') { main = cur.top - r.bottom + 1; cross = Math.abs(dx); if (r.top + r.height / 2 >= cy) continue; }
      else if (k === 'down') { main = r.top - cur.bottom + 1; cross = Math.abs(dx); if (r.top + r.height / 2 <= cy) continue; }
      else if (k === 'left') { main = cur.left - r.right + 1; cross = Math.abs(dy); if (r.left + r.width / 2 >= cx) continue; }
      else { main = r.left - cur.right + 1; cross = Math.abs(dy); if (r.left + r.width / 2 <= cx) continue; }
      const sc = Math.max(0, main) + cross * 3;
      if (sc < bs) { bs = sc; best = e; }
    }
    if (best) { this.setFocus(best, true); this.host.sound('hover'); }
    // nothing further to land on, but there is more page: a stick or D-pad has to be able to read it too
    else if (this.sheetOpen && (k === 'up' || k === 'down')) {
      const b = this.sheetBody, at = b.scrollTop, end = b.scrollHeight - b.clientHeight;
      const to = clamp(at + (k === 'down' ? 1 : -1) * b.clientHeight * 0.45, 0, Math.max(0, end));
      if (Math.abs(to - at) > 1) { b.scrollTo({ top: to, behavior: this.host.settings.reduceMotion ? 'auto' : 'smooth' }); this.host.sound('hover'); }
    }
  }

  // ---------- widgets ----------
  private button(parent: HTMLElement, cls: string, label: string, act: () => void, deny = false): HTMLElement {
    const b = div(cls, parent);
    span('btn-l', b, label);
    return this.reg(b, { act: () => { this.host.sound(deny ? 'deny' : 'click'); act(); }, deny });
  }
  private seg<V>(parent: HTMLElement, options: [V, string][], get: () => V, set: (v: V) => void, cls = ''): HTMLElement {
    const s = div('seg ' + cls, parent);
    const cells: HTMLElement[] = [];
    const paint = () => { const v = get(); options.forEach((o, i) => cells[i].classList.toggle('on', o[0] === v)); };
    const choose = (v: V) => { if (v === get()) return; set(v); paint(); this.host.sound('toggle'); };
    options.forEach(o => { const c = span('seg-o', s, o[1]); c.addEventListener('click', ev => { ev.stopPropagation(); this.setFocus(s); choose(o[0]); }); cells.push(c); });
    paint();
    const step = (d: number) => { const i = options.findIndex(o => o[0] === get()); const n = options[clamp(i + d, 0, options.length - 1)]; choose(n[0]); };
    this.reg(s, { act: () => { const i = options.findIndex(o => o[0] === get()); choose(options[(i + 1) % options.length][0]); }, adj: step });
    return s;
  }
  private slider(parent: HTMLElement, min: number, max: number, stepV: number, get: () => number, set: (v: number) => void, fmt: (v: number) => string): HTMLElement {
    const s = div('slider', parent);
    const track = div('slider-track', s); const fill = div('slider-fill', track); const thumb = div('slider-thumb', track);
    const val = span('slider-val', s);
    const paint = () => { const v = get(), t = clamp((v - min) / (max - min), 0, 1) * 100; fill.style.width = t + '%'; thumb.style.left = t + '%'; val.textContent = fmt(v); };
    const put = (v: number) => { const q = clamp(Math.round(v / stepV) * stepV, min, max); const r = Math.round(q * 1000) / 1000; if (r === get()) return; set(r); paint(); };
    const fromEvent = (ev: PointerEvent) => { const r = track.getBoundingClientRect(); put(min + clamp((ev.clientX - r.left) / r.width, 0, 1) * (max - min)); };
    let drag = false;
    track.addEventListener('pointerdown', ev => { drag = true; try { track.setPointerCapture(ev.pointerId); } catch { /* fine */ } this.setFocus(s); fromEvent(ev); });
    track.addEventListener('pointermove', ev => { if (drag) fromEvent(ev); });
    const end = () => { if (drag) { drag = false; this.host.sound('tick'); } };
    track.addEventListener('pointerup', end); track.addEventListener('pointercancel', end);
    paint();
    this.reg(s, { adj: d => { put(get() + d * stepV); this.host.sound('tick'); } });
    return s;
  }
  private row(parent: HTMLElement, label: string, note = ''): HTMLElement {
    const r = div('row', parent);
    const l = div('row-l', r); div('row-label', l, label); if (note) div('row-note', l, note);
    return div('row-c', r);
  }
  private change() { this.host.applySettings(); }
  private toggleRow(parent: HTMLElement, label: string, note: string, key: keyof Settings) {
    const s = this.host.settings as unknown as Record<string, unknown>;
    this.seg<boolean>(this.row(parent, label, note), [[false, 'OFF'], [true, 'ON']], () => !!s[key], v => { s[key] = v; this.change(); });
  }

  // ---------- title ----------
  showTitle() {
    this.kind = 'title'; this.confirmQuit = false;
    // the practice aisle just done for the first time: the title moves on to the first episode
    const prof = this.host.profile;
    if (!this.practiceWas && prof.practiceDone && this.mode === 'practice') this.mode = 'toyrun';
    this.practiceWas = prof.practiceDone;
    this.stopAds();
    this.root.classList.remove('off'); this.root.dataset.kind = 'title';
    this.closeSheet(false);
    this.buildTitle();
    this.focusFirst('.start');
  }
  private buildTitle() {
    const c = this.colBody; c.textContent = '';
    const set = this.host.settings, prof = this.host.profile;
    const brand = div('brand', c);
    div('brand-kick', brand, 'TAPED LIVE AT THE BIG BOX · STUDIO B');
    const wm = div('wordmark', brand); span('', wm, 'AISLE'); span('wm-2', wm, 'RIOT');
    div('brand-sub', brand, 'The game show you begged to be on. Sixteen kids, one toy store, and nobody is paying.');

    const modes = div('modes', c);
    const rules = div('rules', c);
    const opts = div('opts', c);
    // practice goes straight to the floor; a real episode introduces the contestants first
    const start = this.reg(div('start', c), { act: () => { if (this.mode === 'practice') this.rollTape(); else { this.host.sound('click'); this.openSheet('lineup', start); } } });
    const startL = span('start-l', start); const startK = span('key', start, this.device === 'pad' ? 'A' : 'ENTER');
    void startK;

    const paint = () => {
      modes.querySelectorAll('.mode').forEach(e => e.classList.toggle('on', (e as HTMLElement).dataset.mode === this.mode));
      rules.textContent = '';
      for (const r of MODE_INFO[this.mode].rules) { const li = div('rule', rules); ico('chev', '', li); span('', li, r); }
      opts.textContent = '';
      if (this.mode === 'toyrun') {
        const r = div('opt', opts); div('opt-l', r, 'CLOCK');
        this.seg<number>(r, [[5, '5 MIN'], [10, '10 MIN']], () => (set.minutes === 5 ? 5 : 10), v => { set.minutes = v; this.change(); });
      }
      if (this.mode !== 'practice') {
        const r = div('opt', opts); div('opt-l', r, 'RIVALS');
        const note = div('opt-note', null, DIFF_NOTE[set.difficulty]);
        this.seg<number>(r, [[0, DIFF[0]], [1, DIFF[1]], [2, DIFF[2]]], () => set.difficulty, v => { set.difficulty = v as 0 | 1 | 2; note.textContent = DIFF_NOTE[v]; this.change(); });
        opts.appendChild(note);
      } else div('opt-note', opts, 'One rival, no clock pressure. Takes about three minutes.');
      startL.textContent = this.mode === 'lss' ? 'START LAST SHOPPER' : 'START ' + MODE_INFO[this.mode].name.toUpperCase();
    };
    (['toyrun', 'lss', 'practice'] as Mode[]).forEach(m => {
      const info = MODE_INFO[m];
      const b = div('mode', modes); b.dataset.mode = m;
      const t = div('mode-t', b); span('mode-n', t, info.name.toUpperCase());
      if (m === 'practice' && !prof.practiceDone) span('tag', t, 'START HERE');
      div('mode-tag', b, info.tag);
      this.reg(b, { act: () => { if (this.mode !== m) { this.mode = m; this.host.sound('click'); paint(); } } });
    });
    paint();

    const sub = div('subnav', c);
    const b1 = this.button(sub, 'btn', 'LOCKER', () => this.openSheet('locker', b1));
    const b2 = this.button(sub, 'btn', 'SETTINGS', () => this.openSheet('settings', b2));
    const b3 = this.button(sub, 'btn', 'HOW TO PLAY', () => this.openSheet('how', b3));

    const foot = div('col-foot', c);
    const lv = div('foot-lv', foot); span('foot-lv-n', lv, 'LVL ' + levelOf(prof.xp));
    const bar = span('foot-bar', lv); const fill = span('foot-fill', bar); fill.style.width = Math.round(levelProgress(prof.xp) * 100) + '%';
    span('foot-stat', lv, `${prof.wins} ${prof.wins === 1 ? 'WIN' : 'WINS'} · EPISODE ${prof.matches + 1}`);
    const cr = this.button(lv, 'btn foot-cr', 'CREDITS', () => this.openSheet('credits', cr));
    div('foot-note', foot, 'Taped before a live studio audience. Prizes not actual size.');
  }
  /** the title with this mode picked and tonight's contestants up, ROLL TAPE focused (the practice receipt's way on) */
  openLineup(mode: Mode) {
    if (this.kind !== 'title') return;
    if (this.mode !== mode) { this.mode = mode; this.buildTitle(); }
    const start = this.colBody.querySelector<HTMLElement>('.start');
    if (start) this.setFocus(start);
    this.openSheet('lineup', start ?? this.colBody);
  }
  private rollTape() {
    const set = this.host.settings;
    this.host.sound('start');
    this.host.startMatch({ mode: this.mode, minutes: this.mode === 'toyrun' ? set.minutes : 10, difficulty: set.difficulty });
  }

  // ---------- tonight's contestants ----------
  private renderLineup(b: HTMLElement) {
    const set = this.host.settings, info = MODE_INFO[this.mode];
    const bar = div('lu-bar', b);
    const l = div('lu-l', bar);
    div('lab', l, `${info.name.toUpperCase()} · ${this.mode === 'toyrun' ? set.minutes + ' MINUTES' : 'NO CLOCK'} · RIVALS: ${DIFF[set.difficulty]}`);
    div('lu-t', l, LINEUP_LINE[this.mode]);
    const roll = this.reg(div('btn btn-primary btn-roll', bar), { act: () => this.rollTape() });
    span('btn-l', roll, 'ROLL TAPE'); span('key', roll, this.device === 'pad' ? 'A' : 'ENTER');
    const grid = div('cast', b);
    CAST.forEach((cd, i) => {
      const c = div('cc' + (i === 0 ? ' is-you' : ''), grid);
      const top = div('cc-top', c);
      const bib = span('cc-bib', top, String(i + 1).padStart(2, '0')); bib.style.background = chipCss(i); bib.style.color = bibInk(i);
      const nm = div('cc-nm', top);
      div('cc-n', nm, i === 0 ? 'YOU' : CONTESTANTS[i % CONTESTANTS.length].name.toUpperCase());
      div('cc-a', nm, `AGE ${cd.age} · ${i === 0 ? 'RIGHT HERE' : cd.from.toUpperCase()}`);
      div('cc-bio', c, cd.bio);
      const sk = div('cc-sk', c); span('cc-skl', sk, 'SPECIAL SKILL'); span('cc-skv', sk, cd.skill);
      this.reg(c, {}); // focusable so a controller can read down the roster
    });
  }

  // ---------- pause ----------
  showPause() {
    this.kind = 'pause'; this.confirmQuit = false;
    this.root.classList.remove('off'); this.root.dataset.kind = 'pause';
    this.closeSheet(false);
    this.buildPause();
    this.focusFirst();
    this.startAds();
  }
  // the sponsor card beside the pause column: one invented product at a time, changing every few seconds
  private startAds() {
    this.stopAds();
    const card = div('adcard', this.root);
    const paint = () => {
      const sp = SPONSORS[this.adIx % SPONSORS.length];
      card.textContent = '';
      const top = div('ad-top', card); span('ad-k', top, 'A WORD FROM OUR SPONSORS'); span('ad-c', top, `${(this.adIx % SPONSORS.length) + 1} / ${SPONSORS.length}`);
      div('ad-kind', card, sp.kind.toUpperCase());
      div('ad-name', card, sp.name);
      div('ad-tag', card, sp.tag);
      div('ad-read', card, '\u201C' + sp.read[this.adIx % sp.read.length] + '\u201D');
      div('ad-fine', card, 'Proud sponsor of Aisle Riot. Not available in stores, or anywhere.');
    };
    paint();
    this.adTimer = window.setInterval(() => { this.adIx++; paint(); }, 6500);
  }
  private stopAds() {
    if (this.adTimer) { clearInterval(this.adTimer); this.adTimer = 0; }
    this.root.querySelectorAll('.adcard').forEach(e => e.remove());
  }
  private buildPause() {
    const c = this.colBody; c.textContent = '';
    const brand = div('brand', c);
    div('brand-kick', brand, 'AISLE RIOT WILL BE RIGHT BACK');
    const wm = div('wordmark wm-brk', brand); span('', wm, 'COMMERCIAL'); span('wm-2', wm, 'BREAK');
    div('brand-sub', brand, 'The floor is frozen. Nobody is touching your cart. Probably.');
    const list = div('plist', c);
    this.button(list, 'btn btn-primary btn-big', 'BACK TO THE SHOW', () => this.host.resume());
    const s = this.button(list, 'btn btn-big', 'SETTINGS', () => this.openSheet('settings', s));
    const h = this.button(list, 'btn btn-big', 'HOW TO PLAY', () => this.openSheet('how', h));
    this.button(list, 'btn btn-big', 'RESTART EPISODE', () => this.host.restart());
    if (!this.confirmQuit) this.button(list, 'btn btn-big', 'QUIT TO MENU', () => { this.confirmQuit = true; this.buildPause(); this.focusFirst('.btn-keep'); });
    else {
      const q = div('confirm', list);
      div('confirm-t', q, 'WALK OFF THE SET? THIS EPISODE WILL NOT COUNT.');
      const r = div('confirm-r', q);
      this.button(r, 'btn btn-keep', 'KEEP SHOPPING', () => { this.confirmQuit = false; this.buildPause(); this.focusFirst(); });
      this.button(r, 'btn btn-danger', 'QUIT', () => this.host.quitToMenu());
    }
  }

  hide() {
    this.stopAds();
    this.kind = null; this.sheetOpen = null;
    this.root.classList.add('off'); this.sheet.classList.add('off');
    this.setFocus(null);
  }

  // ---------- sheets ----------
  private openSheet(id: SheetId, opener: HTMLElement) {
    this.sheetOpen = id; this.opener = opener;
    this.sheet.classList.remove('off'); this.root.classList.add('has-sheet');
    this.renderSheet();
    this.focusFirst(id === 'settings' ? '.tab.on' : id === 'lineup' ? '.btn-roll' : undefined);
  }
  private closeSheet(refocus: boolean) {
    this.sheetOpen = null;
    this.sheet.classList.add('off'); this.root.classList.remove('has-sheet');
    if (refocus) { if (this.opener && this.opener.isConnected) this.setFocus(this.opener); else this.focusFirst(); }
  }
  refresh() { if (this.sheetOpen) this.renderSheet(); }
  private renderSheet() {
    const b = this.sheetBody; b.textContent = ''; b.scrollTop = 0;
    this.sheetTabs.textContent = ''; this.sheetTabs.classList.add('off');
    this.sheet.dataset.sheet = this.sheetOpen ?? '';
    if (this.sheetOpen === 'settings') { this.sheetTitle.textContent = 'SETTINGS'; this.renderSettings(b); }
    else if (this.sheetOpen === 'locker') { this.sheetTitle.textContent = 'LOCKER'; this.renderLocker(b); }
    else if (this.sheetOpen === 'how') { this.sheetTitle.textContent = 'HOW TO PLAY'; this.renderHow(b); }
    else if (this.sheetOpen === 'lineup') { this.sheetTitle.textContent = "TONIGHT'S CONTESTANTS"; this.renderLineup(b); }
    else if (this.sheetOpen === 'credits') { this.sheetTitle.textContent = 'CREDITS'; this.renderCredits(b); }
  }

  // ---------- settings ----------
  private renderSettings(b: HTMLElement) {
    const set = this.host.settings;
    this.sheetTabs.classList.remove('off');
    for (const [id, label] of TABS) {
      const t = div('tab' + (id === this.tab ? ' on' : ''), this.sheetTabs); span('', t, label);
      this.reg(t, { act: () => { if (this.tab !== id) { this.tab = id; this.host.sound('click'); this.renderSheet(); this.focusFirst('.tab.on'); } } });
    }
    const pct = (v: number) => Math.round(v * 100) + '%';
    if (this.tab === 'controls') this.renderBindings(b);
    else if (this.tab === 'gameplay') {
      this.slider(this.row(b, 'MOUSE SENSITIVITY', 'Camera speed with the mouse.'), 0.2, 3, 0.05, () => set.sens, v => { set.sens = v; this.change(); }, v => v.toFixed(2) + '×');
      this.slider(this.row(b, 'STICK SENSITIVITY', 'Camera speed with the right stick.'), 0.2, 3, 0.05, () => set.padSens, v => { set.padSens = v; this.change(); }, v => v.toFixed(2) + '×');
      this.toggleRow(b, 'INVERT LOOK Y', 'Push up to look down.', 'invertY');
      this.seg<0 | 1 | 2>(this.row(b, 'AIM ASSIST', 'Controllers and touch: eases your aim and lock-on toward the nearest rival.'), [[0, 'OFF'], [1, 'LIGHT'], [2, 'STRONG']], () => set.aimAssist, v => { set.aimAssist = v; this.change(); });
      this.slider(this.row(b, 'RUMBLE', 'Controller vibration on hits, rams, slips and landings. Zero turns it off.'), 0, 1, 0.1, () => set.rumble, v => { set.rumble = v; this.change(); if (v > 0 && this.host.rumbleTest) this.host.rumbleTest(); }, pct);
      this.slider(this.row(b, 'FIELD OF VIEW', 'Wider sees more aisle, narrower aims tighter.'), 60, 95, 1, () => set.fov, v => { set.fov = v; this.change(); }, v => v + '°');
      this.seg<'camera' | 'keys'>(this.row(b, 'CART STEERING', 'Camera: the cart turns toward where you look. Keys: left and right steer directly.'), [['camera', 'CAMERA'], ['keys', 'KEYS']], () => set.cartSteer, v => { set.cartSteer = v; this.change(); });
      this.toggleRow(b, 'HOLDS LATCH', 'One press starts a sweep, retag or build; press again to stop.', 'holdToggle');
      this.toggleRow(b, 'SPRINT TOGGLE', 'Tap once to sprint until you stop moving.', 'sprintToggle');
      this.toggleRow(b, 'CORNER MAP', 'Store schematic in the lower left.', 'minimap');
    } else if (this.tab === 'video') {
      this.seg<Settings['quality']>(this.row(b, 'QUALITY', 'Auto watches the frame rate and adjusts.'), [['auto', 'AUTO'], ['low', 'LOW'], ['medium', 'MEDIUM'], ['high', 'HIGH'], ['ultra', 'ULTRA']], () => set.quality, v => { set.quality = v; this.change(); });
      this.seg<boolean>(this.row(b, 'PICTURE', '1994 Tube adds scanlines, soft corners and a little colour bleed. Exactly as you remember it, which is to say worse.'), [[false, 'MODERN'], [true, '1994 TUBE']], () => !!set.tube, v => { set.tube = v; this.change(); });
      this.slider(this.row(b, 'CAMERA SHAKE', 'Impacts, landings and cart crashes.'), 0, 1, 0.05, () => set.shake, v => { set.shake = v; this.change(); }, pct);
      this.toggleRow(b, 'REDUCE MOTION', 'No shake, speed blur, screen flashes or animated numerals.', 'reduceMotion');
      this.slider(this.row(b, 'HUD SCALE', 'Size of everything on the heads-up display.'), 0.8, 1.3, 0.05, () => set.hudScale, v => { set.hudScale = v; this.change(); }, pct);
    } else if (this.tab === 'audio') {
      this.slider(this.row(b, 'MASTER'), 0, 1, 0.05, () => set.master, v => { set.master = v; this.change(); }, pct);
      this.slider(this.row(b, 'EFFECTS'), 0, 1, 0.05, () => set.sfx, v => { set.sfx = v; this.change(); }, pct);
      this.slider(this.row(b, 'MUSIC'), 0, 1, 0.05, () => set.music, v => { set.music = v; this.change(); }, pct);
      this.slider(this.row(b, 'HOST & STORE PA'), 0, 1, 0.05, () => set.voice, v => { set.voice = v; this.change(); }, pct);
      this.toggleRow(b, 'VOICES', 'The host and the store PA speak their lines aloud. Off: captions only.', 'announcer');
    } else if (this.tab === 'access') {
      this.toggleRow(b, 'CAPTIONS', 'Every PA line and the host\'s commentary as text.', 'captions');
      this.seg<0 | 1 | 2>(this.row(b, 'CAPTION SIZE'), [[0, 'SMALL'], [1, 'MEDIUM'], [2, 'LARGE']], () => set.captionSize, v => { set.captionSize = v; this.change(); });
      this.toggleRow(b, 'COLOUR ASSIST', 'Patterns and outlines identify shoppers and ownership, not hue alone.', 'colorAssist');
      this.toggleRow(b, 'REDUCE MOTION', 'No shake, speed blur, screen flashes or animated numerals.', 'reduceMotion');
      this.toggleRow(b, 'ATTACK WARNINGS', 'A badge over any rival about to hit you. White shield: guard. Red diamond: dodge.', 'tells');
      this.toggleRow(b, 'HOLDS LATCH', 'One press starts a sweep, retag or build; press again to stop.', 'holdToggle');
      this.toggleRow(b, 'SPRINT TOGGLE', 'Tap once to sprint until you stop moving.', 'sprintToggle');
      this.slider(this.row(b, 'HUD SCALE'), 0.8, 1.3, 0.05, () => set.hudScale, v => { set.hudScale = v; this.change(); }, pct);
    } else this.renderCredits(b);
  }

  // ---------- credits ----------
  // Asset files by other people (assets/credits.json) on the left, by folder; bundled software and type on the
  // right. Every row is focusable so a controller can scroll the list; rows with a source open it.
  private renderCredits(b: HTMLElement) {
    const cols = div('how cr', b);
    const left = div('how-col', cols), right = div('how-col', cols);
    const groups = groupCredits(assetCredits());
    const e = div('how-blk', left);
    div('lab', e, 'SETS, PROPS & SOUND');
    if (!groups.length) {
      div('how-t', e, 'MADE IN CODE');
      div('how-b', e, 'Every set, prop, shopper, sound and jingle in this build is generated by the game itself; the PA voice is your browser\'s own. Work by other people is listed here, with its licence, when it joins the show.');
    } else {
      div('how-t', e, 'WHO MADE THE SHOW');
      div('how-b', e, creditsBlurb(rawCredits()));
    }
    for (const g of groups) {
      div('lab cr-h', left, `${g.label} · ${g.items.length}`);
      for (const c of g.items) this.creditRow(left, c);
    }
    div('lab cr-h', right, 'SOFTWARE & TYPE');
    for (const c of BUNDLED) this.creditRow(right, c);
    div('cr-fine', right, 'The typefaces are used under the SIL Open Font License 1.1 and three.js under the MIT License.');
  }
  private creditRow(parent: HTMLElement, c: Credit) {
    const url = safeUrl(c.source_url);
    const r = div('cr-row' + (url ? ' has-link' : ''), parent);
    const l = div('cr-l', r);
    div('cr-t', l, c.title);
    div('cr-m', l, c.note ? `${c.note} · ${c.author}` : c.author);
    if (url) div('cr-u', l, shortUrl(url));
    span('cr-lic', r, c.license);
    this.reg(r, { act: url ? () => { window.open(url, '_blank', 'noopener,noreferrer'); } : undefined });
  }

  private renderBindings(b: HTMLElement) {
    const set = this.host.settings;
    const top = div('bind-top', b);
    this.seg<'kbm' | 'pad'>(top, [['kbm', 'KEYBOARD & MOUSE'], ['pad', 'CONTROLLER']], () => this.bindDevice, v => { this.bindDevice = v; this.renderSheet(); this.focusFirst('.bind-top .seg'); });
    const padState = this.host.padStatus ? this.host.padStatus() : this.host.padConnected() ? 'ok' : 'none';
    const padNote = padState === 'blocked' ? 'This page is not allowed to read controllers here. Open the game in its own tab.'
      : padState === 'none' ? 'No controller detected. Press any button on it to wake it up.'
      : this.host.padGeneric && this.host.padGeneric() ? 'Unrecognised controller, so buttons are numbered. Select a slot, then press a button.'
      : 'Select a slot, then press a button. Sticks: left moves, right looks.';
    const note = div('bind-note', top, this.bindDevice === 'kbm' ? 'Select a slot, then press a key or mouse button. ESC cancels.' : padNote);
    void note;
    const table = div('binds', b);
    let group = '';
    for (const a of ACTIONS) {
      if (a.group !== group) { group = a.group; div('bind-group', table, group.toUpperCase()); }
      const r = div('bind-row', table);
      div('bind-l', r, a.label.toUpperCase());
      const cells = div('bind-c', r);
      if (this.bindDevice === 'kbm') {
        for (let slot = 0; slot < 2; slot++) {
          const code = set.keys[a.id][slot] ?? '';
          const cell = div('bind' + (code ? '' : ' empty'), cells); const lab = span('', cell, code ? keyLabel(code) : '—');
          this.reg(cell, { act: () => this.captureKey(a.id, slot, cell, lab) });
        }
      } else {
        const idx = set.pad[a.id];
        if (idx < 0 && (a.id === 'forward' || a.id === 'back' || a.id === 'left' || a.id === 'right')) { const cell = div('bind fixed', cells); span('', cell, 'LEFT STICK'); }
        else { const cell = div('bind' + (idx < 0 ? ' empty' : ''), cells); const lab = span('', cell, padLabel(idx)); this.reg(cell, { act: () => this.capturePad(a.id, cell, lab) }); }
      }
      if (a.id === 'gear') {
        // the hotbar is fixed: number row on keys, D-pad left steps through it on a controller
        const hr = div('bind-row', table); div('bind-l', hr, 'HOTBAR SLOTS'); const hc = div('bind-c', hr);
        span('', div('bind fixed', hc), this.bindDevice === 'kbm' ? '1 – 5' : 'D-PAD LEFT');
      }
    }
    const foot = div('bind-foot', b);
    this.button(foot, 'btn', 'RESET TO DEFAULTS', () => {
      if (this.bindDevice === 'kbm') set.keys = JSON.parse(JSON.stringify(DEFAULT_KEYS)); else set.pad = { ...DEFAULT_PAD };
      this.change(); this.renderSheet(); this.focusFirst('.bind-foot .btn');
    });
  }
  // rotate and reload deliberately share a key: one only applies while placing a piece
  private shares(a: Action, b: Action) { return (a === 'rotate' && b === 'reload') || (a === 'reload' && b === 'rotate'); }
  private async captureKey(action: Action, slot: number, cell: HTMLElement, lab: HTMLElement) {
    if (this.capturing) return;
    this.capturing = true; cell.classList.add('listening'); const prev = lab.textContent; lab.textContent = 'PRESS…';
    let code: string | null = null;
    try { code = await this.host.captureKey(); } catch { code = null; }
    this.capturing = false; cell.classList.remove('listening');
    if (!code) { lab.textContent = prev; this.host.sound('back'); return; }
    const keys = this.host.settings.keys;
    const old = keys[action][slot] ?? '';
    // conflict: hand the displaced action this slot's previous key
    for (const o of ACTIONS) {
      if (o.id === action || this.shares(o.id, action)) continue;
      const i = keys[o.id].indexOf(code);
      if (i >= 0) { if (old && !keys[o.id].includes(old)) keys[o.id][i] = old; else keys[o.id].splice(i, 1); }
    }
    const other = keys[action].indexOf(code);
    if (other >= 0 && other !== slot) keys[action].splice(other, 1);
    const list = keys[action];
    if (slot >= list.length) list.push(code); else list[slot] = code;
    this.host.sound('toggle'); this.change();
    const idx = Array.from(this.sheetBody.querySelectorAll('.bind.nav')).indexOf(cell);
    this.renderSheet();
    const again = this.sheetBody.querySelectorAll<HTMLElement>('.bind.nav')[idx];
    if (again) this.setFocus(again, true);
  }
  private async capturePad(action: Action, cell: HTMLElement, lab: HTMLElement) {
    if (this.capturing) return;
    this.capturing = true; cell.classList.add('listening'); const prev = lab.textContent; lab.textContent = 'PRESS…';
    let btn: number | null = null;
    try { btn = await this.host.captureButton(); } catch { btn = null; }
    this.capturing = false; cell.classList.remove('listening');
    if (btn === null || btn < 0) { lab.textContent = prev; this.host.sound('back'); return; }
    const pad = this.host.settings.pad;
    const old = pad[action];
    for (const o of ACTIONS) if (o.id !== action && !this.shares(o.id, action) && pad[o.id] === btn) pad[o.id] = old;
    pad[action] = btn;
    this.host.sound('toggle'); this.change();
    const idx = Array.from(this.sheetBody.querySelectorAll('.bind.nav')).indexOf(cell);
    this.renderSheet();
    const again = this.sheetBody.querySelectorAll<HTMLElement>('.bind.nav')[idx];
    if (again) this.setFocus(again, true);
  }

  // ---------- locker ----------
  private renderLocker(b: HTMLElement) {
    const p = this.host.profile;
    const lvl = levelOf(p.xp);
    const top = div('lock-top', b);
    const card = div('lock-card', top);
    div('lab', card, 'CONTESTANT LEVEL');
    div('lock-lvl', card, String(lvl));
    const bar = div('xpbar', card); const fill = div('xpbar-f', bar); fill.style.width = Math.round(levelProgress(p.xp) * 100) + '%';
    div('lock-xp', card, `${p.xp % XP_PER_LEVEL} / ${XP_PER_LEVEL} XP TO LEVEL ${lvl + 1}`);
    const stats = div('lock-stats', top);
    const stat = (l: string, v: string) => { const s = div('stat', stats); div('stat-v', s, v); div('lab', s, l); };
    stat('MATCHES', String(p.matches)); stat('WINS', String(p.wins));
    stat('BEST TOY RUN', p.bestToyRun ? String(p.bestToyRun) : '—'); stat('BEST FINISH', p.bestPlace ? ordinal(p.bestPlace).toUpperCase() : '—');

    const sec = (title: string, note: string) => { const h = div('sec-h', b); div('sec-t', h, title); div('sec-n', h, note); return div('grid', b); };
    const outfits = sec('OUTFIT', 'Jersey colour on the floor and on the receipt.');
    for (const u of UNLOCKS.filter(x => x.kind === 'outfit')) {
      const open = isUnlocked(p, u);
      const t = div('tile' + (p.outfit === u.id ? ' on' : '') + (open ? '' : ' locked'), outfits);
      const art = div('tile-art', t);
      if (open) { const j = ico('jersey', 'tile-ic', art); j.style.color = `hsl(${u.hue ?? 48} 88% 52%)`; } else ico('lock', 'tile-ic', art);
      div('tile-n', t, u.name.toUpperCase());
      div('tile-s', t, open ? (p.outfit === u.id ? 'WEARING' : u.note) : `LEVEL ${u.level}`);
      this.reg(t, { deny: !open, act: () => { if (p.outfit !== u.id) { p.outfit = u.id; this.host.saveProfile(); this.host.sound('toggle'); this.renderSheet(); this.refocusTile(u.id); } } });
      t.dataset.id = u.id;
    }
    const decals = sec('CART FLAG', 'The flag on your tagged cart.');
    for (const u of UNLOCKS.filter(x => x.kind === 'decal')) {
      const open = isUnlocked(p, u);
      const t = div('tile' + (p.decal === u.id ? ' on' : '') + (open ? '' : ' locked'), decals);
      const art = div('tile-art', t);
      ico(open ? 'flag' : 'lock', 'tile-ic', art);
      div('tile-n', t, u.name.toUpperCase());
      div('tile-s', t, open ? (p.decal === u.id ? 'FLYING' : u.note) : `LEVEL ${u.level}`);
      this.reg(t, { deny: !open, act: () => { if (p.decal !== u.id) { p.decal = u.id; this.host.saveProfile(); this.host.sound('toggle'); this.renderSheet(); this.refocusTile(u.id); } } });
      t.dataset.id = u.id;
    }
    const got = p.stamps.length;
    const stamps = sec('RECEIPT STAMPS', `${got} of ${STAMPS.length} collected. Earned in matches, inked on your receipt.`);
    stamps.classList.add('stamps');
    for (const s of STAMPS) {
      const has = p.stamps.includes(s.id);
      const t = div('stampcard' + (has ? ' has' : ''), stamps);
      const mark = div('stampmark', t); span('', mark, has ? s.name.toUpperCase() : 'NOT YET');
      div('stamp-n', t, s.name.toUpperCase()); div('stamp-s', t, s.note);
    }
  }
  private refocusTile(id: string) { const t = this.sheetBody.querySelector<HTMLElement>(`.tile[data-id="${id}"]`); if (t) this.setFocus(t, true); }

  // ---------- how to play ----------
  private renderHow(b: HTMLElement) {
    const dev = this.device;
    const g = (a: Action) => this.host.glyphFor(a, dev);
    const cols = div('how', b);
    const left = div('how-col', cols);
    const blk = (parent: HTMLElement, kicker: string, title: string, body: string) => { const e = div('how-blk', parent); div('lab', e, kicker); div('how-t', e, title); div('how-b', e, body); return e; };
    blk(left, 'TONIGHT\'S FIRST GAME', 'TOY RUN', 'Ten minutes. Every sealed box in your tote, your tagged cart and your display bin counts at the buzzer. Knocked out? You are back in five seconds. Your tote is not.');
    blk(left, 'TONIGHT\'S SECOND GAME', 'LAST SHOPPER STANDING', 'One composure bar, no returns. The first minute is a warm-up: falls, but no knockouts. Floor somebody and the crowd tops you up. Departments close in pairs, and the last red carpet shrinks right below the gunk tank.');
    const trio = div('how-trio', left);
    blk(trio, 'STEAL', 'RETAG', 'Hold on a parked handle for two seconds and the whole cart is yours. Knock the driver off first and it takes one.');
    blk(trio, 'FIGHT', 'BRAWL', 'Tap for a three-jab combo. Hold to wind up a charge that breaks a guard. Sprint, then jab, for a flying tackle. White shield over a rival: guard. Red diamond: dodge.');
    blk(trio, 'BUILD', 'KITS', 'Track kits unfold into launch ramps, brick tubs into walls, playhouses into screens, tent kits into a display bin that banks eight bulk.');
    const duo = div('how-trio how-duo', left);
    blk(duo, 'DRIVE', 'RAM', 'Hit somebody at full speed and they fly, boxes and all, and take down whoever they land on. Two or more is a strike and wins you a prize box. Hard crashes spill the other cart too.');
    blk(duo, 'FLY', 'LAUNCH RAMPS', `Drive a cart up one and it throws you over the shelves. Press ${g('taunt')} in the air for a trick. Every new ramp stamps your Frequent Flyer card for a prize box. Whoever you land on is flattened.`);
    blk(duo, 'ARM UP', 'ARSENAL', 'Grab one from a yellow TRY ME stand, even from a cart. A solid hit leaves them seeing stars and the next one floors them. Guard just as a dodgeball arrives to catch it.');
    blk(duo, 'SHOW OFF', 'TAUNT', 'A taunt tops up your composure and the applause sign. Get hit in the middle of one and it hurts half again as much.');
    const show = div('how-show', left);
    div('lab', show, 'THE HOST CALLS ONE OF THESE EVERY MINUTE OR SO');
    const sg = (icon: string, title: string, body: string) => { const e = div('how-seg', show); ico(icon, '', e); const t = div('', e); div('how-seg-t', t, title); div('how-seg-b', t, body); };
    sg('prize', 'GOLDEN BOX', 'Be the one holding it at the bell. It takes both hands, and any fall drops it.');
    sg('bounty', 'BOUNTY', 'Prize boxes on the leader\'s head. Every knockdown takes one.');
    sg('bulb', 'LIGHTS OUT', 'One room goes dark. Bank the glow boxes you are still carrying when the power returns.');
    sg('cord', 'PULL THE CORD', 'Last hand on it wins, and the gunk tank lands on whoever is in front.');
    sg('jump', 'THE BIG JUMP', `One very large ramp. Longest jump at the bell wins. Kick off with ${g('attack')} on the ramp itself for four extra metres. Land a trick, or land on somebody, for two more.`);
    div('how-b how-show-n', show, 'Prize boxes count toward your total and cannot be stolen. Anyone who keeps hitting or robbing you becomes a grudge: put them on the floor to get your composure back.');
    const right = div('how-col how-keys', cols);
    div('lab', right, dev === 'pad' ? 'CONTROLLER' : 'KEYBOARD & MOUSE');
    const key = (label: string, ...acts: Action[]) => { const r = div('how-key', right); const ks = span('how-kc', r); for (const a of acts) span('key', ks, g(a)); span('how-kl', r, label); };
    if (dev === 'pad') { const r = div('how-key', right); const ks = span('how-kc', r); span('key', ks, 'L STICK'); span('how-kl', r, 'Move · steer the cart'); const r2 = div('how-key', right); const k2 = span('how-kc', r2); span('key', k2, 'R STICK'); span('how-kl', r2, 'Look and aim'); }
    else { key('Move · steer the cart', 'forward', 'left', 'back', 'right'); }
    key('Sprint (then jab to tackle) · cart dash', 'sprint');
    key('Dodge · cart brake', 'dodge');
    key('Grab · hold to sweep, load, tag', 'interact');
    key('Let go of the handle', 'release');
    key('Jab · hold to wind up · use gadget · cart kick-off', 'attack');
    key('Guard · lock on · aim', 'brace');
    key('Taunt · trick in the air', 'taunt');
    key('Gear wheel: open kits, build, move boxes', 'gear');
    { const r = div('how-key', right); const ks = span('how-kc', r); span('key', ks, dev === 'pad' ? 'D-LEFT' : '1 – 5'); span('how-kl', r, 'Hotbar: hands, gadget, build kits'); }
    key('Rotate a piece · reload', 'rotate');
    key('Dismantle your own piece', 'dismantle');
    key('Empty hands', 'hands');
    key('Store map · all totals', 'map', 'scores');
    key('Swap camera shoulder', 'shoulder');
  }

  setDevice(d: 'kbm' | 'pad') {
    if (d === this.device) return;
    this.device = d;
    if (this.sheetOpen === 'how') this.renderSheet();
    const k = this.col.querySelector('.start .key'); if (k) k.textContent = d === 'pad' ? 'A' : 'ENTER';
    const bk = this.sheet.querySelector('.sheet-back .key'); if (bk) bk.textContent = d === 'pad' ? 'B' : 'ESC';
  }
}

// ---------- the credits sheet's summary ----------
/** A credits row as embedded in the page (assets/_meta/credits.*.json), the free-text note included. */
export interface RawCredit { file?: unknown; title?: unknown; author?: unknown; license?: unknown; source_url?: unknown; note?: unknown }
function rawCredits(): RawCredit[] {
  try { const v: unknown = JSON.parse(document.getElementById('ar-credits')?.textContent || '[]'); return Array.isArray(v) ? (v as RawCredit[]) : []; } catch { return []; }
}
const SITES: Record<string, string> = { 'freesound.org': 'Freesound', 'bigsoundbank.com': 'BigSoundBank', 'ambientcg.com': 'ambientCG', 'polyhaven.com': 'Poly Haven' };
// what the sound recordings are, by the words in their titles
const SOUND_KINDS: [RegExp, string][] = [
  [/\b(cart|trolley)/i, 'carts'], [/impact|crash|fall|smash|thud|bump|hit\b|punch|slap/i, 'crashes'], [/applau|cheer|crowd|audience|laugh|boo\b|gasp/i, 'studio audience'],
  [/chime|ding|tritone/i, 'store chimes'], [/bell\b/i, 'bells'], [/buzzer/i, 'buzzers'], [/honk|horn/i, 'honks'],
];
// instrument libraries the music credits name (title, author or note)
const MUSIC_LIBS: [RegExp, string][] = [
  [/GeneralUser GS/i, 'the GeneralUser GS soundfont'], [/VSCO[ -]?2/i, 'VSCO 2 Community Edition'],
  [/\bVCSL\b|Versilian Community Sample Library/i, 'the Versilian Community Sample Library'], [/Karoryfer/i, 'Karoryfer Lecolds\' sample libraries'],
];
const LICENCE: [RegExp, string][] = [[/^CC0/i, 'CC0'], [/^CC[- ]?BY/i, 'CC BY'], [/^Apache/i, 'Apache-2.0'], [/^MIT/i, 'MIT'], [/^OFL/i, 'OFL'], [/^PUBLIC/i, 'public domain']];
/**
 * The summary over the credits list, written from the credit rows themselves so it stays true as the assets change:
 * who recorded the sounds, what the music is played on, where the voices, the contestants, the sets and props come
 * from. A clause is left out when no row backs it.
 */
export function creditsBlurb(rows: readonly RawCredit[]): string {
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  const under = (p: string, not?: string) => rows.filter(r => s(r.file).startsWith(p) && !(not && s(r.file).startsWith(not)));
  const text = (r: RawCredit) => `${s(r.title)} ${s(r.author)} ${s(r.note)}`;
  const list = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
  const uniq = (a: string[]) => [...new Set(a)];
  const sites = (rs: RawCredit[]) => uniq(rs.map(r => { try { return SITES[new URL(s(r.source_url)).host.replace(/^www\./, '')] ?? ''; } catch { return ''; } }).filter(Boolean));
  const lic = (rs: RawCredit[]) => uniq(rs.map(r => LICENCE.find(([re]) => re.test(s(r.license).trim()))?.[1] ?? '').filter(Boolean)).join(', ');
  const out: string[] = [];
  const sfx = under('audio/', 'audio/music/');
  if (sfx.length) {
    const kinds = SOUND_KINDS.filter(([re]) => sfx.some(r => re.test(s(r.title)))).map(([, k]) => k);
    const who = sites(sfx), l = lic(sfx);
    out.push(`The ${kinds.length ? list(kinds) : 'sound effects'} are real recordings${who.length ? ` by the ${list(who)} communities` : ''}${l ? ` (${l})` : ''}; the match horn is synthesized by the game.`);
  } else out.push('Every sound effect is synthesized by the game.');
  const mus = under('audio/music/');
  if (mus.length) {
    const libs = MUSIC_LIBS.filter(([re]) => mus.some(r => re.test(text(r)))).map(([, n]) => n);
    const cc0 = libs.length && mus.every(r => /\bCC0\b/.test(text(r)));
    out.push(`The music is original, written for the show${libs.length ? ` and played on ${list(libs)}${cc0 ? ' (CC0)' : ''}` : ''}.`);
  }
  const vo = under('voice/');
  if (vo.some(r => /Qwen3-TTS/i.test(text(r)))) out.push(`Your host and the store PA are synthetic voices made for the show with Qwen3-TTS${lic(vo) ? ` (${lic(vo)})` : ''}; no real person was cloned.`);
  else if (!vo.length) out.push('The store PA speaks with your browser\'s own voice.');
  const kids = under('characters/'), kl = lic(kids.filter(r => !/^ORIGINAL/i.test(s(r.license))));
  if (kids.length) {
    const mh = kids.some(r => /MakeHuman/i.test(text(r))), m2m = kids.some(r => /Mesh2Motion/i.test(text(r)));
    out.push(`The contestants were assembled for the show${mh ? ' from MakeHuman community bodies, clothes and hair' : ''}${m2m ? `${mh ? ',' : ''} animated with the Mesh2Motion library` : ''}${kl ? ` (${kl})` : ''}.`);
  }
  const sets = rows.filter(r => /^(env|models|textures|props)\//.test(s(r.file)) && !/^ORIGINAL/i.test(s(r.license)));
  const made = under('packaging/').length > 0;
  if (sets.length) out.push(`Floors, walls and props come from ${list(sites(sets)) || 'their makers'}${lic(sets) ? ` (${lic(sets)})` : ''}${made ? '; the box art, posters and signs were made for the show' : ''}.`);
  else if (made) out.push('The box art, posters and signs were made for the show.');
  out.push('Everyone is listed below, with their licence.');
  return out.join(' ');
}
void el;

// Everything on the screen to do with playing with other people that is not the match itself: finding a match, opening a
// room or getting into one (`door`), the line-up before a show (`lineup`), looking on while one is on (`watch`), what became of a visit
// that is over (`gone`), and over any of them, and over a match, what is wrong with the connection when something is.
//
// The line-up is mostly the picture behind this (client/lineup.ts): who is here and who is ready is told by the sixteen
// of them. What is written here is the code, what is being played, and one button. A line-up of strangers has no code and
// no host: there it is the seconds until it goes in.
import { CODE, LETTERS, SEATS, readCode, type Person, type Settings as Show } from '../../net/talk';
import { CONTESTANTS } from '../../sim/defs';
import type { NavKey, UiHost, ViewApi } from '../api';
import { castCard } from '../cast';
import { placeX, placeY, placeZ } from '../gfx/doors';
import type { Stand } from '../lineup';
import { Focus } from './focus';
import { div, el, span, Txt, Vis, Flag, mmss, clamp } from './dom';
import { chipCss } from './hud';
import { ico, setIco } from './icons';
import { qrPath } from './qr';
import type { World } from '../../sim/world';

export type Page = 'off' | 'door' | 'going' | 'lineup' | 'watch' | 'gone';
const DIFF = ['ROOKIE', 'REGULAR', 'RUTHLESS'], MODE = { toyrun: 'TOY RUN', lss: 'LAST SHOPPER' };
/** an address that leads nowhere from anybody else's machine */
const HOME = /^https?:\/\/(localhost|127\.|\[::1\])/;
const HEAD_UP = 1.6; // where a tag hangs, metres over the feet
const count = (n: number, one: string, many = one + 'S') => `${n} ${n === 1 ? one : many}`;

export class RoomUi extends Focus {
  readonly root: HTMLElement;
  page: Page = 'off';
  /** the picture should look at this contestant, or stand back (wide) */
  onLook: (at: number, wide: boolean) => void = () => {};
  /** which contestant the watcher would like to follow */
  onFollow: (dir: 1 | -1) => void = () => {};
  /** how much of the picture the words have (lineup.ts) */
  onRoom: (left: number, foot: number) => void = () => {};
  /** open one of the menus' sheets over this, and come back */
  sheet: (id: 'settings' | 'how') => void = () => {};
  /** one of those sheets is over this: only the words are left showing round it */
  under(on: boolean) { this.root.classList.toggle('is-under', on); }
  private col: HTMLElement; private body: HTMLElement; private over: HTMLElement; private pick: HTMLElement; private tagsEl: HTMLElement;
  private typed = ''; private slots: HTMLElement[] = []; private say: Txt | null = null; private letters: HTMLElement | null = null;
  // the line-up
  private at = 0; private want = -1; private wantT = 0; private sendT = 0; private show: Show | null = null; private leaving = false;
  private showEl!: HTMLElement; private mainEl!: HTMLElement; private mainL!: Txt; private noteL!: Txt; private headL!: Txt; private navEl!: HTMLElement; private showSig = '';
  private plate!: { no: HTMLElement; kick: Txt; name: Txt; bio: Txt };
  private readonly ends = [0, 0]; private tight = false;
  private tags: { root: HTMLElement; name: Txt; vis: Vis; me: Flag; away: Flag; mark: HTMLElement; on: boolean; x: number; y: number }[] = [];
  private was = new Map<number, Person>(); private copied = 0;
  // looking on
  private who: Txt | null = null; private left: Txt | null = null;
  // between strangers: the seconds until the doors open, and the show that is asked for
  private clock: Txt | null = null; private secs = 0; private wish: Show['mode'] | null = null;
  // the line
  private tip: HTMLElement; private tipT: Txt; private tipI: HTMLElement; private down: HTMLElement; private downI: HTMLElement; private downT: Txt; private downN: Txt; private downS: Txt; private tipWas = ''; private tipFor = 0;
  device: 'kbm' | 'pad' = 'kbm'; touch = false;

  constructor(private parent: HTMLElement, private host: UiHost) {
    super(id => host.sound(id));
    const r = this.root = div('room off', parent);
    this.tagsEl = div('rm-tags off', r);
    this.col = div('col rm-col', r); this.body = div('col-body', this.col);
    this.pick = div('rm-pick off', r);
    this.over = div('rm-over off', r);
    for (let i = 0; i < SEATS; i++) {
      const t = div('rm-tag', this.tagsEl), mark = ico('check', '', t);
      this.tags.push({ root: t, name: new Txt(span('', t)), vis: new Vis(t), me: new Flag(t, 'is-me'), away: new Flag(t, 'is-away'), mark, on: false, x: NaN, y: NaN });
    }
    // over whatever is on the screen
    this.tip = div('net-tip off', parent); const said = div('net-t', this.tip); this.tipI = ico('signal', '', said); this.tipT = new Txt(span('', said));
    this.down = div('net-down off', parent);
    const d = div('net-down-c', this.down); this.downI = ico('signal', 'net-down-i', d); this.downT = new Txt(div('net-down-t', d)); this.downN = new Txt(div('net-down-n', d)); this.downS = new Txt(div('net-down-s', d));
  }

  protected scope() { return this.page === 'watch' ? this.over : this.root; }
  private get room() { return this.host.room; }

  // ---------- pages ----------
  /** a sheet that was over this has been put away */
  back() { if (this.page === 'lineup') { this.focusFirst('.rm-who'); this.look(); } else this.focusFirst(); }
  hide() { this.page = 'off'; this.root.classList.add('off'); this.under(false); this.setFocus(null); }
  open(page: 'door' | 'going' | 'lineup' | 'watch') {
    const was = this.page; this.page = page; this.root.classList.remove('off'); this.root.dataset.page = page;
    this.col.classList.toggle('off', page === 'watch'); this.over.classList.toggle('off', page !== 'watch'); this.pick.classList.toggle('off', page !== 'lineup'); this.tagsEl.classList.toggle('off', page !== 'lineup');
    this.leaving = false;
    if (page === 'door') this.buildDoor();
    else if (page === 'going') this.buildGoing();
    else if (page === 'lineup') { if (was !== 'lineup') { this.was.clear(); this.want = -1; this.show = null; this.at = this.room.seat; } this.buildLineup(); this.news(); this.measure(); this.focusFirst('.rm-who'); this.look(); }
    else this.buildWatch();
  }
  /** What became of the last visit. again: it is worth another try */
  gone(title: string, say: string, again: boolean, anybody = false) {
    const code = anybody ? '' : this.room.code;
    if (this.page === 'door' || (this.page === 'going' && this.typed)) { if (this.page !== 'door') this.open('door'); this.say?.set(say); this.sound('deny'); return; }
    this.page = 'gone'; this.root.classList.remove('off'); this.root.dataset.page = 'gone';
    this.col.classList.remove('off'); for (const e of [this.over, this.pick, this.tagsEl]) e.classList.add('off');
    const c = this.body; c.textContent = '';
    div('brand-kick', c, code ? `ROOM ${code}` : 'PLAY ONLINE');
    div('rm-gone-t', c, title); div('brand-sub', c, say);
    const list = div('plist', c);
    if (anybody && again) this.button(list, 'btn btn-primary btn-big', 'PLAY AGAIN', () => this.room.play(this.room.wanted));
    else if (again && code) this.button(list, 'btn btn-primary btn-big', 'TRY AGAIN', () => this.room.enter(code));
    else if (/reload/i.test(say)) this.button(list, 'btn btn-primary btn-big', 'RELOAD THE PAGE', () => this.room.reload());
    this.button(list, 'btn btn-big', anybody ? 'PICK A SHOW' : 'ANOTHER ROOM', () => { this.typed = ''; this.open('door'); });
    this.button(list, 'btn btn-big', 'MAIN MENU', () => this.host.quitToMenu());
    this.focusFirst();
  }

  // ---------- getting in ----------
  private buildDoor() {
    const c = this.body; c.textContent = '';
    const b = div('brand', c); div('brand-kick', b, 'PLAY ONLINE');
    const wm = div('wordmark rm-wm', b); span('', wm, 'JOIN THE'); span('wm-2', wm, 'CROWD');
    div('brand-sub', b, 'Sixteen places in the line. Whoever is out there takes some, and bots take the rest.');
    const play = this.reg(div('start rm-play', c), { act: () => { this.typed = ''; this.sound('start'); this.room.play(this.wish); } });
    span('start-l', play, 'PLAY NOW'); span('key', play, this.touch ? 'TAP' : this.device === 'pad' ? 'A' : 'ENTER');
    this.seg(c, [[null, 'ANY SHOW'], ['toyrun', MODE.toyrun], ['lss', MODE.lss]] as [Show['mode'] | null, string][], () => this.wish, m => { this.wish = m; }, 'rm-wish');
    div('lab rm-or', c, 'ONLY WITH FRIENDS');
    this.button(c, 'btn btn-big rm-open', 'OPEN A ROOM', () => { this.typed = ''; this.room.open(); });
    div('rm-orc', c, 'Or type the code of theirs.');
    const s = div('rm-slots', c); this.slots = []; for (let i = 0; i < CODE; i++) this.slots.push(div('rm-slot', s));
    this.say = new Txt(div('rm-say', c));
    const g = this.letters = div('rm-letters', c);
    for (const l of LETTERS) { const k = div('rm-letter', g, l); this.reg(k, { act: () => this.put(l) }); }
    const foot = div('rm-doorfoot', c);
    this.button(foot, 'btn', 'DELETE', () => this.rub());
    this.button(foot, 'btn', 'BACK', () => this.host.quitToMenu());
    this.paintSlots(); this.focusFirst('.rm-play');
  }
  private paintSlots() { this.slots.forEach((e, i) => { e.textContent = this.typed[i] ?? ''; e.classList.toggle('next', i === this.typed.length); }); }
  private put(l: string) {
    if (this.typed.length >= CODE) this.typed = '';
    this.typed += l; this.say?.set(''); this.paintSlots(); this.sound('tick');
    if (this.typed.length === CODE) this.room.enter(this.typed);
  }
  private rub() { if (!this.typed) { this.sound('deny'); return; } this.typed = this.typed.slice(0, -1); this.say?.set(''); this.paintSlots(); this.sound('back'); }
  /** A code, or a link with one in it, off the clipboard. */
  paste(text: string): boolean {
    if (this.page !== 'door') return false;
    const code = readCode(text.trim().replace(/^.*#/, '')); if (!code) { this.say?.set('That is not a room code.'); this.sound('deny'); return true; }
    this.typed = code; this.paintSlots(); this.room.enter(code); return true;
  }
  /** A key as typed. While there is a code to be typed the letters are letters, whatever else they do. */
  type(key: string): boolean {
    if (this.page !== 'door') return false;
    if (key === 'Backspace') { if (!this.typed) return false; this.rub(); return true; }
    if (key.length !== 1 || key === ' ') return false;
    const l = key.toUpperCase();
    if (LETTERS.includes(l)) this.put(l); else { this.say?.set('Codes never have that letter in them.'); this.sound('deny'); }
    return true;
  }
  private buildGoing() {
    const c = this.body, { code, anybody } = this.room; c.textContent = '';
    if (anybody) {
      div('brand-kick', c, 'PLAY ONLINE'); div('rm-gone-t', c, 'FINDING YOU A SHOW'); div('rm-going', c, 'Looking for a line with people in it.');
      this.button(div('plist', c), 'btn btn-big', 'NEVER MIND', () => this.room.leave()); this.focusFirst(); return;
    }
    div('brand-kick', c, code ? 'GOING INTO ROOM' : 'PLAY ONLINE');
    span('', div('rm-code', c), code || '\u2026'); div('rm-going', c, code ? 'Finding your place in the line.' : 'Opening the doors.');
    this.button(div('plist', c), 'btn btn-big', 'NEVER MIND', () => this.room.leave());
    this.fitCode(); this.focusFirst();
  }

  // ---------- the line-up ----------
  private buildLineup() {
    const c = this.body, { code, link, anybody } = this.room; c.textContent = '';
    this.headL = new Txt(div('brand-kick', c)); this.clock = null;
    if (anybody) { const n = div('rm-count', c); this.secs = 0; this.clock = new Txt(div('rm-count-n', n)); div('rm-count-t', n, 'SECONDS TO THE DOORS'); }
    else { span('', div('rm-code', c), code); this.buildWay(c, code, link); }
    this.showEl = div('rm-show', c); this.showSig = '';
    this.noteL = new Txt(div('rm-note', c));
    this.mainEl = this.reg(div('start rm-main', c), { act: () => this.main() }); this.mainL = new Txt(span('start-l', this.mainEl)); span('key', this.mainEl);
    this.navEl = div('rm-nav', c); this.buildNav();

    const p = this.pick; p.textContent = '';
    const arrow = (dir: 1 | -1) => { const b = div('rm-arrow' + (dir < 0 ? ' l' : ''), p); ico('chev', '', b); b.addEventListener('click', ev => { ev.stopPropagation(); this.setFocus(who); this.step(dir); }); return b; };
    arrow(-1);
    const who = this.reg(div('rm-who', p), { adj: d => this.step(d), act: () => this.main() }), no = div('rm-no', who), t = div('rm-who-t', who);
    this.plate = { no, kick: new Txt(div('rm-who-k', t)), name: new Txt(div('rm-who-n', t)), bio: new Txt(div('rm-who-b', t)) };
    arrow(1);
  }
  /** how others get in */
  private buildWay(c: HTMLElement, code: string, link: string) {
    const way = div('rm-way', c), q = qrPath(link);
    if (q) { const box = div('rm-qr', way); box.innerHTML = `<svg viewBox="-3 -3 ${q.n + 6} ${q.n + 6}" shape-rendering="crispEdges" aria-label="Square code for this room"><path d="${q.d}"/></svg>`; }
    const r = div('rm-way-r', way); div('rm-way-t', r, HOME.test(link) ? 'This address only works on this computer. To let others in, open the game at its network address.' : 'Scan it, send the link, or read the code out.');
    div('rm-link', r, link.replace(/^https?:\/\//, ''));
    const share = this.touch && typeof navigator.share === 'function', copy = this.button(r, 'btn rm-copy', share ? 'SEND THE LINK' : 'COPY LINK', () => {
      if (share) { void navigator.share({ title: 'Aisle Riot', text: `Room ${code}`, url: link }).catch(() => { /* they thought better of it */ }); return; }
      const l = copy.firstElementChild!, n = ++this.copied, back = () => { if (n === this.copied) l.textContent = 'COPY LINK'; };
      void copyText(link).then(ok => { l.textContent = ok ? 'COPIED' : 'COPY IT BY HAND'; window.setTimeout(back, 1800); });
    });
  }
  private buildNav() {
    const n = this.navEl; n.textContent = ''; n.classList.toggle('is-leaving', this.leaving);
    if (!this.leaving) {
      this.button(n, 'btn', 'SETTINGS', () => this.sheet('settings')); this.button(n, 'btn', 'HOW TO PLAY', () => this.sheet('how'));
      this.button(n, 'btn rm-leave', 'LEAVE', () => { this.leaving = true; this.buildNav(); this.focusFirst('.rm-stay'); });
    } else {
      div('rm-ask', n, 'GIVE UP YOUR PLACE IN THE LINE?');
      this.button(n, 'btn rm-stay', 'STAY', () => this.stay()); this.button(n, 'btn btn-danger', this.room.anybody ? 'LEAVE THE LINE' : 'LEAVE THE ROOM', () => this.room.leave());
    }
  }
  private stay() { this.leaving = false; this.buildNav(); this.focusFirst('.rm-who'); this.look(); }

  /** the next contestant that way that nobody has */
  private step(dir: number) {
    const v = this.room.view; if (!v || this.room.line !== 'in') { this.sound('deny'); return; }
    const taken = new Set(v.people.filter(p => p.id !== v.you).map(p => p.seat));
    let i = this.at < 0 && dir < 0 ? SEATS : this.at; do i += dir; while (i >= 0 && i < SEATS && taken.has(i));
    if (i < 0 || i >= SEATS) { this.sound('deny'); return; }
    this.at = this.want = i; this.wantT = performance.now(); this.sendT = this.wantT + 140; this.sound('tick'); this.paint(); this.look();
  }
  /** The one thing to do here: for the host to start the show, for everybody else to say that they are ready. */
  main() {
    const { room } = this, v = room.view, me = v?.people.find(p => p.id === v.you); if (this.page !== 'lineup' || !v || !me) return;
    this.flush();
    if (room.line !== 'in' || v.playing || (this.at < 0 && !room.host)) { this.sound('deny'); return; }
    if (room.host) { this.sound('start'); room.start(false); } else { this.sound(me.ready ? 'back' : 'stamp'); room.ready(!me.ready); }
  }
  /** a contestant chosen a moment ago is asked for now */
  private flush() { if (this.sendT) { this.sendT = 0; if (this.want >= 0 && this.want !== this.room.seat) this.room.sit(this.want); } }
  private look() { const wide = this.at < 0 || !!this.me?.ready || !this.focus || !this.pick.contains(this.focus); this.tagsEl.classList.toggle('is-wide', wide); this.onLook(this.at, wide); }
  private get me() { const v = this.room.view; return v?.people.find(p => p.id === v.you); }
  protected override setFocus(e: HTMLElement | null, scroll = false) { super.setFocus(e, scroll); if (this.page === 'lineup') this.look(); }

  /** Who is standing where, for the picture. */
  stands(): Stand[] {
    const v = this.room.view, out: Stand[] = new Array(SEATS).fill('bot');
    for (const p of v?.people ?? []) { const s = p.id === v!.you ? this.at : p.seat; if (s >= 0) out[s] = !p.here ? 'away' : p.ready ? 'ready' : 'here'; }
    return out;
  }

  /** Something has changed in the room. */
  news() {
    const { room } = this, v = room.view; if (!v || this.page !== 'lineup') return;
    if (this.want >= 0 && room.seat === this.want) this.want = -1;
    if (this.want < 0) this.at = room.seat;
    // who came, went and is ready is heard as well as seen
    const first = !this.was.size;
    if (!first) for (const p of v.people) { const o = this.was.get(p.id); if (p.id === v.you) continue; if (!o) this.sound('toggle'); else if (p.ready && !o.ready) this.sound('stamp'); }
    if (!first) for (const id of this.was.keys()) if (!v.people.some(p => p.id === id)) this.sound('back');
    this.was = new Map(v.people.map(p => [p.id, p]));
    if (!room.host || !this.show) this.show = { ...v.settings };
    this.buildShow(); this.paint(); this.look();
  }
  private number(e: HTMLElement, i: number) { const c = CONTESTANTS[i]; e.textContent = String(i + 1).padStart(2, '0'); e.style.background = chipCss(i); e.style.color = c.lit >= 56 || (c.hue >= 40 && c.hue <= 190 && c.lit >= 42) ? '#000' : '#fff'; }
  private buildShow() {
    const e = this.showEl, host = this.room.host, s = this.show!, sig = JSON.stringify(host ? [1, s.mode] : [0, s]);
    if (sig === this.showSig) return;
    const had = [...e.querySelectorAll('.nav')].indexOf(this.focus!); this.showSig = sig; e.textContent = '';
    if (!host) {
      div('lab', e, 'TONIGHT\u2019S SHOW'); div('rm-show-t', e, s.mode === 'lss' ? 'LAST SHOPPER STANDING' : 'TOY RUN');
      div('rm-show-s', e, `${s.mode === 'toyrun' ? count(s.minutes, 'minute', 'minutes') + ' on the clock' : 'No clock'}, ${DIFF[s.difficulty].toLowerCase()} bots, ${s.mixed ? 'and a rearranged store' : 'in the usual store'}.${this.room.anybody ? '' : ' The host picks.'}`);
      return;
    }
    const row = (label: string) => { const r = div('opt', e); div('opt-l', r, label); return r; }, tell = () => { this.room.set({ ...s }); this.buildShow(); };
    this.seg(row('SHOW'), [['toyrun', MODE.toyrun], ['lss', MODE.lss]] as ['toyrun' | 'lss', string][], () => s.mode, m => { s.mode = m; tell(); });
    if (s.mode === 'toyrun') this.seg(row('CLOCK'), [[5, '5 MIN'], [10, '10 MIN']] as [number, string][], () => s.minutes, m => { s.minutes = m; tell(); });
    this.seg(row('BOTS'), DIFF.map((d, i) => [i, d]) as [number, string][], () => s.difficulty, d => { s.difficulty = d; tell(); });
    this.seg(row('STORE'), [[false, 'THE USUAL'], [true, 'REARRANGED']] as [boolean, string][], () => !!s.mixed, m => { s.mixed = m; tell(); });
    const now = e.querySelectorAll<HTMLElement>('.nav'); if (had >= 0) this.setFocus(now[Math.min(had, now.length - 1)]);
  }
  private paint() {
    const { room } = this, v = room.view, me = this.me; if (!v || !me) return;
    const people = v.people.filter(p => p.seat >= 0), others = people.filter(p => p !== me), ready = others.filter(p => p.ready).length, on = v.people.length - people.length;
    this.headL.set(`${count(people.length, 'PLAYER')} \u00b7 ${count(SEATS - people.length, 'BOT')}`);
    const wait = v.playing;
    const idle = this.at < 0 && !room.host; // (a seventeenth: there is no place for them until somebody leaves one)
    this.mainL.set(wait ? 'SWEEPING UP' : room.host ? 'START THE SHOW' : idle ? 'LOOKING ON' : me.ready ? 'READY' : 'I\u2019M READY');
    this.mainEl.classList.toggle('is-done', wait || idle || (!room.host && me.ready));
    this.mainEl.querySelector('.key')!.textContent = this.touch ? 'TAP' : this.device === 'pad' ? 'MENU' : 'ENTER';
    const looking = on ? ` ${on === 1 ? 'One is' : `${on} are`} looking on.` : '';
    this.noteL.set(wait ? 'The last show is still coming down. One moment.'
      : room.host ? (!others.length ? 'Nobody else is here yet. Send them the code, or start against fifteen bots.' : ready === others.length ? `${others.length === 1 ? 'The other player is' : `All ${others.length} of the others are`} ready.${looking}` : `${ready} of ${others.length} ready. You can start without the rest.${looking}`)
      : idle ? (people.length < SEATS ? 'There is a place free. Pick who you are to be in the show.' : 'All sixteen places are taken. You will see the show, and can have the first place that comes free.')
      : room.anybody ? (me.ready ? (others.length ? `You are in. The doors open sooner once everybody is ready: ${ready} of ${others.length} of the others ${ready === 1 ? 'is' : 'are'}.` : 'You are in. Bots have the other fifteen places.') : 'Pick who you are. The doors open by themselves, and bots have whatever places are left.')
      : me.ready ? `You are in. The host starts the show.${looking}` : `Pick who you are, then say when.${looking}`);
    const i = this.at; this.plate.no.classList.toggle('off', i < 0); this.plate.kick.set(room.host ? 'YOU ARE \u00b7 HOST' : 'YOU ARE');
    if (i < 0) { this.plate.name.set('LOOKING ON'); this.plate.bio.set('In nobody\u2019s shoes, for now.'); }
    else { this.number(this.plate.no, i); this.plate.name.set(CONTESTANTS[i].name.toUpperCase()); this.about(); }
    const by = new Map<number, Person>(); for (const p of v.people) if (p !== me && p.seat >= 0) by.set(p.seat, p);
    this.tags.forEach((t, k) => {
      const p = k === i ? me : by.get(k), mine = p === me;
      // (somebody with no name over them is a bot)
      t.on = !!p; if (!p) return;
      t.me.set(mine); t.away.set(!p.here); setIco(t.mark, !p.here ? 'signal' : p.id === v.host ? 'crown' : p.ready ? 'check' : 'person');
      t.name.set(mine ? 'YOU' : CONTESTANTS[k].name.toUpperCase());
    });
  }

  /** The seconds until the doors open, between strangers. */
  private tick() {
    const secs = Math.ceil(this.room.starts / 1000); if (!this.clock || secs === this.secs) return;
    if (secs && secs <= 3 && this.secs) this.sound('tick');
    this.secs = secs; this.clock.set(secs || '\u2013');
  }

  // ---------- looking on ----------
  private buildWatch() {
    const o = this.over; o.textContent = '';
    const top = div('rm-top', o); div('brand-kick', top, `ROOM ${this.room.code}`); this.left = new Txt(div('rm-watch-s', top));
    this.button(top, 'btn', 'LEAVE', () => this.room.leave());
    const p = div('rm-pick', o), arrow = (dir: 1 | -1) => { const b = div('rm-arrow' + (dir < 0 ? ' l' : ''), p); ico('chev', '', b); b.addEventListener('click', ev => { ev.stopPropagation(); this.setFocus(who); this.follow(dir); }); };
    arrow(-1);
    const who = this.reg(div('rm-who', p), { adj: d => this.follow(d as 1 | -1), act: () => this.follow(1) }), no = div('rm-no', who), t = div('rm-who-t', who);
    this.seen = { no, id: -1 }; div('rm-who-k', t, 'LOOKING ON AT'); this.who = new Txt(div('rm-who-n rm-watch-n', t));
    arrow(1);
    this.focusFirst('.rm-who');
  }
  private seen: { no: HTMLElement; id: number } | null = null;
  private follow(dir: 1 | -1) { this.sound('tick'); this.onFollow(dir); }
  watching(w: World, id: number) {
    if (this.page !== 'watch') return;
    if (this.seen && this.seen.id !== id) { this.seen.id = id; this.who?.set(CONTESTANTS[id].name.toUpperCase()); this.number(this.seen.no, id); }
    const next = this.room.seat >= 0 ? 'You are in the next one.' : 'Every place in the next one is taken.';
    this.left?.set(w.mode === 'toyrun' ? `${next} ${mmss(w.ms.phase === 'play' ? w.ms.duration - w.time : w.ms.duration)} left of this.` : `${next} ${w.aliveCount()} still standing in this.`);
  }

  // ---------- all of it ----------
  nav(k: NavKey) {
    if (this.page === 'off') return;
    if (k === 'back') {
      if (this.page === 'door') { if (this.typed) this.rub(); else { this.sound('back'); this.host.quitToMenu(); } return; }
      this.sound('back');
      if (this.page === 'going') this.room.leave();
      else if (this.page === 'gone') this.host.quitToMenu();
      else if (this.page === 'watch') this.setFocus(this.over.querySelector<HTMLElement>('.rm-top .btn'));
      else if (this.page === 'lineup') { if (this.leaving) this.stay(); else if (this.me?.ready && !this.room.host) this.room.ready(false); else { this.leaving = true; this.buildNav(); this.focusFirst('.rm-stay'); } }
      return;
    }
    if (k === 'tabPrev' || k === 'tabNext') { const d = k === 'tabNext' ? 1 : -1; if (this.page === 'lineup') { this.focusFirst('.rm-who'); this.step(d); } else if (this.page === 'watch') this.follow(d); return; }
    this.go(k);
  }

  /** Every frame, whatever is on the screen. view: where the picture has everybody (the line-up). */
  frame(dt: number, view: ViewApi, device: 'kbm' | 'pad', touch: boolean) {
    if (device !== this.device || touch !== this.touch) { this.device = device; this.touch = touch; this.root.querySelectorAll('.rm-play .key').forEach(e => { e.textContent = touch ? 'TAP' : device === 'pad' ? 'A' : 'ENTER'; }); if (this.page === 'lineup') this.paint(); }
    if (this.page === 'lineup') {
      this.tick(); const now = performance.now();
      if (this.sendT && now >= this.sendT) this.flush();
      if (this.want >= 0 && now - this.wantT > 1500 && !this.sendT) { this.want = -1; this.news(); } // (somebody else got there first)
      const px = parseFloat(this.root.style.fontSize) || 16; let tight = false; this.ends.fill(-1e9);
      this.tags.forEach((t, i) => {
        const on = t.on && view.project(placeX(i), placeY(i), placeZ(i) + HEAD_UP, P) && P.x > -80 && P.x < view.width + 80; t.vis.set(on); if (!on) return;
        const x = Math.round(clamp(P.x, 1.4 * px, view.width - 1.4 * px)), y = Math.round(Math.max(P.y, 2 * px)); if (x !== t.x || y !== t.y) { t.x = x; t.y = y; t.root.style.transform = `translate(${x}px,${y}px) translate(-50%,-100%)`; }
        // (one row and the other are a head apart: only neighbours in the same one get in each other's way)
        const half = ((i === this.at ? 3 : CONTESTANTS[i].name.length) * 0.29 + 1.23) * 1.12 * px * (this.tight ? 1.04 : 1); if (x - half < this.ends[i & 1]) tight = true; this.ends[i & 1] = x + half;
      });
      // no room for every name: everybody's sign, and one's own name
      if (tight !== this.tight) { this.tight = tight; this.tagsEl.classList.toggle('is-tight', tight); }
      this.about();
    }
    this.trouble(dt);
  }
  /** a word about who they have picked, or why nobody is standing there */
  private about() {
    if (this.at < 0) return;
    const card = castCard(this.at), k = this.host.coming(this.at);
    this.plate.bio.set(k < 0 ? `${card.age}. ${card.bio}` : k < 100 ? `On their way to the store: ${k}%.` : 'At the door. One moment.');
  }
  private trouble(dt: number) {
    const { room } = this, t = room.trouble, screen = this.parent.dataset.screen, lost = t === 'lost';
    // the ending and the receipt are this page's own, and go on without the room: there it is said, and not shouted
    // (nor over the menu, or a line-up that has been out of reach for longer than anybody's place is kept: there is a way out on both)
    const secs = Math.ceil(room.left), dim = lost && screen !== 'results' && screen !== 'pause' && !(screen === 'room' && !secs) && !this.parent.classList.contains('is-ending');
    // (between strangers somebody who is not there is not waited for)
    const doze = dim ? 0 : Math.ceil(room.dozing);
    this.down.classList.toggle('off', !dim && !doze);
    if (dim || doze) { setIco(this.downI, dim ? 'signal' : 'person'); this.downT.set(dim ? 'CONNECTION LOST' : 'STILL THERE?'); }
    if (doze) { this.downN.set(doze); this.downS.set(`${screen === 'pause' ? 'Close this menu and get moving' : 'Move, or press anything'}, and the cart stays yours. Otherwise a bot takes it from here.`); }
    if (dim) { this.downN.set(secs || ''); this.downS.set(!secs ? 'Nobody is answering. Still trying: if it is the server that is down, the show will be waiting for you. The menu is there if you would rather leave.' : screen === 'room' ? 'Getting you back in. Your place in the line is being kept.' : 'Getting you back in. Your contestant is standing where you left them.'); }
    // a word about a line that is only slow has to be true for a moment before it is said, and for a while after
    // (and not to somebody reading a menu or their receipt, who has no use for it)
    const reading = screen === 'pause' || screen === 'results' || this.parent.classList.contains('is-ending');
    const say = dim || doze || !t || (reading && !lost) ? '' : lost ? (secs ? `CONNECTION LOST \u00b7 ${secs}` : 'CONNECTION LOST \u00b7 STILL TRYING') : t === 'held' ? `THE SERVER WAS AWAY \u00b7 WAITING FOR ${room.waiting} MORE` : t === 'patchy' ? 'WAITING FOR THE ROOM' : 'SLOW CONNECTION';
    this.tipFor = say ? Math.min(2, this.tipFor + dt) : reading ? 0 : Math.max(0, this.tipFor - dt);
    if (say) this.tipWas = say;
    const on = !dim && (say ? this.tipFor > 0.25 || lost || t === 'held' : this.tipFor > 1.2);
    this.tip.classList.toggle('off', !on); this.parent.classList.toggle('net-on', on); if (on) { this.tip.style.fontSize = this.host.settings.hudScale + 'em'; this.tipT.set(this.tipWas); setIco(this.tipI, 'signal'); }
  }
  private w = 1; private h = 1;
  /** what is left of the picture beside or over the words */
  private measure() {
    if (this.page === 'lineup' || this.page === 'going') this.fitCode();
    if (this.page !== 'lineup') return;
    const tall = this.root.classList.contains('tall'); this.onRoom(tall ? 0 : this.col.offsetWidth / this.w, 1 - this.pick.offsetTop / this.h);
  }
  /** The code as big as it will go: five letters that may all be Ms, or none. */
  private fitCode() {
    const e = this.body.querySelector<HTMLElement>('.rm-code'); if (!e) return;
    e.style.fontSize = ''; const t = e.firstElementChild as HTMLElement, qr = this.root.classList.contains('tall') ? this.body.querySelector<HTMLElement>('.rm-qr') : null;
    const free = (qr ? qr.offsetLeft - e.offsetLeft - 8 : this.body.clientWidth), is = t.offsetWidth;
    e.style.height = ''; if (is > free) { e.style.height = e.offsetHeight + 'px'; e.style.fontSize = (parseFloat(getComputedStyle(e).fontSize) * free) / is + 'px'; }
  }
  /** Fit the type to the picture: these are read on phones held either way up, as well as across a room. */
  fit(w: number, h: number) {
    const tall = w / h < 0.9, short = !tall && h < 560;
    this.root.classList.toggle('tall', tall); this.root.classList.toggle('short', short);
    this.root.style.fontSize = (tall ? clamp(Math.min(w / 33, h / 62), 9, 20) : short ? clamp(h / 37, 8.6, 14) : Math.max(11, 16 * clamp(Math.min(w / 1600, h / 900), 0.44, 1.7))).toFixed(2) + 'px';
    this.w = w; this.h = h; this.measure();
  }
}
const P = { x: 0, y: 0 };

/** The clipboard may be out of bounds (an address that is not https): then the old way, by selecting something. */
async function copyText(t: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(t); return true; } catch { /* the old way */ }
  const e = el('textarea', '', document.body, t); e.value = t; e.style.cssText = 'position:fixed;opacity:0'; e.select();
  try { return document.execCommand('copy'); } catch { return false; } finally { e.remove(); }
}

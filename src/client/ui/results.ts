// The closing segment: the podium and tonight's prize package, the honours, the full standings,
// and the receipt (what you banked, where you finished, what it earned).
import type { World } from '../../sim/world';
import type { Shopper } from '../../sim/state';
import type { Mode } from '../../sim/defs';
import type { UiHost, NavKey } from '../api';
import { MODE_INFO } from '../api';
import { Rewards, STAMPS, UNLOCKS, levelProgress, ordinal, TOP_LEVEL } from '../settings';
import { div, span, mmssFloor } from './dom';
import { chipCss } from './hud';
import { counted } from '../../sim/modes';
import { castCard } from '../cast';
import { grandPrize, consolationPrize } from '../sponsors';
import { nameOf as nameFor, say } from '../rivals';
import { yours } from '../looks';
const WHAT = { outfit: 'OUTFIT', decal: 'CART FLAG', part: 'ON THE CART', back: 'ON THE BAG' } as const;

const CAUSE: Record<string, string> = {
  jab: 'JABBED OUT', haymaker: 'HAYMAKER', charge: 'SHOULDER CHARGE', tackle: 'FLYING TACKLE', shove: 'SHOVED OUT',
  bat: 'FOAM BAT', homer: 'HOME RUN SWING', noodle: 'MEGA NOODLE', gunk: 'GUNKED', marbles: 'MARBLES',
  blaster: 'FOAM DARTS', dart: 'FOAM DARTS', dodgeball: 'DODGEBALL', ball: 'DODGEBALL',
  bowl: 'BOWLED OVER', crash: 'A CART CRASH', slam: 'LANDED ON BY A CART',
  cart: 'RUN DOWN BY A CART', impact: 'RUN DOWN BY A CART', ram: 'RAMMED BY A CART', ride: 'RUN DOWN BY A RIDE-ON', 'ride-on': 'RUN DOWN BY A RIDE-ON',
  'closing time': 'CLOSING TIME', left: 'LEFT THE SHOW',
};
// Honours read out over the credits: one per stat, only when somebody actually did the thing.
const HONOURS: { key: 'rams' | 'taunts' | 'downs' | 'slips' | 'stolen' | 'strikes' | 'air'; title: string; what: string; one: string }[] = [
  { key: 'downs', title: 'SCHOOLYARD LEGEND', what: 'knockdowns dealt', one: 'knockdown dealt' },
  { key: 'rams', title: 'DEMOLITION DERBY', what: 'cart rams', one: 'cart ram' },
  { key: 'strikes', title: 'KINGPIN', what: 'strikes bowled', one: 'strike bowled' },
  { key: 'air', title: 'FREQUENT FLYER', what: 'metre jump', one: 'metre jump' },
  { key: 'stolen', title: 'STICKY FINGERS', what: 'boxes stolen', one: 'box stolen' },
  { key: 'taunts', title: 'BIGGEST SHOW-OFF', what: 'taunts', one: 'taunt' },
  { key: 'slips', title: 'FLOOR INSPECTOR', what: 'slips suffered', one: 'slip suffered' },
];
const fig = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export class Results {
  root: HTMLElement;
  private btns: HTMLElement[] = []; private focus = 0;
  private timers: number[] = [];
  open = false;
  /** the title with this mode's contestants introduced, ROLL TAPE focused (set by the shell: ui/index.ts) */
  toLineup: ((mode: Mode) => void) | null = null;
  /** the table, with the points of this episode still to go on (ui/index.ts) */
  toSeason: () => void = () => {};
  constructor(parent: HTMLElement, private host: UiHost) { this.root = div('results off', parent); }

  hide() { this.open = false; this.again = this.room = null; this.asked = false; this.root.classList.add('off'); for (const t of this.timers) clearTimeout(t); this.timers.length = 0; this.root.textContent = ''; }

  show(w: World, meId: number, rw: Rewards) {
    this.hide();
    this.open = true;
    const r = this.root; r.classList.remove('off');
    const me = w.shoppers[meId], n = counted(w).length, lss = w.mode === 'lss', practice = w.mode === 'practice';
    const rm = this.host.settings.reduceMotion;
    div('results-scrim', r);
    const wrap = div('res', r);

    // ---- headline ----
    const head = div('res-head', wrap);
    div('res-kick', head, practice ? 'PRACTICE AISLE · REHEARSAL OVER' : `${MODE_INFO[w.mode].name.toUpperCase()} · THAT IS OUR SHOW`);
    const winners = w.ms.winners;
    const shared = winners.length > 1 && winners.includes(meId);
    const title = practice ? 'READY FOR THE FLOOR' : rw.won ? (shared ? 'SHARED FIRST PLACE' : lss ? 'LAST SHOPPER STANDING' : 'FIRST PLACE') : `${ordinal(rw.place).toUpperCase()} OF ${n}`;
    const t = div('res-title' + (rw.won ? ' won' : ''), head, title);
    void t;
    const nameList = winners.filter(i => i !== meId).map(i => w.shoppers[i].name.toUpperCase());
    const names = nameList.length > 1 ? nameList.slice(0, -1).join(', ') + ' and ' + nameList[nameList.length - 1] : nameList.join('');
    let sub = '';
    if (practice) sub = 'You swept, built, fought for your cart and read the receipt. The audience is cautiously impressed.';
    else if (rw.won && !shared) sub = lss ? 'Everyone else is on the floor. The store and the prize package are yours.' : `${me.score} boxes banked. Nobody had more. Somebody call your parents.`;
    else if (shared) sub = `Level with ${names} on ${me.score}. Split the prize nicely.`;
    else if (winners.length) sub = lss ? `${names} outlasted the floor. You get our sincere thanks for playing.` : `${names} won with ${w.shoppers[winners[0]].score}. You banked ${me.score}, and our sincere thanks for playing.`;
    div('res-sub', head, sub);
    // who took it personally
    const rv = rw.rival;
    if (rv && (rv.settled || rv.next >= 0)) {
      const e = div('res-rv', head), next = rv.next >= 0 && rv.over ? `${nameFor(rv.next)} ${rv.settled ? 'is next' : 'will remember this'}` : '';
      if (rv.settled) { const hat = yours(rv.rival); span('res-rv-t', e, `SETTLED WITH ${nameFor(rv.rival).toUpperCase()}`); span('res-rv-s', e, `${hat.charAt(0).toUpperCase()}${hat.slice(1)}, and in your locker.${next ? ` ${next.charAt(0)}${next.slice(1)}. ${say(rv.over!)}` : ''}`); }
      else { span('res-rv-t', e, next.toUpperCase()); span('res-rv-s', e, say(rv.over!)); }
    }

    if (rw.last) { const e = div('res-rv', head); span('res-rv-t', e, 'THE PAPER CROWN'); span('res-rv-s', e, 'For whoever came last. It is on you until the next episode, or until you take it off in your locker.'); }

    const body = div('res-body', wrap);

    // ---- receipt ----
    const paperWrap = div('paper-wrap', body);
    const paper = div('paper', paperWrap);
    const line = (l: string, v: string, cls = '') => { const e = div('pl ' + cls, paper); span('pl-l', e, l); span('pl-d', e); span('pl-v', e, v); return e; };
    const rule = () => div('prule', paper);
    div('p-brand', paper, 'THE BIG BOX');
    div('p-c', paper, 'STORE 001 · AISLE RIOT LIVE');
    div('p-c', paper, `${MODE_INFO[w.mode].name.toUpperCase()} · ${mmssFloor(w.time)} ON THE CLOCK · ${n} SHOPPERS`);
    rule();
    line('TOTE', String(me.sTote)); line('TAGGED CART', String(me.sCart)); line('DISPLAY BIN', String(me.sBin)); if (w.mode === 'toyrun') line('SHOW PRIZES', String(me.prize));
    rule();
    line('TOTAL BOXES', String(me.score), 'pl-big');
    if (!practice) line('FINISH', `${ordinal(rw.place).toUpperCase()} OF ${n}`, 'pl-big');
    if (lss && me.state === 'out' && me.cause) line('WENT OUT TO', CAUSE[me.cause] ?? me.cause.toUpperCase());
    rule();
    const st = me.stat;
    const grid = div('p-grid g8', paper);
    const cell = (l: string, v: number) => { const c = div('p-cell', grid); div('p-cell-v', c, String(v)); div('p-cell-l', c, l); };
    cell('SWEPT', st.swept); cell('STOLEN', st.stolen); cell('LOST', st.lost); cell('BUILT', st.built); cell('KOS', st.kos); cell('DOWNS', st.downs); cell('RAMS', st.rams); cell('FALLS', st.falls);
    rule();
    div('p-h', paper, 'LOYALTY POINTS');
    for (const l of rw.lines) line(l.label.toUpperCase(), '+' + l.xp);
    if (!rw.lines.length) line('NOTHING THIS TIME', '+0');
    line('POINTS THIS MATCH', `+${rw.xp} XP`, 'pl-big');
    const lv = div('p-level', paper);
    const lvl = (n: number) => (n > TOP_LEVEL ? 'TOP' : 'LVL ' + n), lvA = span('p-lv', lv, 'LVL ' + rw.levelBefore);
    const bar = span('p-bar', lv); const fill = span('p-fill', bar);
    const lvB = span('p-lv', lv, lvl(rw.levelBefore + 1));
    const p = this.host.profile;
    const before = Math.max(0, p.xp - rw.xp);
    const fromP = levelProgress(before).k, at = levelProgress(p.xp), toP = at.k, ups = rw.levelAfter - rw.levelBefore;
    fill.style.width = (fromP * 100) + '%';
    const lvNote = div('p-c p-lvnote', paper, ups > 0 ? `LEVEL ${rw.levelAfter} REACHED` : at.of ? `${at.of - at.done} XP TO LEVEL ${rw.levelAfter + 1}` : 'THERE IS NO LEVEL AFTER THIS ONE');
    void lvNote;
    const later = (ms: number, fn: () => void) => { if (rm) fn(); else this.timers.push(window.setTimeout(fn, ms)); };
    if (ups > 0) {
      later(500, () => { fill.style.width = '100%'; });
      later(1300, () => { fill.style.transition = 'none'; fill.style.width = '0%'; lvA.textContent = 'LVL ' + rw.levelAfter; lvB.textContent = lvl(rw.levelAfter + 1); this.host.sound('level'); void fill.offsetWidth; fill.style.transition = ''; fill.style.width = (toP * 100) + '%'; });
    } else later(500, () => { fill.style.width = (toP * 100) + '%'; });
    if (rw.newUnlocks.length) {
      rule(); div('p-h', paper, 'NEW IN YOUR LOCKER');
      for (const id of rw.newUnlocks) { const u = UNLOCKS.find(x => x.id === id); if (u) line(u.name.toUpperCase(), WHAT[u.kind]); }
    }
    rule();
    div('p-c p-end', paper, practice ? 'PRACTICE AISLE · NO PURCHASE NECESSARY' : 'ALL TOTALS FINAL AT THE BUZZER · PRIZES NOT ACTUAL SIZE');
    div('p-c p-end', paper, 'THANK YOU FOR SHOPPING THE BIG BOX');
    const bc = div('p-barcode', paper);
    let bs = (w.opts.seed * 2654435761) >>> 0;
    for (let i = 0; i < 46; i++) { bs = (bs * 1664525 + 1013904223) >>> 0; const b = span('', bc); b.style.width = (1 + (bs >>> 29)) * 0.08 + 'em'; b.style.marginRight = (1 + ((bs >>> 26) & 3)) * 0.07 + 'em'; }
    // stamps thump on after the points settle
    if (rw.newStamps.length) {
      const layer = div('p-stamps', head);
      rw.newStamps.slice(0, 3).forEach((id, i) => {
        const sdef = STAMPS.find(x => x.id === id); if (!sdef) return;
        const s = div('inkstamp off', layer);
        s.style.setProperty('--rot', ([-4, 3, -2, 4][i % 4]) + 'deg');
        
        span('inkstamp-k', s, 'STAMP EARNED'); span('inkstamp-n', s, sdef.name.toUpperCase());
        later(1500 + i * 420, () => {
          s.classList.remove('off'); this.host.sound('stamp');
          if (!rm) s.animate([{ transform: 'rotate(var(--rot)) scale(2.4)', opacity: 0 }, { transform: 'rotate(var(--rot)) scale(0.94)', opacity: 1, offset: 0.6 }, { transform: 'rotate(var(--rot)) scale(1)', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.3,1.4,.5,1)' });
        });
      });
    }
    // long receipts tighten up before they shrink, so the barcode always lands on the paper
    const room = paperWrap.clientHeight;
    if (room > 0 && paper.offsetHeight > room) {
      paper.classList.add('tight');
      if (paper.offsetHeight > room) paper.style.fontSize = (0.84 * Math.max(0.84, room / paper.offsetHeight)).toFixed(3) + 'em';
    }

    const side = div('res-side', body);
    const ord = counted(w);
    if (lss) ord.sort((a, b) => (a.place || 99) - (b.place || 99) || a.id - b.id); else ord.sort((a, b) => b.score - a.score || a.id - b.id);
    const nameOf = (s: Shopper) => (s.id === meId ? 'YOU' : s.name.toUpperCase());
    const seed = w.opts.seed | 0;
    const grand = grandPrize(seed), consolation = (s: Shopper) => consolationPrize(seed, s.id);

    // ---- closing segment: podium, prize package, honours ----
    if (!practice && ord.length >= 3) {
      const band = div('closing', side);
      const pod = div('pod', band);
      const steps = div('pod-steps', pod);
      for (const k of [1, 0, 2]) { // second, first, third: the way the risers stand
        const s = ord[k];
        const c = div('pod-c pod-' + (k + 1) + (s.id === meId ? ' is-me' : ''), steps);
        const who = div('pod-who', c);
        const chip = span('chip', who); chip.style.background = chipCss(s.id);
        span('pod-n', who, nameOf(s));
        const blk = div('pod-blk', c);
        div('pod-p', blk, String(s.place || k + 1)); // (a tie shares its number)
        div('pod-s', blk, lss ? (k === 0 ? 'LAST STANDING' : `${s.stat.kos} KO`) : `${s.score} ${s.score === 1 ? 'BOX' : 'BOXES'}`);
      }
      const champ = ord[0], card = castCard(champ.id);
      const prize = div('prize', pod);
      div('lab', prize, "TONIGHT'S PRIZE PACKAGE");
      div('prize-t', prize, grand + '.');
      div('prize-s', prize, champ.id === meId
        ? 'All yours. Taxes are your problem.'
        : `Goes home with ${champ.name}, ${card.age}, of ${card.from}. ${card.bio}`);
      if (!winners.includes(meId)) { const mineP = div('prize-c', pod); span('lab', mineP, 'YOU TAKE HOME'); span('prize-cv', mineP, cap(consolation(me)) + '.'); }

      const aw = div('aw', band);
      div('lab', aw, "TONIGHT'S HONOURS");
      let any = 0;
      for (const h of HONOURS) {
        let best: Shopper | null = null;
        for (const s of ord) { const v = s.stat[h.key]; if (v > 0 && (!best || v > best.stat[h.key] || (v === best.stat[h.key] && s.id === meId))) best = s; }
        if (!best) continue;
        any++;
        const row = div('aw-r' + (best.id === meId ? ' is-me' : ''), aw);
        const l = div('aw-l', row); div('aw-t', l, h.title);
        const who = div('aw-w', l); const chip = span('chip', who); chip.style.background = chipCss(best.id); span('', who, `${nameOf(best)} · ${fig(best.stat[h.key])} ${best.stat[h.key] === 1 ? h.one : h.what}`);
        div('aw-v', row, fig(best.stat[h.key]));
      }
      if (!any) div('aw-none', aw, 'Nobody rammed, taunted, slipped or stole anything. The network would like a word.');
    }

    // ---- standings ----
    const tbl = div('ftable' + (lss ? ' lss' : ''), side);
    const hd = div('frow fhead', tbl);
    if (lss) hd.innerHTML = '<span class="fc r">PLACE</span><span class="fc n">SHOPPER</span><span class="fc w">WENT OUT TO</span><span class="fc g">TAKES HOME</span><span class="fc">KO</span><span class="fc t">BOXES</span>';
    else hd.innerHTML = '<span class="fc r">#</span><span class="fc n">SHOPPER</span><span class="fc g">TAKES HOME</span><span class="fc">TOTE</span><span class="fc">CART</span><span class="fc">BIN</span><span class="fc">PRIZE</span><span class="fc t">TOTAL</span>';
    const rowsEl = div('frows', tbl);
    let html = '';
    for (const s of ord) {
      const win = winners.includes(s.id);
      const cls = 'frow' + (s.id === meId ? ' is-me' : '') + (win ? ' is-win' : '');
      const nm = `<i class="chip" style="background:${chipCss(s.id)}"></i><b>${esc(s.id === meId ? 'YOU' : s.name.toUpperCase())}</b>${win ? '<em class="wintag">WINNER</em>' : ''}`;
      const place = s.place || (lss ? 1 : 0);
      const gift = `<span class="fc g">${practice ? '' : esc(win ? 'The prize package' : cap(consolation(s)))}</span>`;
      if (lss) html += `<div class="${cls}"><span class="fc r">${place ? ordinal(place).toUpperCase() : '—'}</span><span class="fc n">${nm}</span><span class="fc w">${win ? 'STILL STANDING' : esc(CAUSE[s.cause] ?? s.cause.toUpperCase())}</span>${gift}<span class="fc">${s.stat.kos}</span><span class="fc t">${s.score}</span></div>`;
      else html += `<div class="${cls}"><span class="fc r">${place || '—'}</span><span class="fc n">${nm}</span>${gift}<span class="fc">${s.sTote}</span><span class="fc">${s.sCart}</span><span class="fc">${s.sBin}</span><span class="fc">${s.prize}</span><span class="fc t">${s.score}</span></div>`;
    }
    rowsEl.innerHTML = html;

    // ---- actions ----
    const foot = div('res-foot', side);
    this.btns.length = 0;
    const mk = (cls: string, label: string, act: () => void) => {
      const b = div('btn btn-big ' + cls, foot); span('btn-l', b, label);
      const i = this.btns.length;
      b.addEventListener('pointerenter', () => { if (this.focus !== i) { this.setFocus(i); this.host.sound('hover'); } });
      b.addEventListener('click', () => { this.host.sound('click'); act(); });
      (b as any)._act = act;
      this.btns.push(b); return b;
    };
    if (practice) {
      // on to a real episode: the practice aisle was the warm-up for this. Like every episode it opens with
      // tonight's contestants (and the clock it will run), one more press from there
      const first = this.host.profile.matches === 0;
      mk('btn-primary', first ? 'FIRST EPISODE: TOY RUN' : 'PLAY A TOY RUN', () => {
        if (this.toLineup) this.toLineup('toyrun');
        else { const st = this.host.settings; this.host.startMatch({ mode: 'toyrun', minutes: st.minutes, difficulty: st.difficulty }); }
      });
      mk('', 'PRACTICE AGAIN', () => this.host.restart());
    } else if (this.host.room.line !== 'off' && this.host.room.anybody) {
      // between strangers the next one starts by itself, for whoever is still here
      this.again = mk('btn-primary', 'NEXT SHOW', () => this.rematch()); this.room = div('res-room', side); foot.before(this.room);
      mk('', 'LEAVE', () => this.host.room.leave());
      this.news();
    } else if (this.host.room.line !== 'off') {
      // everybody who was in it: the same again, somebody or something else, or home
      this.again = mk('btn-primary', '', () => this.rematch()); this.room = div('res-room', side); foot.before(this.room);
      mk('', 'CHANGE THE LINE-UP', () => this.host.room.lineup()); mk('', 'LEAVE', () => this.host.room.leave());
      this.news();
    } else if (this.host.season.on) mk('btn-primary', 'THE SEASON', () => this.toSeason());
    else mk('btn-primary', 'NEXT EPISODE', () => this.host.restart());
    if (this.host.room.line === 'off') mk('', 'MAIN MENU', () => this.host.quitToMenu());
    this.focus = -1; this.setFocus(0);
    const mine = rowsEl.querySelector('.is-me'); if (mine) (mine as HTMLElement).scrollIntoView({ block: 'nearest' });
    if (this.root.closest('.tall')) body.scrollTop = 0; // (held upright it is one long page, read from the top)
  }
  // ---------- in a room ----------
  private again: HTMLElement | null = null; private room: HTMLElement | null = null; private asked = false;
  /** For the host the same floor again, now; for everybody else a hand up for it. */
  private rematch() { const r = this.host.room; if (r.anybody) { if (r.line === 'off') r.play(r.wanted); else { r.ready(true); r.lineup(); } return; } if (r.line === 'off') { this.host.restart(); return; } const me = r.view?.people.find(p => p.id === r.view!.you); if (!me) return; if (r.host) { this.asked = true; r.start(true); } else r.ready(!me.ready); this.news(); }
  /** something changed in the room */
  news() {
    if (this.open && this.again && this.host.room.anybody) { // (called every frame: `clock`)
      const { line, starts } = this.host.room, off = line === 'off', secs = Math.ceil(starts / 1000);
      const put = (e: HTMLElement, t: string) => { if (e.textContent !== t) e.textContent = t; };
      put(this.again.firstElementChild as HTMLElement, off ? 'PLAY AGAIN' : 'NEXT SHOW'); put(this.btns[1].firstElementChild as HTMLElement, off ? 'MAIN MENU' : 'LEAVE');
      put(this.room!, off ? 'The line to the store has gone. The receipt is yours to keep.' : secs ? `A new floor in ${secs}, with whoever is still in the line.` : 'A new floor as soon as this one has been swept.');
      return;
    }
    if (this.open && this.again && this.host.room.line === 'off') { // the room has gone, and the receipt has not
      const [again, line, home] = this.btns; if (!home) return;
      again.classList.remove('is-done'); again.firstElementChild!.textContent = 'NEXT EPISODE'; home.firstElementChild!.textContent = 'MAIN MENU'; line.remove(); this.btns.splice(1, 1); this.room?.remove(); this.setFocus(0);
      return;
    }
    const r = this.host.room, v = r.view, me = v?.people.find(p => p.id === v.you); if (!this.open || !this.again || !this.room || !v || !me) return;
    const others = v.people.filter(p => p.seat >= 0 && p !== me), up = others.filter(p => p.ready).length;
    this.again.firstElementChild!.textContent = r.host ? 'REMATCH' : me.ready ? 'READY FOR A REMATCH' : 'REMATCH'; this.again.classList.toggle('is-done', !r.host && me.ready);
    this.room.textContent = r.host ? (this.asked && v.playing ? 'Same floor again, as soon as this one has been swept.' : !others.length ? 'Same floor again, whenever you like.' : `Same floor again. ${up} of ${others.length} ready.`)
      : me.ready ? 'The host starts it. Same floor, same faces.' : 'Same floor again. The host starts it when you are ready.';
  }
  /** (every frame) */
  clock() { if (this.open && this.again && this.host.room.anybody) this.news(); }
  private setFocus(i: number) { this.focus = i; this.btns.forEach((b, k) => b.classList.toggle('is-focus', k === i)); }
  nav(k: NavKey) {
    if (!this.open) return;
    if (k === 'left' || k === 'up') { this.setFocus(Math.max(0, this.focus - 1)); this.host.sound('hover'); }
    else if (k === 'right' || k === 'down') { this.setFocus(Math.min(this.btns.length - 1, this.focus + 1)); this.host.sound('hover'); }
    else if (k === 'accept') { const b = this.btns[this.focus]; if (b) { this.host.sound('click'); (b as any)._act(); } }
    else if (k === 'back') { this.host.sound('back'); this.setFocus(this.btns.length - 1); }
  }
}

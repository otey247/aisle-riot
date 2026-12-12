// The floor coach: what a new contestant should do next, shown only until they have done it once.
//  · a world marker on the thing to go to (the practice shelf, the brick tub, open floor to build on, the
//    practice shopper, the rocket),
//  · a "how to score" card for the first Toy Runs and a survival card for the first Last Shopper Standing,
//    each lesson cleared by doing it in the mode that teaches it and remembered in the saved profile
//    (profile.seenHints). A card nobody acts on steps away after SHOW_MAX seconds on screen; the next episode
//    shows it once more, and after that it counts as read ('<id>~1' marks the first time it ran out). Three
//    episodes in, a show the profile has plainly played (see reset) has no cards left,
//  · the practice extras: a stamp when a step clears, the receipt the buzzer step promises.
// Read-only over the world; the HUD places the marker (it owns the screen-edge clamping).
import type { World } from '../../sim/world';
import type { SimEvent, Shopper } from '../../sim/state';
import { Loc } from '../../sim/state';
import { T } from '../../sim/defs';
import type { FrameInfo, UiHost } from '../api';
import type { Action } from '../settings';
import { div, span, Txt, Vis, Flag } from './dom';

export interface Goal { x: number; y: number; z: number; label: string; icon: string; }

interface Lesson {
  id: string; // profile.seenHints key once done
  title: string;
  body: string; // [E] style tokens become key glyphs for the device in use
  /** a moment lesson: shown only while this holds (and a few seconds after); the others are shown in order */
  when?: (w: World, me: Shopper) => boolean;
  /** the moment outranks the lessons before it in the list */
  urgent?: boolean;
  /** passed over while this holds: it cannot be done just now */
  not?: (w: World, me: Shopper) => boolean;
}
// Toy Run: the scoring loop the practice aisle does not teach (load, push), then the steal it does.
const TOY: Lesson[] = [
  { id: 'ob-sweep', title: 'Sweep a shelf', body: 'Hold [E] on any shelf: boxes slide into your tote. Every box you hold at the buzzer counts.' },
  { id: 'ob-load', title: 'Fill your cart', body: 'Your tote holds four. Your tagged cart holds sixteen: walk to it and hold [E] at the handle to load.' },
  // (a full cart takes no more boxes, and no cart has no handle: nothing to push)
  { id: 'ob-push', title: 'Push it to the shelves', body: 'Tap [E] to grip the handle and push. Hold [E] at a shelf as you roll up: boxes sweep straight in.', not: (w, me) => !roomInCart(w, me) },
  { id: 'ob-steal', title: 'Take theirs', body: 'Knock a driver off their cart from the side, then hold [E] on the handle. Every box inside becomes yours.', when: (w, me) => rivalCartNear(w, me) },
];
const LSS: Lesson[] = [
  { id: 'ob-last', title: 'Last one standing', body: 'One composure bar, no comebacks. Hold [RMB] to guard, tap [LMB] to hit back, press [T] in a quiet moment to win composure back.' },
  // standing in a department that is about to shut beats the rules card: it is the one that knocks you out
  { id: 'ob-close', title: 'Get out before it shuts', body: 'A closing department drains composure from everyone inside. Follow the floor arrows out before the shutters drop.', when: (w, me) => w.warn[me.dept] > 0, urgent: true },
];
/** seconds a card stays up in one episode when nobody acts on it */
const SHOW_MAX = 45;
// practice steps whose target the marker can point at
const STEP_LABEL = ['GAME CASES', 'BRICK TUB', '', '', '', '', 'THE ROCKET', ''];

function rivalCartNear(w: World, me: Shopper): boolean {
  for (const c of w.carts) {
    if (c.owner < 0 || c.owner === me.id || c.items.length < 4) continue;
    if (Math.hypot(c.x - me.x, c.y - me.y) < 14) return true;
  }
  return false;
}
function roomInCart(w: World, me: Shopper): boolean {
  const c = me.cartId >= 0 ? w.carts[me.cartId] : null;
  return !!c && T.cartCap - w.bulkOf(c.items) >= 1;
}
const hit = (x: number, y: number, r: number, list: { x0: number; y0: number; x1: number; y1: number }[]) => {
  for (const b of list) if (x > b.x0 - r && x < b.x1 + r && y > b.y0 - r && y < b.y1 + r) return true;
  return false;
};

export class Coach {
  /** world target for the HUD's goal marker this frame, or null */
  goal: Goal | null = null;
  /** the HUD's own cart marker should pulse (the lesson is about the cart) */
  cartCue = false;
  private card: HTMLElement; private vis: Vis; private head: Txt; private step: Txt; private title: Txt; private body: HTMLElement;
  private clear: Flag;
  private stamp: HTMLElement; private stampTxt: Txt;
  private rcpt: HTMLElement; private rcptVis: Vis; private rT: Txt; private rC: Txt; private rB: Txt; private rTot: Txt;
  private w: World | null = null; private me = 0;
  /** the mode's whole list, and what is still to learn of it */
  private list: Lesson[] = []; private lessons: Lesson[] = [];
  private cur: Lesson | null = null; private curKey = ''; private curSince = 0; private html = '';
  /** seconds each card has been on screen this episode */
  private shownT = new Map<string, number>();
  /** stood in a department under a closing warning (cleared by stepping out before it shuts) */
  private inWarned = false;
  private clearUntil = -1; private now = 0; private acc = 1;
  /** the card is off screen until then (see hush) */
  private hushUntil = -1;
  private spot: { x: number; y: number } | null = null; private spotAt = -9;
  private lastStep = -1;

  constructor(tl: HTMLElement, private tut: HTMLElement, private host: UiHost) {
    const c = this.card = div('tut coach off', tl); this.vis = new Vis(c);
    this.clear = new Flag(c, 'is-clear');
    const h = div('tut-h', c); this.head = new Txt(span('lab', h)); this.step = new Txt(span('tut-step', h));
    this.title = new Txt(div('tut-t', c)); this.body = div('tut-b', c);
    this.stamp = div('coach-stamp off', tl); this.stampTxt = new Txt(this.stamp);
    // the practice buzzer step reads out the receipt: show one
    const r = this.rcpt = div('coach-rcpt off', tut); this.rcptVis = new Vis(r);
    const row = (l: string) => { const e = div('crc-l', r); span('', e, l); return new Txt(span('crc-v', e)); };
    this.rT = row('TOTE'); this.rC = row('TAGGED CART'); this.rB = row('DISPLAY BIN');
    const tot = div('crc-l crc-tot', r); span('', tot, 'TOTAL'); this.rTot = new Txt(span('crc-v', tot));
  }

  reset(w: World, me: number) {
    this.w = w; this.me = me; this.cur = null; this.curKey = ''; this.html = ''; this.goal = null; this.cartCue = false;
    this.clearUntil = -1; this.hushUntil = -1; this.spot = null; this.spotAt = -9; this.lastStep = -1; this.acc = 1;
    this.shownT.clear(); this.inWarned = false;
    this.vis.set(false); this.rcptVis.set(false); this.stamp.classList.add('off');
    const p = this.host.profile, seen = p.seenHints;
    this.list = w.mode === 'toyrun' ? TOY : w.mode === 'lss' ? LSS : [];
    // Three episodes make a veteran (e.g. a profile saved before these hints existed), but only of the show they
    // were in: three Toy Runs teach nothing about a closing department, nor three Last Shoppers how a cart scores.
    // The profile keeps no count per show, so each show is read off what it leaves behind: a Toy Run total a tote
    // cannot hold, a Last Shopper win. A veteran without that still gets the show's cards, each until it is learned
    // or has run out its time on screen once (not twice, as for a new player).
    const veteran = p.matches >= 3;
    const knows = veteran && (w.mode === 'toyrun' ? p.bestToyRun > T.toteCap : p.stamps.includes('last-standing'));
    this.lessons = knows ? [] : this.list.filter(l => !seen.includes(l.id) && !(veteran && seen.includes(l.id + '~1')));
  }

  /** The card steps aside for `secs`: a centre banner (FINAL MINUTE) has the screen. Its time on screen waits too. */
  hush(secs: number) { this.hushUntil = this.now + secs; }

  private learn(id: string) {
    // a lesson is learned in the mode that teaches it: a Toy Run scrap is not the Last Shopper rules card
    if (!this.list.some(l => l.id === id)) return;
    const p = this.host.profile;
    if (!p.seenHints.includes(id)) { p.seenHints.push(id); this.host.saveProfile(); }
    const i = this.lessons.findIndex(l => l.id === id);
    if (i < 0) return;
    const showing = this.cur && this.cur.id === id;
    this.lessons.splice(i, 1);
    if (showing) this.celebrate(this.lessons.length ? 'NICE!' : 'GOT IT!');
  }
  /** a card nobody acted on steps away for this episode; the second time that happens it counts as read */
  private retire(l: Lesson) {
    const p = this.host.profile, once = l.id + '~1';
    if (!p.seenHints.includes(once)) p.seenHints.push(once);
    else if (!p.seenHints.includes(l.id)) p.seenHints.push(l.id);
    this.host.saveProfile();
    const i = this.lessons.indexOf(l);
    if (i >= 0) this.lessons.splice(i, 1);
    if (this.cur === l) this.cur = null;
  }
  private celebrate(word: string) {
    this.clearUntil = this.now + 1.1;
    this.stampTxt.set(word);
    const s = this.stamp;
    s.classList.remove('off');
    this.host.sound('stamp');
    const rm = this.host.settings.reduceMotion;
    s.getAnimations().forEach(a => a.cancel());
    // the slam is eased on its own keyframes; the hold runs on the clock (an easing on the whole effect squeezes it)
    s.animate(rm
      ? [{ opacity: 1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }]
      : [{ opacity: 0, transform: 'rotate(-7deg) scale(2.2)', easing: 'cubic-bezier(.2,.9,.2,1)' }, { opacity: 1, transform: 'rotate(-7deg) scale(0.94)', offset: 0.14, easing: 'ease-out' }, { opacity: 1, transform: 'rotate(-7deg) scale(1)', offset: 0.22 }, { opacity: 1, transform: 'rotate(-7deg) scale(1)', offset: 0.8, easing: 'ease-in' }, { opacity: 0, transform: 'rotate(-7deg) scale(1.05)' }],
      { duration: 1300, fill: 'forwards' });
  }

  event(ev: SimEvent, f: FrameInfo) {
    const w = f.w, me = f.me;
    if (w !== this.w) return;
    const s = w.shoppers[me];
    // a step the player cleared. Not the one that sounds the buzzer: BUZZER! takes the centre in the same instant
    // and the receipt is its payoff (the buzzer and the closing call then move on by themselves)
    if (ev.type === 'tutorial') { const n = ev.n ?? 0; if (n > 0 && n < 5) this.celebrate('STEP CLEAR'); return; }
    // the practice aisle teaches its own moves: the episode lessons are learned in episodes
    if (w.ms.tut) return;
    switch (ev.type) {
      case 'grab': if (ev.a === me && s && s.state === 'cart') this.learn('ob-push'); break;
      case 'retagDone': { const prev = Number(ev.k); if (ev.a === me && prev >= 0 && prev !== me) this.learn('ob-steal'); break; }
      case 'jabHit': case 'chargeHit': case 'tackleHit': if (ev.a === me) this.learn('ob-last'); break;
      case 'tauntDone': if (ev.a === me) this.learn('ob-last'); break;
    }
  }

  frame(f: FrameInfo, spectating: boolean) {
    const w = f.w;
    if (w !== this.w) return;
    this.now += f.dt;
    const me = w.shoppers[f.me], ms = w.ms;
    const live = ms.phase === 'play' && !spectating && me.state !== 'out';
    if (ms.tut) { this.practice(f, me, live); return; }
    // ---- lessons (10 Hz is plenty) ----
    this.acc += f.dt;
    if (this.acc >= 0.1) {
      const el = Math.min(this.acc, 0.25); this.acc = 0;
      if (me.stat.swept >= 2) this.learn('ob-sweep');
      if (me.sCart > 0) this.learn('ob-load');
      // out of a department under a closing warning and onto open floor before it shut
      if (live && w.mode === 'lss') {
        if (w.warn[me.dept] > 0) this.inWarned = true;
        else if (w.closed[me.dept]) this.inWarned = false;
        else if (this.inWarned) { this.inWarned = false; this.learn('ob-close'); }
      }
      // the card on screen counts its time; one nobody acts on steps away (see retire)
      const cur0 = this.cur;
      if (live && cur0 && this.now >= this.clearUntil && this.now >= this.hushUntil && this.lessons.includes(cur0)) {
        const t = (this.shownT.get(cur0.id) ?? 0) + el;
        this.shownT.set(cur0.id, t);
        if (t >= SHOW_MAX) this.retire(cur0);
      }
      let next: Lesson | null = null;
      if (live) {
        for (const l of this.lessons) if (l.urgent && l.when && l.when(w, me)) { next = l; break; }
        if (!next) for (const l of this.lessons) { if (l.not && l.not(w, me)) continue; if (!l.when || l.when(w, me)) { next = l; break; } }
      }
      // a situational lesson stays up a few seconds once it shows, even if the moment passes
      if (live && !next && this.cur && this.cur.when && this.lessons.includes(this.cur) && this.now - this.curSince < 7) next = this.cur;
      if (next !== this.cur) this.curSince = this.now;
      // a cleared card holds its stamp a moment before the next lesson slides in
      if (this.now < this.clearUntil) next = this.cur;
      this.cur = next;
      // the card's text with the key glyphs of the device in use (any of its keys may be rebound meanwhile)
      this.html = next ? glyphs(next.body, f) : '';
    }
    this.cartCue = !!this.cur && this.cur.id === 'ob-load' && me.state !== 'cart';
    this.goal = null;
    const cur = this.cur;
    this.vis.set(!!cur && this.now >= this.hushUntil);
    this.clear.set(this.now < this.clearUntil);
    if (!cur) return;
    const key = cur.id + this.html + (this.now < this.clearUntil ? 'c' : '');
    if (key !== this.curKey) {
      this.curKey = key;
      const n = this.list.findIndex(l => l.id === cur.id) + 1;
      this.head.set(w.mode === 'toyrun' ? 'FIRST EPISODES · HOW TO SCORE' : 'FIRST EPISODES · HOW TO LAST');
      this.step.set(`${n} / ${this.list.length}`);
      this.title.set(cur.title.toUpperCase());
      this.body.innerHTML = this.html;
    }
  }

  // ---- practice aisle: point at the step's target, stamp each step, read out the receipt ----
  private practice(f: FrameInfo, me: Shopper, live: boolean) {
    const w = f.w, tut = w.ms.tut!;
    this.vis.set(false); this.cartCue = false;
    const step = tut.step;
    if (step !== this.lastStep) { this.lastStep = step; this.spot = null; this.spotAt = -9; }
    this.clear.set(false);
    this.rcptVis.set(step === 5);
    if (step === 5) { this.rT.set(me.sTote); this.rC.set(me.sCart); this.rB.set(me.sBin); this.rTot.set(me.score); }
    this.goal = null;
    if (!live) return;
    if (step === 0 || step === 1) {
      const kind = step === 0 ? 'game' : 'bricks';
      const hasKit = me.tote.some(id => w.items[id].kind === 'bricks' && w.items[id].loc === Loc.Tote);
      if (step === 1 && me.preview) {
        // a red ghost on the main aisle: point at open floor nearby where the wall can stand
        if (!me.preview.ok) {
          if (!this.spot || this.now - this.spotAt > 1.5) { this.spot = this.buildSpot(w, me); this.spotAt = this.now; }
          const sp = this.spot;
          if (sp && Math.hypot(sp.x - me.x, sp.y - me.y) > 1.2) this.goal = { x: sp.x, y: sp.y, z: 0.9, label: 'BUILD HERE', icon: 'wall' };
        }
        return;
      }
      if (step === 1 && hasKit) return; // in the tote: the card says what to press
      let best = -1, bd = 1e9;
      for (const b of w.map.bays) {
        if (b.kind !== kind || !b.items.length) continue;
        const d = Math.hypot(b.x - me.x, b.y - me.y);
        if (d < bd) { bd = d; best = b.id; }
      }
      if (best < 0) return;
      const b = w.map.bays[best];
      // close enough to read the prompt: the marker steps aside
      if (bd < 2.4 && me.focus && me.focus.kind === 'bay' && me.focus.id === best) return;
      this.goal = { x: b.x, y: b.y, z: b.z + 1.1, label: STEP_LABEL[step], icon: kind };
    } else if (step === 2 || step === 3) {
      const r = w.shoppers[1];
      if (!r || r.state === 'ko' || r.state === 'out') return;
      // the practice shopper with your cart, then as the sparring partner
      const theirs = step === 2 && r.cartId >= 0 && w.carts[r.cartId] && me.cartId !== r.cartId;
      if (step === 2 && !theirs) return;
      if (Math.hypot(r.x - me.x, r.y - me.y) < 3) return;
      this.goal = { x: r.x, y: r.y, z: r.z + 2.3, label: step === 2 ? 'YOUR CART' : 'SPARRING PARTNER', icon: step === 2 ? 'cart' : 'hands' };
    } else if (step === 6) {
      this.goal = { x: 42, y: 42, z: 3.2, label: 'THE ROCKET', icon: 'rocket' };
    }
  }

  // open floor near the shopper that is off the main aisles, the doors and every fixture
  private buildSpot(w: World, me: Shopper): { x: number; y: number } | null {
    const m = w.map;
    let best: { x: number; y: number } | null = null, bd = 1e9;
    for (let dx = -10; dx <= 10; dx += 1) for (let dy = -10; dy <= 10; dy += 1) {
      const x = Math.round(me.x) + dx, y = Math.round(me.y) + dy;
      const d = Math.hypot(x - me.x, y - me.y);
      if (d >= bd || x < 3 || y < 3 || x > 81 || y > 81 || Math.hypot(x - 42, y - 42) < 5) continue;
      if (hit(x, y, 2.2, m.lanes) || hit(x, y, 2.0, m.solids) || hit(x, y, 2.0, m.pads) || hit(x, y, 2.0, m.doorZones)) continue;
      bd = d; best = { x, y };
    }
    return best;
  }
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const TOK: Record<string, string> = { E: 'interact', Q: 'gear', LMB: 'attack', R: 'rotate', RMB: 'brace', SHIFT: 'sprint', T: 'taunt', F: 'release' };
function glyphs(body: string, f: FrameInfo): string {
  return esc(body).replace(/\[(E|Q|LMB|R|RMB|SHIFT|T|F)\]/g, (_m, k: string) => `<span class="key sm">${esc(f.glyph(TOK[k] as Action))}</span>`);
}

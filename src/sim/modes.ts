// The two broadcasts, plus the practice aisle.
import { T, TICK, DEPT, ITEMS } from './defs';
import { roomShort } from './floor';
import type { World } from './world';
import { Shopper, Segment, SegKind } from './state';
import { knockout, outsideCarpet } from './shopper';
import { deptAt } from './map';
import { about } from './announce';

const dt = TICK;

export interface ModeState {
  phase: 'intro' | 'countdown' | 'play' | 'ended';
  t: number;
  duration: number;
  restocks: { at: number; warned: boolean; done: boolean }[];
  closures: { at: number; depts: number[]; warned: boolean; done: boolean }[];
  leaderCalled: boolean;
  lastCount: number;
  carpetOn: boolean;
  finalCalled: boolean;
  winners: number[];
  drainTick: number;
  tut: { step: number; t: number; base: number; done: boolean; n: number } | null;
  restockIn: number; // seconds to the next announced restock, or -1
  nextClose: number; // seconds to the next closure, or -1
  // show segments
  seg: Segment | null;
  segAt: number; segN: number; segRoom: number; segLast: SegKind | ''; segFinal: boolean;
  /** how many of the promised segments have been called (rules.ts) */
  segDue: number;
  bag: SegKind[]; tokenId: number;
  /** the longest jump of the show so far, metres, and whose it is */
  airBest: number; airBy: number;
  dumps: { t: number; v: number; by: number; x: number; y: number }[]; // gunk on its way down: on shopper v, or on a spot when v is -1
}

export const INTRO_TIME = 7.5;
export const CLOSE_TIMES = [180, 270, 360, 450];
export const CLOSE_PAIRS = [[DEPT.games, DEPT.plush], [DEPT.wheels, DEPT.sports], [DEPT.party, DEPT.checkouts], [DEPT.dolls, DEPT.building]];
export const CARPET_AT = 540, CARPET_R = 10, CARPET_SHRINK = 60;

export function initMode(w: World) {
  const dur = w.mode === 'toyrun' ? w.opts.duration : 600;
  w.ms = {
    phase: w.opts.skipIntro ? 'countdown' : 'intro', t: 0, duration: dur,
    restocks: w.mode === 'toyrun' ? (w.rules.restocks ?? [0.4, 0.7]).map(at => ({ at: dur * at, warned: false, done: false })) : [],
    closures: w.mode === 'lss' ? CLOSE_TIMES.map((at, i) => ({ at, depts: CLOSE_PAIRS[i], warned: false, done: false })) : [],
    leaderCalled: false, lastCount: 99, carpetOn: false, finalCalled: false, winners: [], drainTick: 0,
    tut: w.mode === 'practice' ? { step: 0, t: 0, base: 0, done: false, n: 0 } : null,
    restockIn: -1, nextClose: -1,
    seg: null, segAt: w.mode === 'lss' ? T.segFirstLss : T.segFirst, segN: 0, segRoom: -1, segLast: '', segFinal: false, segDue: 0, bag: [], tokenId: 0, dumps: [], airBest: 0, airBy: -1,
  };
}

function restock(w: World) {
  // a restock cart tips twelve small sealed boxes onto the Demo Court feature display
  const bays = w.map.bays.filter(b => b.feature && ITEMS[b.kind].bulk === 1);
  let placed = 0, guard = 0;
  while (placed < 12 && guard++ < 200) {
    const b = bays[(placed + guard) % bays.length];
    if (b.items.length >= b.cap) continue;
    const it = w.spawnItemInBay(b.kind, b.id);
    it.moved = w.time; it.fx = 42 + w.rng.range(-1, 1); it.fy = 42 + w.rng.range(-1, 1); it.fz = 7;
    placed++;
  }
  w.emit('restock', { n: placed });
  w.pa('Restock is down! Twelve fresh boxes on the Demo Court feature display. Form an orderly riot.');
}

/** Who the match counts: whoever leaves a Toy Run was never in it, but with one life each they have a place like the rest. */
export const counted = (w: World): Shopper[] => w.shoppers.filter(s => w.mode === 'lss' || !s.gone);

/** Toy Run, best first. */
export function standings(w: World): Shopper[] {
  return counted(w).sort((a, b) => b.score - a.score || a.id - b.id);
}

function endMatch(w: World) {
  const ms = w.ms;
  if (ms.phase === 'ended') return;
  ms.phase = 'ended'; ms.t = 0;
  if (w.mode === 'toyrun' || w.mode === 'practice') {
    // the server freezes the last completed ownership state; unfinished grabs, builds and retags have no effect
    for (const s of w.shoppers) s.act = null;
    w.snapshotScores();
    const sorted = standings(w);
    let place = 0, prev = -1;
    sorted.forEach((s, i) => { if (s.score !== prev) { place = i + 1; prev = s.score; } s.place = place; });
    ms.winners = sorted.filter(s => s.place === 1).map(s => s.id); // highest tied totals share first place
    w.emit('buzzer');
  }
  w.emit('end');
  if (w.mode === 'practice') return;
  const won = ms.winners.map(i => w.shoppers[i]);
  if (!won.length) return; // (everybody walked out: there is nobody to call, and nobody to hear it)
  w.pa(about(won, to => {
    const names = won.map(s => (s === to ? 'You' : s.name)).join(' and '), one = won.length === 1;
    return w.mode === 'toyrun'
      ? one ? `That is the buzzer! ${names} ${to ? 'take' : 'takes'} the Toy Run with ${won[0].score} boxes.` : `That is the buzzer! ${names} share first place with ${won[0].score}. Split the prize nicely.`
      : one ? `${names} ${to ? 'are' : 'is'} the last shopper standing! Somebody get that kid a towel.` : `${names} go down together and share the win. The lawyers will sort it out.`;
  }));
}

export function stepModePre(w: World) {
  const ms = w.ms;
  if (ms.phase === 'intro') {
    ms.t += dt;
    if (ms.t >= INTRO_TIME) { ms.phase = 'countdown'; ms.t = 0; w.emit('phase', { k: 'countdown' }); }
    return;
  }
  if (ms.phase === 'countdown') {
    const before = Math.ceil(3 - ms.t);
    ms.t += dt;
    const after = Math.ceil(3 - ms.t);
    if (ms.t <= dt * 1.5) w.emit('count', { n: 3, k: 'start' });
    else if (after !== before && after > 0) w.emit('count', { n: after, k: 'start' });
    if (ms.t >= 3) {
      ms.phase = 'play'; ms.t = 0;
      w.emit('horn');
      w.pa(w.mode === 'lss' ? 'Carts are unlocked. One life each, no returns. Last shopper standing wins!' : w.mode === 'practice' ? 'Welcome to the practice aisle. Nobody is watching. Mostly.' : 'There goes the horn! Carts are unlocked. Shop like nobody is paying!');
    }
    return;
  }
  if (ms.phase === 'ended') { ms.t += dt; return; }

  const time = w.time;
  if (w.mode === 'toyrun') {
    ms.restockIn = -1;
    for (const r of ms.restocks) {
      // a sign and chime announce each drop 15 seconds in advance
      if (!r.warned && time >= r.at - 15) { r.warned = true; w.emit('restockWarn'); w.pa('Restock in fifteen seconds, Demo Court feature display. Elbows are discouraged. Not banned.'); }
      if (r.warned && !r.done) ms.restockIn = Math.max(0, r.at - time);
      if (!r.done && time >= r.at) { r.done = true; restock(w); }
    }
    const left = ms.duration - time;
    if (!ms.leaderCalled && left <= 60) {
      ms.leaderCalled = true;
      const top = standings(w);
      const lead = top.filter(s => s.score === top[0].score);
      if (top.length) {
        w.emit('leader', { a: top[0].id, n: top[0].score });
        w.pa(lead.length > 1 ? `One minute left! ${lead.length} shoppers tied on ${top[0].score}. Somebody be selfish.` : about([top[0]], to => `One minute left! ${to ? 'You lead' : `${top[0].name} leads`} with ${top[0].score}. Everyone else knows where that cart is.`));
      }
    }
    const sec = Math.ceil(left);
    if (sec <= 10 && sec !== ms.lastCount && sec > 0) { ms.lastCount = sec; w.emit('count', { n: sec, k: 'end' }); }
    // only ticks strictly before the buzzer admit actions
    if (left <= 0) endMatch(w);
  } else if (w.mode === 'lss') {
    if (time >= T.warmUp && time - dt < T.warmUp) {
      // the warm-up costs nobody the show: everybody starts the real thing with their breath back
      for (const s of w.shoppers) if (s.state !== 'out') s.comp = Math.max(s.comp, T.regenCap);
      w.emit('warmUpOver');
    }
    ms.nextClose = -1;
    for (let d = 0; d < 9; d++) w.warn[d] = -1;
    for (const c of ms.closures) {
      if (c.done) continue;
      if (ms.nextClose < 0) ms.nextClose = Math.max(0, c.at - time);
      if (!c.warned && time >= c.at - 30) {
        c.warned = true;
        w.emit('closeWarn', { a: c.depts[0], b: c.depts[1] });
        w.pa(`${roomShort(w.map.plan, c.depts[0])} and ${roomShort(w.map.plan, c.depts[1])} close in thirty seconds. Follow the arrows. Walk, do not... no, run.`, 'closure');
      }
      if (c.warned) for (const d of c.depts) w.warn[d] = Math.max(0, c.at - time);
      if (time >= c.at) {
        c.done = true;
        for (const d of c.depts) { w.closed[d] = true; w.warn[d] = -1; }
        // closing a department removes pieces inside it after its evacuation warning
        for (const p of w.pieces) if (p.alive && c.depts.includes(p.dept)) w.removePiece(p, 'closed');
        w.emit('close', { a: c.depts[0], b: c.depts[1] });
        w.pa(`${roomShort(w.map.plan, c.depts[0])} and ${roomShort(w.map.plan, c.depts[1])} are closed. Anyone still inside, that feeling is your composure leaving.`, 'closure');
      }
    }
    if (!ms.finalCalled && time >= 450.5) { ms.finalCalled = true; w.pa('The Demo Court is the final open room. Everyone under the rocket.', 'closure'); }
    if (time >= CARPET_AT) {
      if (!ms.carpetOn) { ms.carpetOn = true; w.emit('carpet'); w.pa('Red carpet only! The safe area is shrinking. Get cosy.', 'closure'); }
      w.carpetR = Math.max(0, CARPET_R * (1 - (time - CARPET_AT) / CARPET_SHRINK));
      if (w.carpetR <= 0) w.carpetR = -1; // once it vanishes, every survivor loses Composure
    }
    // closed floor and floor outside the final carpet drain 10 Composure each second and suppress recovery
    ms.drainTick++;
    for (const s of w.shoppers) {
      if (s.state === 'out' || s.state === 'ko') continue;
      if (w.closed[deptAt(s.x, s.y)] || outsideCarpet(w, s)) {
        s.comp -= T.closedDrain * dt;
        s.lastHurt = w.time;
        if (ms.drainTick % 30 === 0) w.emit('drain', { b: s.id });
        if (s.comp <= 0) knockout(w, s, -1, 'closing time');
      }
    }
  } else if (w.mode === 'practice') stepPractice(w);
}

export function stepModePost(w: World) {
  const ms = w.ms;
  if (ms.phase !== 'play' || w.mode !== 'lss') return;
  // finishing order: everyone who went out on this tick shares a place
  let alive = 0, fell = 0;
  for (const s of w.shoppers) { if (s.state !== 'out') alive++; else if (s.outAt === w.tick) fell++; }
  if (!fell) return;
  for (const s of w.shoppers) if (s.state === 'out' && s.outAt === w.tick) {
    s.place = alive + 1;
    w.emit('eliminated', { b: s.id, n: s.place, k: s.cause, a: s.lastAttacker });
  }
  if (alive === 1) {
    const win = w.shoppers.find(s => s.state !== 'out')!;
    win.place = 1; ms.winners = [win.id];
    endMatch(w);
  } else if (alive === 0) {
    // if all remaining shoppers go out on the same tick, they share first
    ms.winners = w.shoppers.filter(s => s.outAt === w.tick).map(s => s.id);
    for (const i of ms.winners) w.shoppers[i].place = 1;
    endMatch(w);
  } else if (alive <= 5 || alive % 4 === 0) w.pa(`${alive} shoppers remain. The gunk tank is filling up.`);
}

// ---------- practice aisle ----------
export const PRACTICE_STEPS = [
  { title: 'Sweep the shelf', body: 'Walk to the shelf beside your door. Aim at the Game Cases and hold [E] to sweep two into your tote.' },
  { title: 'Unfold a wall', body: 'Grab the Brick Tub, hold [Q] to open your tote, pick it, then hold [E] to build a half wall. [R] rotates.' },
  { title: 'Take your cart back', body: 'The practice shopper is wheeling your cart away. Catch up and jab them from the side with [LMB] (tap it: three in a row ends in a haymaker), then hold [E] on the handle to retag.' },
  { title: 'Put them on the floor', body: 'Three taps of [LMB] end in a haymaker. Hold [LMB] to charge through a guard. Sprint with [SHIFT] and hit [LMB] for a flying tackle. Knock the practice shopper down.' },
  { title: 'Work the crowd', body: 'Hold [RMB] to guard. Now press [T] to taunt: finish it without getting hit and the audience hands you composure back.' },
  { title: 'Buzzer', body: 'Totes, tagged carts and bins all count. Here is your receipt.' },
  { title: 'Closing time', body: 'That two-note chime means this department is closing. Follow the floor arrows to the rocket.' },
  { title: 'Practice complete', body: 'You are ready for the floor.' },
];

function stepPractice(w: World) {
  const tut = w.ms.tut!;
  const me = w.shoppers[0];
  tut.t += dt;
  const next = () => { tut.step++; tut.t = 0; w.emit('tutorial', { n: tut.step }); };
  switch (tut.step) {
    case 0: if (me.stat.swept >= 2) next(); break;
    case 1: if (me.stat.built >= 1) next(); break;
    case 2: {
      // complete once the player holds a tagged cart again after the theft
      const thief = w.shoppers[1];
      if (tut.t > 1 && me.cartId >= 0 && thief && thief.cartId !== me.cartId && thief.brain && thief.brain.stole) { next(); tut.n = me.stat.downs; }
      break;
    }
    // brawling: a knockdown, then a taunt (both move on by themselves if the rival stays out of reach)
    case 3: if (me.stat.downs > tut.n || tut.t > 40) { next(); tut.n = 0; } break;
    case 4: if (me.tauntT > 0) tut.n = 1; if ((tut.n === 1 && me.tauntT <= 0 && tut.t > 1) || tut.t > 25) next(); break;
    case 5: if (tut.t < dt * 1.5) w.emit('buzzer'); if (tut.t > 6) { next(); const d = deptAt(me.x, me.y); if (d !== DEPT.court) { w.warn[d] = 30; tut.base = d; w.emit('closeWarn', { a: d, b: d }); w.pa(`${roomShort(w.map.plan, d)} is closing. Follow the arrows to the rocket.`, 'closure'); } } break;
    case 6:
      if (w.warn[tut.base] > 0) w.warn[tut.base] = Math.max(0, 30 - tut.t);
      if (Math.hypot(me.x - 42, me.y - 42) < 9) { w.warn[tut.base] = -1; next(); }
      break;
    case 7: if (tut.t > 3 && !tut.done) { tut.done = true; w.ms.winners = [0]; me.place = 1; endMatch(w); } break;
  }
}

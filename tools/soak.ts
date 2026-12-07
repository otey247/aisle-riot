// Headless soak harness: runs whole matches with invariant checks and reports pacing metrics.
//   node out/soak.cjs <toyrun|lss> <seed> <duration> [dbg]          one verbose match
//   node out/soak.cjs batch <toyrun|lss> <seed0> <n> [skill] [dur]  table over n seeds
//   node out/soak.cjs ref <toyrun|lss> <seed0> <n>                  shopper 0 as a fixed mid-skill reference vs three tiers
//   node out/soak.cjs practice [seed]                               scripted player through the practice aisle
import { World } from '../src/sim/world';
import { Loc, Focus } from '../src/sim/state';
import { ITEMS, T } from '../src/sim/defs';
import { deptAt } from '../src/sim/map';
import { handlePos, inReach } from '../src/sim/interact';

function check(w: World) {
  // each sealed package occupies exactly one location
  const seen = new Uint8Array(w.items.length);
  const mark = (ids: number[], loc: Loc, ref: number, what: string) => { for (const id of ids) { if (seen[id]) throw new Error('dup item ' + id + ' in ' + what); seen[id] = 1; const it = w.items[id]; if (it.loc !== loc || it.ref !== ref) throw new Error(`loc mismatch item ${id} ${what}: ${it.loc}/${it.ref}`); } };
  w.map.bays.forEach(b => mark(b.items, Loc.Bay, b.id, 'bay'));
  w.shoppers.forEach(s => { mark(s.tote, Loc.Tote, s.id, 'tote'); if (w.bulkOf(s.tote) > 4) throw new Error('tote over'); });
  w.carts.forEach(c => { mark(c.items, Loc.Cart, c.id, 'cart'); if (w.bulkOf(c.items) > 16) throw new Error('cart over'); });
  w.pieces.forEach(p => { mark(p.items, Loc.Bin, p.id, 'bin'); if (w.bulkOf(p.items) > 8) throw new Error('bin over'); });
  for (const it of w.items) { if (!seen[it.id] && it.loc !== Loc.Ground && it.loc !== Loc.Gone) throw new Error('orphan ' + it.id + ' loc ' + it.loc); if (Number.isNaN(it.x + it.y + it.z)) throw new Error('NaN item'); }
  const owners = new Map<number, number>();
  for (const c of w.carts) { if (Number.isNaN(c.x + c.y + c.z + c.yaw)) throw new Error('NaN cart'); if (c.owner >= 0) { if (owners.has(c.owner)) throw new Error('two carts for ' + c.owner); owners.set(c.owner, c.id); if (w.shoppers[c.owner].cartId !== c.id) throw new Error('cartId mismatch'); } if (c.driver >= 0 && (w.shoppers[c.driver].state !== 'cart' || w.shoppers[c.driver].cartId !== c.id)) throw new Error('driver mismatch'); }
  for (const s of w.shoppers) { if (Number.isNaN(s.x + s.y + s.z + s.comp)) throw new Error('NaN shopper ' + s.id); if (s.cartId >= 0 && w.carts[s.cartId].owner !== s.id) throw new Error('owner mismatch ' + s.id); if (s.state === 'cart' && w.carts[s.cartId].driver !== s.id) throw new Error('state cart no driver'); }
}

interface Run {
  w: World; ev: Record<string, number>; ms: number; ticks: number; time: number;
  pas: string[]; snaps: string[]; goalT: Record<string, number>; idle: number[];
  maxStuck: number; stuckWho: string; leadChanges: number; winner: number; aliveAt: number[]; outTimes: number[];
  doorPark: number; crowd: number; hitsOn0: number; hitsAvg: number; pieces: Record<string, number>;
  koCause: Record<string, number>; kdCause: Record<string, number>; finishers: number; maxDown: number; thefts: number; neutralTags: number; drivenBumps: number; doorWho: string;
}

function run(mode: any, seed: number, dur: number, skill: number, o: { dbg?: boolean; refSkill?: number; shoppers?: number } = {}): Run {
  const w = new World({ mode, seed, duration: dur, shoppers: o.shoppers ?? 16, humans: [], skill, skipIntro: true });
  if (o.refSkill !== undefined) { const b = w.shoppers[0].brain; b.skill = o.refSkill; b.persona = mode === 'lss' ? 'brawler' : 'raider'; b.aggr = 0.6; b.greed = 0.7; b.wantGear = true; b.ref = true; }
  const n = w.shoppers.length;
  const ev: Record<string, number> = {};
  const goalT: Record<string, number> = {};
  const idle = new Array(n).fill(0);
  const anchor = w.shoppers.map(s => ({ x: s.x, y: s.y, t: 0 }));
  const cartDoor = w.carts.map(() => 0);
  const hits = new Array(n).fill(0);
  const pieces: Record<string, number> = {};
  const koCause: Record<string, number> = {};
  const kdCause: Record<string, number> = {};
  let finishers = 0, maxDown = 0;
  const floored = new Array(n).fill(0); // longest unbroken spell of being unable to act
  let thefts = 0, neutralTags = 0, drivenBumps = 0, doorWho = '';
  const t0 = Date.now();
  let ticks = 0, maxStuck = 0, stuckWho = '', leader = -1, leadChanges = 0, doorPark = 0, crowd = 0, crowdN = 0;
  const pas: string[] = [], snaps: string[] = [];
  const marks = [180, 270, 360, 450, 540], aliveAt: number[] = [];
  const outTimes: number[] = [];
  while (w.ms.phase !== 'ended' && ticks < 60 * 720) {
    w.step(); ticks++;
    for (const e of w.events) {
      ev[e.type] = (ev[e.type] || 0) + 1;
      if (e.type === 'pa') pas.push(w.time.toFixed(0) + 's ' + e.s);
      if (e.type === 'hurt' && e.b !== undefined && (e.a ?? -1) >= 0) hits[e.b]++;
      if (e.type === 'eliminated') outTimes.push(Math.round(w.time));
      if (e.type === 'buildDone' && e.k) pieces[e.k] = (pieces[e.k] || 0) + 1;
      if (e.type === 'ko' && e.k) koCause[e.k] = (koCause[e.k] || 0) + 1;
      if (e.type === 'knockdown' && e.k) kdCause[e.k] = (kdCause[e.k] || 0) + 1;
      if (e.type === 'jabHit' && e.n === 3) finishers++;
      if (e.type === 'retagDone') { if (e.k === '-1') neutralTags++; else thefts++; }
      if (e.type === 'cartCrash' && (e.a ?? -1) >= 0 && w.carts[e.a!] && w.carts[e.a!].driver >= 0 && e.n !== 3) drivenBumps++;
    }
    if (ticks % 30 === 0) check(w);
    if (w.ms.phase !== 'play') continue;
    if (mode === 'lss' && aliveAt.length < marks.length && w.time >= marks[aliveAt.length]) aliveAt.push(w.aliveCount());
    for (const s of w.shoppers) {
      // stunlock watch: time spent floored or reeling without a break
      if ((s.downT > 0 || s.stun > 0.05) && s.state !== 'ko' && s.state !== 'out') { floored[s.id] += 1 / 60; if (floored[s.id] > maxDown) maxDown = floored[s.id]; } else floored[s.id] = 0;
      const g = s.brain.goal.k; goalT[g] = (goalT[g] || 0) + 1 / 60;
      const live = s.state !== 'ko' && s.state !== 'out';
      if (s.speed < 0.2 && !s.act && live) idle[s.id] += 1 / 60;
      // stuck = alive, not working a hold, not fighting, and not displaced 0.7 m from where the stretch began
      const a = anchor[s.id];
      const busy = !live || !!s.act || s.atkT > 0 || s.fireCd > 0 || s.brain.persona === 'dummy' || s.cmd.interact || (g === 'guard' && mode === 'toyrun' && w.ms.duration - w.time < 40); // holding the handle for the buzzer is deliberate
      if (busy || Math.hypot(s.x - a.x, s.y - a.y) > 0.7) { a.x = s.x; a.y = s.y; a.t = 0; }
      else { a.t += 1 / 60; if (a.t > maxStuck) { maxStuck = a.t; stuckWho = `${s.id}[${s.brain.persona[0]}] ${g}#${s.brain.goal.id} @${w.time.toFixed(0)}s (${s.x.toFixed(1)},${s.y.toFixed(1)}) ${s.state}`; } }
    }
    if (ticks % 60 === 0) {
      // lead changes, door parking, crowding
      let top = -1, ts = -1, tie = false;
      for (const s of w.shoppers) { if (s.score > ts) { ts = s.score; top = s.id; tie = false; } else if (s.score === ts) tie = true; }
      if (!tie && ts > 0 && top !== leader) { if (leader >= 0) leadChanges++; leader = top; }
      for (const c of w.carts) {
        let inDoor = false;
        if (c.driver < 0) for (const z of w.map.doors) if (c.x > z.x0 - 0.6 && c.x < z.x1 + 0.6 && c.y > z.y0 - 0.6 && c.y < z.y1 + 0.6) inDoor = true;
        cartDoor[c.id] = inDoor ? cartDoor[c.id] + 1 : 0;
        if (cartDoor[c.id] > doorPark) { doorPark = cartDoor[c.id]; doorWho = `cart ${c.id} owner ${c.owner} (${c.x.toFixed(1)},${c.y.toFixed(1)}) ${c.owner >= 0 ? w.shoppers[c.owner].state + ' ' + w.shoppers[c.owner].brain.goal.k : ''} @${w.time.toFixed(0)}`; }
      }
      const per = new Array(9).fill(0);
      for (const s of w.shoppers) if (s.state !== 'out') per[deptAt(s.x, s.y)]++;
      crowd += Math.max(...per); crowdN++;
    }
    if (o.dbg && ticks % (60 * 45) === 0) console.log(`--- ${w.time.toFixed(0)}s\n` + w.shoppers.map(s => { const g = s.brain.goal; const b = g.k === 'shop' || g.k === 'gear' ? w.map.bays[g.id] : null; return `${s.id} ${s.state} (${s.x.toFixed(1)},${s.y.toFixed(1)}) ${g.k}#${g.id} t${g.t.toFixed(0)} sc${s.score} c${s.comp.toFixed(0)} ${s.gadget ? s.gadget.kind : '-'} ${b ? `bay(${b.x.toFixed(1)},${b.y.toFixed(1)}) ${b.kind}` : ''} pathOk=${s.brain.pathOk} v=${s.speed.toFixed(1)} tote${s.tote.length} act=${s.act?.kind}`; }).join('\n'));
    if (ticks % (60 * 60) === 0) snaps.push(`${(w.time / 60).toFixed(0)}m: ` + w.shoppers.map(s => s.score).join(' ') + (mode === 'lss' ? ' alive ' + w.aliveCount() : ''));
  }
  check(w);
  const winner = Math.max(...w.shoppers.map(s => s.score));
  const others = hits.slice(1).reduce((a, b) => a + b, 0) / Math.max(1, n - 1);
  return { w, ev, ms: Date.now() - t0, ticks, time: w.time, pas, snaps, goalT, idle, maxStuck, stuckWho, leadChanges, winner, aliveAt, outTimes, doorPark, crowd: crowd / Math.max(1, crowdN), hitsOn0: hits[0], hitsAvg: others, pieces, koCause, kdCause, finishers, maxDown, thefts, neutralTags, drivenBumps, doorWho };
}

const pad = (v: any, n: number) => String(v).padStart(n);
// brawling columns: knockdowns, finishers (haymakers landed), charges landed/guard breaks, tackles hit/missed, rams, slips, taunts, boosts
const BRAWL_HEAD = ' kd fin chg/gb tkl h/m ram slip tnt bst';
const brawl = (r: Run) => { const e = r.ev; return ` ${pad(e.knockdown || 0, 3)} ${pad(r.finishers, 3)} ${pad(e.chargeHit || 0, 3)}/${pad(e.guardBreak || 0, 2)} ${pad(e.tackleHit || 0, 4)}/${pad(e.tackleMiss || 0, 2)} ${pad(e.ram || 0, 3)} ${pad(e.slip || 0, 4)} ${pad(e.taunt || 0, 3)} ${pad(e.boost || 0, 3)}`; };
const brawlAvg = (rows: Run[]) => { const a = (f: (r: Run) => number) => avg(rows.map(f)).toFixed(1); return `kd ${a(r => r.ev.knockdown || 0)} fin ${a(r => r.finishers)} charge ${a(r => r.ev.chargeHit || 0)} gb ${a(r => r.ev.guardBreak || 0)} tackle ${a(r => r.ev.tackleHit || 0)}/${a(r => r.ev.tackleMiss || 0)} ram ${a(r => r.ev.ram || 0)} slip ${a(r => r.ev.slip || 0)} taunt ${a(r => r.ev.taunt || 0)} boost ${a(r => r.ev.boost || 0)} gunk ${a(r => r.ev.gunkSplat || 0)} marbles ${a(r => r.ev.marbles || 0)} kdBy ${JSON.stringify(rows.reduce((m: any, r) => { for (const k in r.kdCause) m[k] = (m[k] || 0) + r.kdCause[k]; return m; }, {}))}`; };
const med = (a: number[]) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[(s.length - 1) >> 1] : 0; };
const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);

function batch(mode: string, seed0: number, n: number, skill: number, dur: number) {
  console.log(`batch ${mode} seeds ${seed0}..${seed0 + n - 1} skill ${skill}`);
  console.log(mode === 'lss'
    ? 'seed  time  KO  alive@180/270/360/450/540   outs(first..last)  bumps stuck hit0/avg  ms  place0' + BRAWL_HEAD + ' maxFloored'
    : 'seed  win  lead  KO theft ntag snatch raid  bins walls ramps scr rides bumps/drv crowd stuck door  ms  place0' + BRAWL_HEAD + ' maxFloored');
  const rows: Run[] = [];
  for (let i = 0; i < n; i++) {
    const r = run(mode, seed0 + i, dur, skill);
    rows.push(r);
    const e = r.ev;
    if (mode === 'lss') console.log(`${pad(seed0 + i, 4)} ${pad(r.time.toFixed(0), 5)} ${pad(e.eliminated || 0, 3)}  ${pad(r.aliveAt.join('/'), 18)}        ${pad(r.outTimes[0] ?? '-', 4)}..${pad(r.outTimes[r.outTimes.length - 1] ?? '-', 4)}   ${pad(e.cartCrash || 0, 5)} ${pad(r.maxStuck.toFixed(0), 5)} ${pad(r.hitsOn0, 4)}/${r.hitsAvg.toFixed(0)} ${pad(r.ms, 5)} ${pad(r.w.shoppers[0].place, 3)} ${brawl(r)} ${pad(r.maxDown.toFixed(1), 5)}  ${r.w.shoppers.filter(s => s.cause).map(s => s.cause).reduce((m: any, c) => (m[c] = (m[c] || 0) + 1, m), {} as any) && JSON.stringify(r.w.shoppers.filter(s => s.cause).map(s => s.cause).reduce((m: any, c) => (m[c] = (m[c] || 0) + 1, m), {} as any))}`);
    else console.log(`${pad(seed0 + i, 4)} ${pad(r.winner, 4)} ${pad(r.leadChanges, 5)} ${pad(e.ko || 0, 3)} ${pad(r.thefts, 5)} ${pad(r.neutralTags, 4)} ${pad(e.snatch || 0, 6)} ${pad(e.binTake || 0, 4)} ${pad(r.pieces.bin || 0, 5)} ${pad(r.pieces.wall || 0, 5)} ${pad(r.pieces.ramp || 0, 5)} ${pad(r.pieces.screen || 0, 3)} ${pad(e.rideEnter || 0, 5)} ${pad(e.cartCrash || 0, 5)}/${pad(r.drivenBumps, 3)} ${pad(r.crowd.toFixed(1), 5)} ${pad(r.maxStuck.toFixed(0), 5)} ${pad(r.doorPark, 4)} ${pad(r.ms, 5)} ${pad(r.w.shoppers[0].place, 3)} ${brawl(r)} ${pad(r.maxDown.toFixed(1), 5)}   ${JSON.stringify(r.koCause)} ${r.maxStuck > 8 ? r.stuckWho : ''} ${r.doorPark > 30 ? '| door: ' + r.doorWho : ''}`);
  }
  const col = (f: (r: Run) => number) => rows.map(f);
  console.log('BRAWL ' + brawlAvg(rows) + `  maxFloored ${Math.max(...col(r => r.maxDown)).toFixed(1)}  sweeps ${avg(col(r => r.ev.grab || 0)).toFixed(0)}`);
  if (mode === 'lss') console.log(`MEDIAN time ${med(col(r => r.time)).toFixed(0)}  min ${Math.min(...col(r => r.time)).toFixed(0)} max ${Math.max(...col(r => r.time)).toFixed(0)}  alive@360 med ${med(col(r => r.aliveAt[2] ?? 1))} @450 ${med(col(r => r.aliveAt[3] ?? 1))} @540 ${med(col(r => r.aliveAt[4] ?? 1))}  bumps ${avg(col(r => r.ev.cartCrash || 0)).toFixed(0)}  maxStuck ${Math.max(...col(r => r.maxStuck)).toFixed(0)}  hit0 ${avg(col(r => r.hitsOn0)).toFixed(1)} vs avg ${avg(col(r => r.hitsAvg)).toFixed(1)}  ms ${avg(col(r => r.ms)).toFixed(0)}`);
  else console.log(`AVG win ${avg(col(r => r.winner)).toFixed(1)} (${Math.min(...col(r => r.winner))}-${Math.max(...col(r => r.winner))})  lead ${avg(col(r => r.leadChanges)).toFixed(1)}  KO ${avg(col(r => r.ev.ko || 0)).toFixed(1)}  theft ${avg(col(r => r.thefts)).toFixed(1)} ntag ${avg(col(r => r.neutralTags)).toFixed(1)}  snatch ${avg(col(r => r.ev.snatch || 0)).toFixed(1)}  raid ${avg(col(r => r.ev.binTake || 0)).toFixed(1)}  bins ${avg(col(r => r.pieces.bin || 0)).toFixed(1)} walls ${avg(col(r => r.pieces.wall || 0)).toFixed(1)} rides ${avg(col(r => r.ev.rideEnter || 0)).toFixed(1)}  bumps ${avg(col(r => r.ev.cartCrash || 0)).toFixed(0)}/${avg(col(r => r.drivenBumps)).toFixed(0)}  crowd ${avg(col(r => r.crowd)).toFixed(1)}  maxStuck ${Math.max(...col(r => r.maxStuck)).toFixed(0)}  door ${Math.max(...col(r => r.doorPark))}  ms ${avg(col(r => r.ms)).toFixed(0)}`);
}

function ref(mode: string, seed0: number, n: number) {
  console.log(`reference bot (shopper 0, skill 0.6) vs field — ${mode}, ${n} seeds`);
  for (const skill of [0.25, 0.6, 1.0]) {
    const places: number[] = [], scores: number[] = [], top: number[] = [], kos: number[] = [], thefts: number[] = [];
    for (let i = 0; i < n; i++) {
      const r = run(mode, seed0 + i, 600, skill, { refSkill: 0.6 });
      places.push(r.w.shoppers[0].place); scores.push(r.w.shoppers[0].score); top.push(r.winner);
      kos.push(mode === 'lss' ? (r.ev.eliminated || 0) : (r.ev.ko || 0)); thefts.push((r.ev.retagDone || 0) + (r.ev.snatch || 0));
    }
    console.log(`field skill ${skill.toFixed(2)}: ref place avg ${avg(places).toFixed(1)} med ${med(places)} top4 ${places.filter(p => p <= 4).length}/${n} bottom-half ${places.filter(p => p > 8).length}/${n} [${places.join(',')}]  ref score ${avg(scores).toFixed(1)}  winner ${avg(top).toFixed(1)}  KOs ${avg(kos).toFixed(1)}  thefts ${avg(thefts).toFixed(1)}`);
  }
}

// ---------- practice: a scripted stand-in for the player ----------
function practice(seed: number) {
  const w = new World({ mode: 'practice', seed, duration: 600, shoppers: 2, humans: [0], skill: 0.6, skipIntro: true });
  const me = w.shoppers[0];
  const cmd = me.cmd;
  const path: number[] = [];
  let pi = 0, pathT = 0, dest = { x: 0, y: 0 };
  const stepT: number[] = [];
  let lastStep = -1, ticks = 0, sub = 0, subT = 0;
  const hpnt = { x: 0, y: 0 };
  const go = (x: number, y: number, r: number, sprint = true): boolean => {
    const d = Math.hypot(x - me.x, y - me.y);
    if (d <= r) return true;
    pathT -= 1 / 60;
    if (pathT <= 0 || Math.hypot(dest.x - x, dest.y - y) > 0.8) { w.nav.findPath(me.x, me.y, x, y, false, w.closed, path); pi = 0; pathT = 0.5; dest = { x, y }; }
    while (pi < path.length - 2 && Math.hypot(path[pi] - me.x, path[pi + 1] - me.y) < 0.5) pi += 2;
    const tx = path.length ? path[pi] : x, ty = path.length ? path[pi + 1] : y;
    const m = Math.hypot(tx - me.x, ty - me.y) || 1;
    cmd.mx = (tx - me.x) / m; cmd.my = (ty - me.y) / m; cmd.sprint = sprint; cmd.aimYaw = Math.atan2(cmd.my, cmd.mx);
    return false;
  };
  const aimAt = (x: number, y: number) => { cmd.aimYaw = Math.atan2(y - me.y, x - me.x); cmd.aimX = x; cmd.aimY = y; };
  const log: string[] = [];
  while (w.ms.phase !== 'ended' && ticks < 60 * 240) {
    cmd.mx = cmd.my = 0; cmd.sprint = cmd.interact = cmd.attack = cmd.brace = cmd.dodge = cmd.release = cmd.taunt = false; cmd.target = null;
    const tut = w.ms.tut!;
    if (w.ms.phase === 'play') {
      if (tut.step !== lastStep) { lastStep = tut.step; stepT[tut.step] = w.time; sub = 0; subT = 0; log.push(`${w.time.toFixed(1)}s step ${tut.step}`); }
      subT += 1 / 60;
      const thief = w.shoppers[1];
      switch (tut.step) {
        case 0: {
          // nearest stocked game-case bay
          let bb = null as any, bd = 1e9;
          for (const b of w.map.bays) { if (b.kind !== 'game' || !b.items.length) continue; const d = Math.hypot(b.x - me.x, b.y - me.y); if (d < bd) { bd = d; bb = b; } }
          if (bb) { if (go(bb.ax, bb.ay, 0.35)) { aimAt(bb.x, bb.y); cmd.interact = true; } }
          break;
        }
        case 1: {
          const tub = me.tote.find(id => w.items[id].kind === 'bricks');
          if (tub === undefined) {
            if (w.bulkOf(me.tote) > 2) { cmd.actions.push({ a: 'drop', item: me.tote[0] }); break; }
            let bb = null as any, bd = 1e9;
            for (const b of w.map.bays) { if (b.kind !== 'bricks' || !b.items.length) continue; const d = Math.hypot(b.x - me.x, b.y - me.y); if (d < bd) { bd = d; bb = b; } }
            if (bb && go(bb.ax, bb.ay, 0.35)) { aimAt(bb.x, bb.y); cmd.interact = (ticks % 30) < 3; }
            if (sub === 0 && bb) { sub = 1; log.push(`  brick tub bay ${bd.toFixed(1)} m away`); }
          } else if (!me.preview) { if (go(6, 6, 1.5)) cmd.actions.push({ a: 'build', item: tub }); }
          else if (!me.act) {
            const a = (ticks * 0.11) % 6.283;
            if (!me.preview.ok) { cmd.buildX = me.x + Math.cos(a) * 3; cmd.buildY = me.y + Math.sin(a) * 3; }
            else { cmd.buildX = me.preview.x; cmd.buildY = me.preview.y; cmd.interact = true; }
          } else { cmd.buildX = me.preview.x; cmd.buildY = me.preview.y; cmd.interact = true; }
          break;
        }
        case 2: {
          const c = w.carts.find(k => k.owner === thief.id);
          if (!c) { if (me.cartId >= 0) break; break; }
          if (c.driver >= 0) {
            // flank the driver and shove from the side
            const side = (me.x - thief.x) * -Math.sin(c.yaw) + (me.y - thief.y) * Math.cos(c.yaw) > 0 ? 1 : -1;
            const tx = thief.x - Math.sin(c.yaw) * side * 1.0, ty = thief.y + Math.cos(c.yaw) * side * 1.0;
            const d = Math.hypot(thief.x - me.x, thief.y - me.y);
            // tap, do not hold: a held press winds up a charge instead of a string of jabs
            const tapNow = ticks % 24 < 4;
            if (d > 1.3) go(tx, ty, 0.3); else { aimAt(thief.x, thief.y); cmd.attack = tapNow; }
            if (d <= 1.5) { aimAt(thief.x, thief.y); cmd.attack = tapNow; }
          } else {
            handlePos(c, hpnt);
            const f: Focus = { kind: 'handle', id: c.id };
            if (inReach(w, me, f)) { aimAt(hpnt.x, hpnt.y); cmd.target = f; cmd.interact = true; }
            else go(c.x + Math.cos(c.yaw) * -1.1, c.y + Math.sin(c.yaw) * -1.1, 0.3);
          }
          break;
        }
        case 3: { // chase the practice shopper and string jabs into a haymaker
          if (me.state === 'cart') { cmd.release = true; break; }
          const d = Math.hypot(thief.x - me.x, thief.y - me.y);
          if (d > 1.2) go(thief.x, thief.y, 0.9);
          if (d <= 1.6) { aimAt(thief.x, thief.y); cmd.attack = ticks % 24 < 4; }
          break;
        }
        case 4: cmd.taunt = ticks % 40 < 3; break;
        case 5: break;
        case 6: if (me.state === 'cart') cmd.release = true; else go(42, 42, 3); break; // leave the cart: the stand-in walks, it does not drive
        default: break;
      }
    }
    w.step(); ticks++;
    for (const e of w.events) if (e.type === 'pa') log.push(`  ${w.time.toFixed(1)}s PA: ${e.s}`);
    if (ticks % 30 === 0) check(w);
  }
  console.log(log.join('\n'));
  console.log(`practice seed ${seed}: phase ${w.ms.phase} at ${w.time.toFixed(1)}s, step ${w.ms.tut!.step}, steps reached at [${stepT.map(t => t?.toFixed(0)).join(', ')}], swept ${me.stat.swept} built ${me.stat.built} cart ${me.cartId} place ${me.place} ${w.ms.phase === 'ended' && w.ms.tut!.step === 7 ? 'OK' : 'FAILED'}`);
  return w.ms.phase === 'ended' && w.ms.tut!.step === 7;
}

const a = process.argv.slice(2);
if (a[0] === 'batch') batch(a[1] || 'toyrun', Number(a[2] || 1), Number(a[3] || 8), Number(a[4] || 0.6), Number(a[5] || 600));
else if (a[0] === 'ref') ref(a[1] || 'toyrun', Number(a[2] || 1), Number(a[3] || 8));
else if (a[0] === 'practice') { let ok = true; const s0 = Number(a[1] || 1), n = Number(a[2] || 1); for (let i = 0; i < n; i++) ok = practice(s0 + i) && ok; if (!ok) process.exitCode = 1; }
else {
  const mode = (a[0] || 'toyrun') as any, seed = Number(a[1] || 1), dur = Number(a[2] || 600);
  const r = run(mode, seed, dur, Number(process.env.SKILL || 0.6), { dbg: !!a[3] });
  const w = r.w;
  console.log('ticks', r.ticks, 'ms', r.ms, 'time', w.time.toFixed(1), 'phase', w.ms.phase);
  console.log(r.snaps.join('\n'));
  console.log('events', JSON.stringify(r.ev));
  console.log('goals(s)', Object.entries(r.goalT).map(([k, v]) => k + ':' + v.toFixed(0)).join(' '));
  console.log('idle(s)', r.idle.map(v => v.toFixed(0)).join(' '));
  console.log('BRAWL ' + brawlAvg([r]), 'maxFloored', r.maxDown.toFixed(1));
  console.log('maxStuck', r.maxStuck.toFixed(1), r.stuckWho, '| leadChanges', r.leadChanges, '| doorPark', r.doorPark, '| crowd', r.crowd.toFixed(1), '| alive@', r.aliveAt.join('/'), '| outs', r.outTimes.join(','));
  console.log('final', w.shoppers.map(s => `${s.name}[${s.brain.persona[0]}] ${s.score}(${s.sTote}/${s.sCart}/${s.sBin}) p${s.place} st${s.stat.stolen} ko${s.stat.kos} f${s.stat.falls}${s.cause ? ' ' + s.cause : ''}`).join('\n'));
  const left: Record<string, number> = {}; for (const it of w.items) { const k = ['bay', 'ground', 'tote', 'cart', 'bin', 'gone'][it.loc]; left[k] = (left[k] || 0) + 1; }
  console.log('items', left, 'carts', w.carts.length, 'pieces', w.pieces.filter(p => p.alive).map(p => p.kind).join(','));
  console.log(r.pas.slice(0, 40).join('\n'));
}
void T; void ITEMS;

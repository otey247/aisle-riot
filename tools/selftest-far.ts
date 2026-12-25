// Rules checks for fights between people who are not in the same place (src/sim/distance.ts): the simulation alone, with
// what each of them has on their screen, and what is on its way from them, put in by hand.
//   npx esbuild tools/selftest-far.ts --bundle --platform=node --outfile=out/selftest-far.cjs --log-level=error && node out/selftest-far.cjs
import { World } from '../src/sim/world';
import { CONTESTANTS, T } from '../src/sim/defs';
import { REWIND, LATE, type Distant } from '../src/sim/distance';
import { emptyCmd, type Cmd, type SimEvent } from '../src/sim/state';

let fails = 0;
const ok = (cond: unknown, what: string) => { if (!cond) { fails++; console.log('FAIL', what); } else console.log('ok  ', what); };

const X = 16, Y = 42, HER = 0, HIM = 1;
interface Far extends Distant { behind: number; coming: { c: Cmd; seen: number }[] }
/** Two people face to face on an empty stretch of floor. `far`: how many steps behind the match each of their screens is, or null */
function stage(far: [number | null, number | null], gap = 1.2) {
  const w = new World({ mode: 'toyrun', seed: 7, duration: 600, shoppers: 16, humans: Array.from({ length: 16 }, (_, i) => i), skill: 0.6, skipIntro: true, names: CONTESTANTS.map(c => c.name) });
  while (w.ms.phase !== 'play') w.step();
  w.ms.segAt = 1e9;
  for (const s of w.shoppers) { s.state = 'foot'; s.x = 5 + s.id * 4.6; s.y = 77.4; s.protect = 0; }
  for (const c of w.carts) { c.driver = -1; c.x = 5 + c.id * 4.6; c.y = 80.4; }
  far.forEach((behind, i) => { if (behind !== null) w.far[i] = { behind, coming: [], get seen() { return w.tick - this.behind; } } as Far; });
  const put = (id: number, x: number, yaw: number) => { const s = w.shoppers[id]; s.x = x; s.y = Y; s.yaw = s.aimYaw = s.cmd.aimYaw = yaw; return s; };
  const her = put(HER, X, 0), him = put(HIM, X + gap, Math.PI), seen: (SimEvent & { at: number })[] = [];
  const run = (n: number, f?: (i: number) => void) => { for (let i = 0; i < n; i++) { f?.(i); w.step(); for (const e of w.events) seen.push({ ...e, at: w.tick }); } };
  run(REWIND + 4);
  /** a punch by her, and the step it touched him, or was over */
  const punch = (f?: (i: number) => void, n = 40) => run(n, i => { her.cmd.attack = i < 2; f?.(i); });
  const all = (t: string) => seen.filter(e => e.type === t);
  /** he asks for this, and it is waiting in line: he had seen the match up to `seen` when he did */
  const asks = (c: Partial<Cmd>, seen: number) => { (w.far[HIM] as Far).coming.push({ c: { ...emptyCmd(), aimYaw: Math.PI, ...c }, seen }); };
  /** at a cart, going along at `v` */
  const drive = (id: number, x: number, yaw: number, v: number) => { const s = w.shoppers[id], c = w.carts[id]; s.state = 'cart'; s.cartId = id; c.driver = id; c.x = x; c.y = Y; c.yaw = yaw; c.vx = Math.cos(yaw) * v; c.vy = 0; c.speed = v; s.x = x - Math.cos(yaw) * 1.1; s.y = Y; s.cmd.aimYaw = yaw; s.cmd.throttle = v ? 1 : 0; };
  return { w, her, him, run, punch, all, asks, drive, far: (i: number) => w.far[i] as Far };
}

{ // nobody is far away: at once, and nothing about it is new
  const { w, him, punch, all } = stage([null, null]), c = him.comp; punch();
  ok(all('jabHit').length === 1 && him.comp < c && !all('contact').length && !w.owed.length, 'in one place, a punch lands when it lands');
}
{ // she sees him where he was
  for (const [behind, far, want, what] of [[12, 12, true, 'a punch lands on somebody who was in reach on her screen, and has run on since'], [REWIND + 14, REWIND + 14, false, 'but not on where they were longer ago than that'], [0, null, false, 'and in one place somebody who has run on is missed']] as [number, number | null, boolean, string][]) {
    const { him, run, punch, all } = stage([far, null]);
    // he is off, well out of reach, a few steps after what she has on her screen when it lands
    const lands = Math.round(T.jabWind * 60), early = Math.max(0, behind - 3 - lands); him.x = X + 1.2; punch(undefined, 0);
    if (early) { him.x = X + 4.5; run(early); } punch(i => { if (early || i >= Math.max(1, lands - behind)) him.x = X + 4.5; });
    ok((all('jabHit').length === 1) === want, what);
  }
}
{ // his guard, up on his own screen before it got there
  const { w, him, far, run, punch, all, asks } = stage([null, 9]), c = him.comp; let hit = 0;
  punch(i => { if (!hit && all('contact').length) { hit = w.tick; asks({ brace: true }, hit - 3); } });
  ok(hit > 0 && all('braceBlock').length === 1 && !all('jabHit').length && c - him.comp <= 1.01, 'a guard he had up before it got to his screen counts, though it comes in afterwards');
  far(HIM).coming.length = 0; run(5); ok(!w.owed.length, 'and that is the end of it');
}
{ // too late, by his own screen
  const { w, him, punch, all, asks } = stage([null, 9]), c = him.comp; let hit = 0;
  punch(i => { if (!hit && all('contact').length) { hit = w.tick; asks({}, hit - 1); asks({ brace: true }, hit); } });
  ok(all('jabHit').length === 1 && !all('braceBlock').length && c - him.comp > 1.01, 'one he put up when he had seen it land does not');
}
{ // with his back to it
  const { w, punch, all, asks } = stage([null, 9]); let hit = 0;
  punch(i => { if (!hit && all('contact').length) { hit = w.tick; asks({ brace: true, aimYaw: 0 }, hit - 3); asks({}, hit); } });
  ok(all('jabHit').length === 1 && !all('braceBlock').length, 'nor does one with his back to it');
}
{ // a dodge
  const { w, him, punch, all, asks } = stage([null, 9]), c = him.comp; let hit = 0;
  punch(i => { if (!hit && all('contact').length) { hit = w.tick; asks({ dodge: true, my: 1 }, hit - 2); } });
  ok(all('evade').length === 1 && !all('jabHit').length && him.comp === c, 'a dodge he was in before it got to his screen counts');
}
{ // nothing is heard
  const { w, him, punch, all } = stage([null, 60]), c = him.comp; punch();
  const on = all('contact')[0]?.at, by = all('jabHit')[0]?.at;
  ok(him.comp < c && by - on === LATE && !w.owed.length, `a blow waits ${LATE} steps to hear, and no longer`);
}
{ // he has answered already
  const { him, punch, all, w } = stage([null, 0]), c = him.comp; punch();
  ok(him.comp < c && all('jabHit')[0]?.at - all('contact')[0]?.at <= 1 && !w.owed.length, 'and does not wait for somebody who has seen it');
}
{ // it would have been a haymaker, and he is at a handle: nothing he could have done
  const { drive, punch, all } = stage([null, 9]); drive(HIM, X + 2.3, 0, 0); punch();
  const on = all('contact')[0]?.at, by = all('jabHit')[0]?.at; ok(on !== undefined && by - on <= 1, 'nor for somebody at a handle, who has no guard to put up');
}
{ // foam that is thrown: it has to travel, and so is not turned back; but a guard on its way counts
  const { w, him, run, all, asks } = stage([null, 9], 3), c = him.comp;
  w.projs.push({ id: 9000, kind: 'ball', owner: HER, x: X + 1, y: Y, z: 1.2, vx: 14, vy: 0, vz: 1, life: 3, bounces: 0, dead: false } as never); asks({ brace: true }, w.tick - 9); run(20);
  ok(all('braceBlock').length === 1 || c - him.comp < T.ballDmg, 'a guard that is in line counts against a ball');
}
{ // a cart: the same
  const ram = (f?: (s: ReturnType<typeof stage>) => void) => {
    const st = stage([null, 9], 5), { him, run, drive } = st, was = him.comp; drive(HER, X, 0, 11.4); f?.(st); run(45); return { ...st, lost: was - him.comp };
  };
  const plain = ram(), dodge = ram(({ asks, w }) => asks({ dodge: true, my: 1 }, w.tick - 9));
  ok(plain.lost > 5 && dodge.lost === 0 && dodge.all('evade').length > 0, 'so does a dodge that is in line, against a cart');
}
{ // two of them, each far from the other: both get what they saw
  const { w, her, him, run, all } = stage([10, 10]), a = her.comp, b = him.comp;
  run(40, i => { her.cmd.attack = him.cmd.attack = i < 2; });
  ok(her.comp < a && him.comp < b && all('contact').length === 2 && !w.owed.length, 'two punches that both landed both land');
}
{ // somebody leaves with a blow on its way
  const { w, him, punch, run } = stage([null, 60]); punch(undefined, Math.round(T.jabWind * 60) + 3); const owed = w.owed.length; him.state = 'out'; run(3);
  ok(owed === 1 && !w.owed.length, 'nothing is owed to somebody who has gone');
}
console.log(fails ? `${fails} FAILED` : 'all ok'); process.exit(fails ? 1 : 0);

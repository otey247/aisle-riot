import { ItemKind, GadgetKind, PieceKind, DeptId, Gadget } from './defs';
export type { Gadget };

export const enum Loc { Bay = 0, Ground = 1, Tote = 2, Cart = 3, Bin = 4, Gone = 5 }

export interface Item {
  id: number;
  kind: ItemKind;
  loc: Loc;
  ref: number; // bay / shopper / cart / piece id
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  yaw: number;
  rest: boolean;
  moved: number; // sim time of last location change (render tweening)
  fx: number; fy: number; fz: number; // where it came from
}

// '' idle. Bare hands: jab (combo steps 1-2), haymaker (step 3, knocks down), charge (held, breaks a brace),
// tackle (sprint + attack). shove is the legacy single push. Gadgets: bat, homer (charged bat), noodle, balls, gunk, marbles.
export type AtkKind = '' | 'shove' | 'jab' | 'haymaker' | 'charge' | 'tackle' | 'bat' | 'homer' | 'noodle' | 'balls' | 'gunk' | 'marbles';
// Floor hazards: a gunk puddle (slippery) or scattered marbles (trips runners, spins carts).
export interface Hazard { id: number; kind: 'gunk' | 'marbles'; x: number; y: number; r: number; life: number; max: number; owner: number; uses: number; dead: boolean; }

// ---------- show segments ----------
export type SegKind = 'golden' | 'bounty' | 'lights' | 'cord' | 'jump';
// a prize lying about: the golden box, or one glow box. `from` cannot pick it back up until `lock` runs out
export interface Token { id: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; rest: boolean; alive: boolean; born: number; from: number; lock: number; }
export interface Segment {
  kind: SegKind;
  n: number; // running count of segments called in this match
  phase: 'warn' | 'live' | 'done';
  t: number; len: number; // seconds into the phase, and how long it lasts
  x: number; y: number; z: number; // what everyone should be looking at, updated every tick
  dept: DeptId; // where it is staged; for 'lights', the dark department
  holder: number; // golden: who has the box · bounty: whose head it is on · jump: whose jump is the one to beat · cord: who is hanging on to it (then: who got dumped on) · -1 nobody
  pool: number; // bounty: prize boxes still on their head
  pull: number; // cord: seconds of pulling done so far, by anybody. Whoever adds the last of it wins
  tokens: Token[];
  won: number; wonN: number; // set in 'done'
  over: boolean; quiet: boolean; // golden: the bell has gone and nobody has it · jump: it has gone and somebody is still in the air
  jump?: BigJump;
}
/** A bop bag standing in the flight path: when it was last hit, which way, and how hard (m/s). */
export interface BopBag { x: number; y: number; t: number; ux: number; uy: number; n: number; }
export interface BigJump {
  dir: 0 | 1 | 2 | 3; // the way it flies: +x, +y, -x, -y
  from: DeptId; // where the run-up is
  piece: number; // the ramp (-1 until the crew have it up)
  best: number; bx: number; by: number; // metres to beat (style included), and where those wheels came down
  mine: number[]; // everybody's own best
  jumps: number; // landed so far
  late: boolean; // the jump to beat came down after the bell
  grid: number[]; // one life each: whose carts the crew bring round to the start (everybody parks theirs at the doors and forgets it)
  entered: number; // rivals who have put their names down for it
  bags: BopBag[];
  downs: { by: number; t: number }[]; // who put somebody on the floor, and when: landing on people counts
}

export interface Drop { id: number; g: Gadget; x: number; y: number; alive: boolean; stand?: number; } // stand: on a TRY ME stand, not on the floor
export interface Stand { id: number; x: number; y: number; dept: DeptId; kind: GadgetKind; drop: number; t: number; bump: number; } // drop: the entry on it (-1 empty), t: seconds to the next one

export type ActKind = 'sweep' | 'retag' | 'snatch' | 'load' | 'binload' | 'bintake' | 'rack' | 'open' | 'build' | 'dismantle' | 'cord';
export interface Act {
  kind: ActKind;
  t: number; dur: number;
  a: number; // primary target id
  seq: number; // server acceptance order
  x: number; y: number; rot: number; sx: number; sy: number;
}

export type FocusKind = 'bay' | 'item' | 'handle' | 'side' | 'bin' | 'piece' | 'rack' | 'ride' | 'drop' | 'cord' | 'gold';
export interface Focus { kind: FocusKind; id: number; }
export interface Verb {
  tap?: string; hold?: string; dur?: number;
  label: string; // what E does
  name: string; // what is targeted
  blocked?: string;
  alt?: string; // secondary line
}

export type WheelAction =
  | { a: 'open'; item: number }
  | { a: 'build'; item: number }
  | { a: 'drop'; item: number }
  | { a: 'toCart'; item: number }
  | { a: 'toTote'; item: number }
  | { a: 'hands'; v?: boolean }
  | { a: 'dropGadget' }
  | { a: 'reload' }
  | { a: 'rot' }
  | { a: 'cancel' };

export interface Cmd {
  mx: number; my: number; // on foot: desired world-space move (-1..1)
  throttle: number; steer: number; // driving
  aimYaw: number; aimX: number; aimY: number;
  sprint: boolean; interact: boolean; attack: boolean; brace: boolean; dodge: boolean; release: boolean; dismantle: boolean; taunt: boolean;
  target: Focus | null; // explicit target (bots); humans use the reticle
  buildX: number; buildY: number;
  actions: WheelAction[];
}
export function emptyCmd(): Cmd {
  return { mx: 0, my: 0, throttle: 0, steer: 0, aimYaw: 0, aimX: 0, aimY: 0, sprint: false, interact: false, attack: false, brace: false, dodge: false, release: false, dismantle: false, taunt: false, target: null, buildX: 0, buildY: 0, actions: [] };
}

export type ShopperState = 'foot' | 'cart' | 'ride' | 'ko' | 'out';

/** what a rival is about to do to a player */
export type TellKind = 'jab' | 'tackle' | 'bat' | 'noodle' | 'blaster';
export interface Shopper {
  id: number;
  name: string;
  bot: boolean;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  kx: number; ky: number; // knockback velocity
  yaw: number; aimYaw: number;
  comp: number;
  lastHurt: number;
  state: ShopperState;
  cartId: number; // tagged cart
  rideId: number;
  tote: number[];
  gadget: Gadget | null;
  hands: boolean; // Empty Hands selected
  // timers
  shoveCd: number; dodgeCd: number; dodgeT: number; ddx: number; ddy: number;
  atkT: number; atkKind: AtkKind; atkCd: number; fireCd: number;
  // brawling (see the contract notes on AtkKind / Hazard below)
  combo: number; comboT: number; // bare-hands chain: step last thrown (0..3) and seconds left to continue it
  charge: number; // seconds the attack has been held for a charged move (0 = not charging)
  tackleT: number; // seconds left in a flying tackle lunge
  downT: number; downImm: number; // knocked flat for downT seconds; downImm blocks another knockdown after rising
  gunkT: number; slipImm: number; // gunked (slowed, no sprint) for gunkT; slipImm blocks hazard slips
  tauntT: number; tauntN: number; tauntCd: number; // taunt playing (seconds left), its variant 0..3, bonus cooldown
  boostCd: number; // cart kick-off cooldown
  tackleCd: number; // flying tackle cooldown
  rattle: number; darts: number; dartT: number; // seeing stars: the next weapon hit floors them; darts taken in a row and time left to add to it
  braceT: number; // how long the guard has been up (0 ready, <0 just lowered): a fresh one catches dodgeballs
  flyT: number; flyBy: number; // in flight after a launch, and whose doing it was: takes others down on the way
  runN: number; runT: number; // shoppers floored by one ram run, and until when it counts
  holdT: number; atkBuf: number; // attack held since the press that began a move (<0: ignored until released); buffered press
  prevTaunt: boolean;
  tellK: TellKind | ''; tellT: number; tellD: number; tellOn: number; // squaring up to a player: what with, seconds left (<=0: ready to go), out of how many, and at whom
  evadeT: number; // no second 'evade' before this time
  lostCart: number; lostT: number; // the cart somebody took from them (-1: none), and when
  stun: number; noGrip: number; impactImm: number; protect: number; koT: number;
  brace: boolean; aiming: boolean;
  vaultT: number; vaultSolid: number; vaultPiece: number; pushT: number; airT: number;
  penT: number; penX: number; penY: number; // trying to walk and getting nowhere since, and where
  act: Act | null;
  focus: Focus | null;
  verb: Verb | null;
  preview: { item: number; rot: number; x: number; y: number; ok: boolean; reason: string } | null;
  pressT: number; pressed: boolean; pressFocus: Focus | null; consumed: boolean;
  prevDodge: boolean; prevRelease: boolean; prevAttack: boolean;
  cmd: Cmd;
  dept: DeptId;
  away: number; gone: boolean; // connection lost: seconds left to come back in (0: here); left the show for good (leaving.ts)
  // results
  score: number; sTote: number; sCart: number; sBin: number;
  prize: number; // show prizes: count as boxes, cannot be stolen
  flown: number[]; // ramps stamped on their Frequent Flyer card
  gold: boolean; glow: number; // carrying the golden box; glow boxes in hand
  heat: number[]; rival: number; // how much each other shopper has coming to them, and who tops the list (-1 nobody)
  place: number; cause: string; outAt: number;
  stat: { swept: number; stolen: number; lost: number; kos: number; falls: number; built: number; dmg: number; rams: number; combos: number; taunts: number; slips: number; downs: number; strikes: number; jumps: number; air: number /* longest jump, metres */ };
  lastAttacker: number;
  speed: number; // for animation
  moveYaw: number;
  bump: number; // last time an impact squashed them
  brain: any;
}

export interface Cart {
  id: number;
  x: number; y: number; z: number; vz: number;
  vx: number; vy: number;
  yaw: number; yawRate: number;
  owner: number; driver: number;
  items: number[];
  spillProt: number;
  thief: number; // reserved retag attempt
  loose: number; // match time until which it is up for grabs (its driver was knocked off)
  steer: number; rattle: number; skid: number; speed: number;
  home: number; // spawn bay
  doorT: number; // seconds parked in a doorway with nobody on the handle
  air: boolean;
  lastHit: number;
  // launch ramps (ramps.ts): the ramp under the wheels or the one just left (-1 none), seconds in flight since it
  // (0: not flying), where the wheels left it, seconds left of a trick, tricks landed so far, shelf tops clipped, and
  // when a trick was last asked for on the way up
  ramp: number; fly: number; jx: number; jy: number; trick: number; tricks: number; hops: number; want: number;
}

export interface Ride {
  id: number;
  x: number; y: number; z: number; vz: number; vx: number; vy: number; yaw: number;
  driver: number; steer: number; speed: number;
  air: boolean; ramp: number; fly: number; jx: number; jy: number; trick: number; tricks: number; hops: number; want: number; // as Cart
}

export interface Piece {
  id: number;
  kind: PieceKind;
  owner: number;
  x: number; y: number; rot: number;
  x0: number; y0: number; x1: number; y1: number;
  top: number;
  hp: number; max: number;
  items: number[];
  alive: boolean;
  born: number;
  dept: DeptId;
  ox: number; oy: number; // bin opening direction
  slope: number; // index into dynamic slope list or -1
  paid?: boolean; // a ramp: its builder has had their cut
  show?: boolean; // the show's own ramp: nobody built it, nobody can break it
}

export interface Proj {
  id: number;
  kind: 'dart' | 'ball' | 'gunk';
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  owner: number;
  life: number;
  dead: boolean;
}

export type EvType =
  | 'phase' | 'horn' | 'buzzer' | 'count' | 'grab' | 'pickup' | 'load' | 'unload' | 'dropItem' | 'spill'
  | 'shove' | 'shoveHit' | 'swing' | 'batHit' | 'dart' | 'dartHit' | 'reload' | 'reloaded' | 'throw' | 'ballHit' | 'ballBounce'
  | 'hurt' | 'ko' | 'respawn' | 'grip' | 'release' | 'retagStart' | 'retagCancel' | 'retagDone' | 'snatch' | 'rackCart'
  | 'open' | 'equip' | 'buildStart' | 'buildCancel' | 'buildDone' | 'pieceHit' | 'pieceBreak' | 'binLoad' | 'binTake'
  | 'vault' | 'dodge' | 'land' | 'cartCrash' | 'broadside' | 'impact' | 'rideEnter' | 'rideExit' | 'eject' | 'braceBlock'
  // brawling: jab {a, n: step 1..3 (3 = haymaker)} · jabHit {a, b, n} · chargeStart {a} · chargeHit {a, b} · guardBreak {a: attacker, b: victim}
  // tackle {a} · tackleHit {a, b} · tackleMiss {a} · knockdown {a: victim, b: attacker | -1, k: cause} · getUp {a}
  // taunt {a, n: variant} · tauntDone {a} · noodleHit {a, b} · gunkSplat {a: owner, b: hazard id, x, y, z} · gunked {a: victim, b: owner}
  // marbles {a: owner, b: hazard id, x, y} · slip {a: victim, b: hazard owner, k: 'gunk' | 'marbles', x, y} · hazardEnd {b: hazard id}
  // ram {a: driver, b: victim, n: speed × 10, x, y} · boost {a: driver} · swing k also 'homer' | 'noodle' | 'gunk' | 'marbles'
  // contact {a, b, x, y: which way it was going, k: which blow (distance.ts), n: how far into a run of them}: it has touched somebody who plays from
  // a long way off, and what comes of it follows in a moment. Only in a match with such people in it
  | 'move' // {a, b: at whom (-1 nobody), k: MoveKind}: somebody is doing the thing they always do (moves.ts)
  | 'tell' | 'evade' | 'contact' | 'jab' | 'jabHit' | 'chargeStart' | 'chargeHit' | 'guardBreak' | 'tackle' | 'tackleHit' | 'tackleMiss' | 'knockdown' | 'getUp'
  | 'taunt' | 'tauntDone' | 'noodleHit' | 'gunkSplat' | 'gunked' | 'marbles' | 'slip' | 'hazardEnd' | 'ram' | 'boost' | 'gadgetBreak' // gadgetBreak {a, k: 'bat' | 'noodle', x, y}: worn out after its last hit
  // rattled {a: victim, b: by} · stagger {a: thrown off balance by a crash} · bowl {a: launcher, b: victim, x, y} · strike {a, n: floored in one run, x, y}
  // ballCatch {a: catcher, b: thrower, x, y, z} · standGrab {a, b: stand, k} · standStock {b: stand, k, x, y} · standBump {a, b: stand}
  | 'rattled' | 'stagger' | 'bowl' | 'strike' | 'ballCatch' | 'standGrab' | 'standStock' | 'standBump'
  // show: segWarn / segStart {k: SegKind, a: holder, n: dept, x, y} · segOver {k} · segEnd {k, a: winner | -1, b: holder, n: prize}
  // goldGrab {a} · goldDrop {a: who lost it, b: by} · glowGrab {a, n: now holding} · glowSpill {a, b: by, n} · bountyHit {a: by, b: target, n: left}
  // cordPull {a, b: target} · dump {a: puller | -1, b: target | -1, x, y} starts falling · dumpHit {same} lands · prize {a, n, k: why}
  // grudge {a: who remembers, b: whom} · payback {a, b, n: 1 if a knockout}
  | 'segWarn' | 'segStart' | 'segOver' | 'segEnd' | 'goldGrab' | 'goldDrop' | 'glowGrab' | 'glowSpill' | 'bountyHit' | 'cordPull' | 'dump' | 'dumpHit' | 'prize' | 'grudge' | 'payback' | 'crowdPay' | 'warmUpOver'
  // ramps: launch {a: driver | -1, b: ramp, n: speed x 10, k: cart id | ''} · trickGo {a} · trick {a} finished · cartLand also {b: driver, n: metres x 10}
  // slam {a: driver, b: victim, n: speed x 10, x, y} came down on somebody · smash {a, b: piece, k} went through it · wipeout {a, k: 'trick' | 'wall' | 'sign'}
  // bigAir {a, b: ramp, n: metres x 10, z: stamps on the card now (0: no new one), k: 'trick' | '', s: 'record' | ''}
  // the Big Jump: rampUp {b: ramp, x, y} unfolds · jumpScore {a, n: metres x 10 with style, z: metres x 10 flown, b: style count, k: 'lead' | '', x, y}
  // cartDrop {a: whose, b: cart, x, y} the crew bring it round · bop {a: who | -1, b: bag, n: speed x 10, x, y}
  | 'rampUp' | 'cartDrop' | 'jumpScore' | 'bop'
  | 'launch' | 'trickGo' | 'trick' | 'slam' | 'smash' | 'wipeout' | 'bigAir'
  // connections: away {b, n: seconds to come back in, x, y} · back {b, x, y} in time · left {b, x, y} gone for good
  | 'away' | 'back' | 'left'
  | 'restockWarn' | 'restock' | 'closeWarn' | 'close' | 'carpet' | 'leader' | 'pa' | 'eliminated' | 'end' | 'score' | 'cartJump' | 'cartLand' | 'tutorial' | 'drain';

export interface SimEvent {
  type: EvType;
  a?: number; b?: number; n?: number;
  x?: number; y?: number; z?: number;
  s?: string; k?: string;
  you?: Record<number, string>; // pa: the same line as the contestants it is about hear it, by id (announce.ts)
  felt?: true; // never set by a match: this page has shown the blow landing already, and this is what came of it (client/net/felt.ts)
}

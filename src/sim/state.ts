import { ItemKind, GadgetKind, PieceKind, DeptId } from './defs';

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

export interface Gadget { kind: GadgetKind; ammo: number; reload: number; }
export interface Drop { id: number; g: Gadget; x: number; y: number; alive: boolean; }

export type ActKind = 'sweep' | 'retag' | 'snatch' | 'load' | 'binload' | 'bintake' | 'rack' | 'open' | 'build' | 'dismantle';
export interface Act {
  kind: ActKind;
  t: number; dur: number;
  a: number; // primary target id
  seq: number; // server acceptance order
  x: number; y: number; rot: number; sx: number; sy: number;
}

export type FocusKind = 'bay' | 'item' | 'handle' | 'side' | 'bin' | 'piece' | 'rack' | 'ride' | 'drop';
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
  sprint: boolean; interact: boolean; attack: boolean; brace: boolean; dodge: boolean; release: boolean; dismantle: boolean;
  target: Focus | null; // explicit target (bots); humans use the reticle
  buildX: number; buildY: number;
  actions: WheelAction[];
}
export function emptyCmd(): Cmd {
  return { mx: 0, my: 0, throttle: 0, steer: 0, aimYaw: 0, aimX: 0, aimY: 0, sprint: false, interact: false, attack: false, brace: false, dodge: false, release: false, dismantle: false, target: null, buildX: 0, buildY: 0, actions: [] };
}

export type ShopperState = 'foot' | 'cart' | 'ride' | 'ko' | 'out';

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
  atkT: number; atkKind: '' | 'shove' | 'bat' | 'balls'; atkCd: number; fireCd: number;
  stun: number; noGrip: number; impactImm: number; protect: number; koT: number;
  brace: boolean; aiming: boolean;
  vaultT: number; vaultSolid: number; vaultPiece: number; pushT: number; airT: number;
  act: Act | null;
  focus: Focus | null;
  verb: Verb | null;
  preview: { item: number; rot: number; x: number; y: number; ok: boolean; reason: string } | null;
  pressT: number; pressed: boolean; pressFocus: Focus | null; consumed: boolean;
  prevDodge: boolean; prevRelease: boolean; prevAttack: boolean;
  cmd: Cmd;
  dept: DeptId;
  // results
  score: number; sTote: number; sCart: number; sBin: number;
  place: number; cause: string; outAt: number;
  stat: { swept: number; stolen: number; lost: number; kos: number; falls: number; built: number; dmg: number };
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
  steer: number; rattle: number; skid: number; speed: number;
  home: number; // spawn bay
  air: boolean;
  lastHit: number;
}

export interface Ride {
  id: number;
  x: number; y: number; z: number; vz: number; vx: number; vy: number; yaw: number;
  driver: number; steer: number; speed: number;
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
}

export interface Proj {
  id: number;
  kind: 'dart' | 'ball';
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
  | 'restockWarn' | 'restock' | 'closeWarn' | 'close' | 'carpet' | 'leader' | 'pa' | 'eliminated' | 'end' | 'score' | 'cartJump' | 'cartLand' | 'tutorial' | 'drain';

export interface SimEvent {
  type: EvType;
  a?: number; b?: number; n?: number;
  x?: number; y?: number; z?: number;
  s?: string; k?: string;
}

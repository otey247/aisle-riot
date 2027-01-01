// Aisle Riot — shared definitions and tuning. Every number here is a playtest starting value (GDD p.1).

export const TICK = 1 / 60;
export const D = 28; // department edge, metres
export const STORE = D * 3;
export const WORLD_MIN = -8;
export const WORLD_MAX = STORE + 8;

export const T = {
  shopperR: 0.32,
  walk: 5.4,
  sprint: 7.1,
  accel: 42,
  braceSpeed: 1.9,
  aimSpeed: 3.6,
  dodgeSpeed: 13.5,
  dodgeTime: 0.2,
  dodgeCd: 2.0,
  reach: 1.9,
  gravity: 22,
  step: 0.3,
  vaultMax: 1.2,
  vaultTime: 0.36,

  composure: 100,
  regenDelay: 8,
  regenRate: 5,
  regenCap: 60,

  shoveDmg: 5,
  shoveRange: 1.55,
  shoveArc: 1.0, // radians half-angle
  shoveWind: 0.1,
  shoveCd: 1.0,
  shovePush: 10, // impulse speed → about one step
  batDmg: 13,
  batRange: 2.05,
  batArc: 1.15,
  batWind: 0.42,
  batCd: 0.95,
  dartDmg: 7,
  dartClip: 6,
  dartInterval: 0.2,
  dartReload: 2.0,
  dartSpeed: 36,
  dartRange: 30,
  ballDmg: 15,
  ballCount: 3,
  ballWind: 0.32,
  ballCd: 0.75,
  ballSpeed: 21,
  ballNudge: 6,
  impactDmg: 15,
  impactSpeed: 7.6,
  impactImmune: 2.0,
  impactPush: 14,
  forcedRelease: 1.0,

  // brawling — bare hands
  jabDmg: 5, jab2Dmg: 6, haymakerDmg: 10,
  jabWind: 0.09, jabRecover: 0.26, haymakerWind: 0.2, haymakerRecover: 0.42,
  jabRange: 1.5, jabArc: 0.95, jabPush: 3.2, haymakerPush: 10,
  comboWindow: 0.55, comboCd: 0.6,
  chargeMin: 0.35, chargeMax: 0.9, chargeDmg: 14, chargePush: 13, chargeRange: 1.7, guardBreakStun: 0.75,
  tackleMinSpeed: 6.2, tackleSpeed: 11, tackleTime: 0.34, tackleDmg: 12, tackleCd: 2.2, tackleHitProne: 0.45, tackleMissProne: 0.85,
  downTime: 0.9, downImmune: 2.0, downDmgScale: 0.5,
  tauntTime: 1.1, tauntHeal: 10, tauntCd: 12, tauntVuln: 1.5,
  // gadgets
  batUses: 9, noodleUses: 22, // hits before the foam gives out (a homer costs two)
  homerMin: 0.4, homerDmg: 22, homerPush: 12,
  noodleDmg: 3, noodleRange: 2.3, noodleArc: 1.3, noodleWind: 0.14, noodleCd: 0.45, noodleTrip: 4, noodleTripDown: 0.6,
  gunkCount: 3, gunkDmg: 8, gunkWind: 0.3, gunkCd: 0.8, gunkSpeed: 15, gunkLob: 5.5, gunkTime: 4, gunkSlow: 0.7,
  gunkRadius: 2.2, gunkLife: 10, gunkCartGrip: 0.25, slipSpeed: 5.6, slipDown: 0.8, slipImmune: 2.5,
  marblesCount: 2, marblesWind: 0.2, marblesCd: 0.6, marblesRadius: 1.5, marblesLife: 14, marblesUses: 3, marblesSpeed: 4, marblesDmg: 5, marblesDown: 1.0, marblesCartSpeed: 5,
  // rattled: a solid weapon hit leaves a shopper seeing stars, and the next one puts them on the floor
  rattleTime: 2.6, batPush: 6, batFloorPush: 9, homerVz: 4.4,
  dartRattle: 3, dartWindow: 1.6, dartDown: 0.7, // darts in a row, seconds to keep the row going
  beanSpeed: 5.8, ballFloorPush: 7, catchWindow: 0.35, // a dodgeball floors anyone moving this fast; raise a guard this late and it is caught
  gunkSpin: 5.5, gunkShake: 6, // a balloon on a driver: sideways kick (rad/s), and the speed at which they lose the handle
  // squaring up: how long a rival shows a player what is coming before it lands (easy, ruthless), and how long they stay ready
  tellEasy: 0.66, tellHard: 0.34, tellMin: 0.08, tellHold: 0.45,
  // ramming
  ramDmgPerSpeed: 4, ramDmgMax: 30, ramDown: 1.0, boostSpeed: 4.5, boostCd: 3,
  ramBig: 9.8, ramBigDown: 1.35, ramBigPush: 13, ramBigVz: 5.4, ramBigSpill: 3, // a full-speed hit: how fast, and what it does
  ramScatter: 2.4, // anyone this close to one is thrown off balance
  flyTime: 0.8, flyDrag: 3, bowlSpeed: 3.4, bowlAim: 4.2, bowlDmg: 6, bowlPush: 8, // a shopper in flight takes others down with them
  strikeWindow: 2.5, strikePrize: 1, // two or more on the floor from one run
  crashSpeed: 9, crashThrow: 9.8, crashSpill: 5, // cart into cart
  // TRY ME stands
  standRefill: 22,

  // show segments (seconds unless noted)
  segFirst: 36, segGapMin: 24, segGapMax: 34, segWarn: 9, segDone: 4.5,
  segFirstLss: 30, segGapLssMin: 12, segGapLssMax: 20, // two of them fit in before the first departments close
  goldTime: 32, goldPrize: 3, goldSpeed: 0.88, goldLock: 0.9, goldOver: 10,
  bountyTime: 32, bountyPool: 3,
  lightsTime: 30, glowCount: 9,
  cordTime: 28, cordHold: 5, cordPrize: 2, dumpDelay: 1.1, dumpDown: 2.0, dumpDmg: 25, dumpSpill: 4, dumpR: 2.4,
  jumpTime: 38, jumpField: 6, jumpGrid: 8, jumpPrize: 3, jumpStyle: 2, jumpOver: 2.6, // the Big Jump: how many rivals enter; how many carts the crew bring round when there is one life each; metres on top for a landed trick and for everybody under the wheels; how long the bell waits for whoever is in the air
  bagSlow: 0.86, bagR: 0.5, bagTop: 1.35, // a bop bag: what is left of your speed after one, and its size
  prizeComp: 18, // composure per prize box in Last Shopper Standing
  floorComp: 8, // and for every shopper put on the floor in it
  warmUp: 60, // Last Shopper Standing: falls but no knockouts until then
  // grudges
  grudgeAt: 4, grudgeCool: 0.02, keptHeat: 7, paybackComp: 15,

  toteCap: 4,
  cartCap: 16,
  binCap: 8,
  sweepInterval: 0.5,
  loadInterval: 0.28,
  retagTime: 2.0,
  // a loose cart: the driver was knocked off the handle a moment ago, so the tag comes off in half the time
  looseWindow: 5, looseTime: 1.0,
  robbedTime: 45, // how long a shopper keeps after the cart that was taken from them
  neutralTagTime: 0.6,
  snatchTime: 1.0,
  rackTime: 2.0,
  openTime: 1.0,
  binTakeTime: 1.0,
  dismantleTime: 1.0,
  pickupTime: 0.0,

  cartPush: 6.3,
  cartDash: 10.6,
  cartAccel: 8.5,
  cartDashAccel: 3.2,
  cartReverse: 2.6,
  cartBrake: 15,
  cartBrakeFull: 8,
  cartCoast: 3.4,
  cartTurn: 2.7,
  cartTurnFull: 1.75,
  cartGrip: 15,
  cartGripFull: 9.5,
  cartR: 0.42,
  spillProtect: 3.0,
  spillMax: 2,
  broadsideSpeed: 7.6,

  // launch ramps: the booster strip, the flight and the landing
  rampCatch: 2.2, rampBoost: 9, rampTop: 11.6, rampRail: 1.8, // speed the strip bites at, its pull, what it tops out at, how hard the rails straighten
  showBoost: 9, showTop: 16.6, showVz: 7.2, // the show's own ramp: no lid to speak of, and a kick-off on the way up it counts in full
  launchMin: 4.6, launchKick: 0.7, launchVz: 8.2, launchLoad: 0.12, launchGravity: 15, // slower than this over the lip is just a drop
  airTurn: 1.1, airGrip: 6, airBrake: 6, // leaning and dragging a foot
  skimLip: 0.42, skimHop: 3.4, // near enough over a shelf top to bounce off it
  signZ: 1.7, // wheels higher than this and the driver's head is level with the sign over a doorway (its underside is at 3 m)
  splatSpeed: 6.5, // flat into a wall this fast throws the driver
  slamR: 1.9, slamDmg: 20, slamPush: 11, slamPiece: 60,
  trickTime: 0.55, trickEarly: 0.45, trickMax: 1,
  bigAir: 7.5, flyerStamps: 4, flyerBonus: 2, // metres that count; ramps on the Frequent Flyer card; boxes for filling it

  rideMax: 12.6,
  rideAccel: 9.5,
  rideTurn: 2.5,
  rideR: 0.55,

  respawnTime: 5,
  respawnProtect: 3,
  maxPieces: 4,
  closedDrain: 10,
  disconnectGrace: 20,
};

export type ItemKind =
  | 'game' | 'surprise' | 'costume'
  | 'plush' | 'pillow' | 'blaster' | 'bat' | 'balls' | 'noodle' | 'gunk' | 'marbles' | 'bricks' | 'track' | 'tent'
  | 'dollhouse' | 'playhouse';
export type GadgetKind = 'bat' | 'blaster' | 'balls' | 'noodle' | 'gunk' | 'marbles';
export interface Gadget { kind: GadgetKind; ammo: number; reload: number; }
export type PieceKind = 'wall' | 'ramp' | 'screen' | 'bin';

export interface ItemDef {
  kind: ItemKind;
  name: string;
  bulk: 1 | 2 | 4;
  size: [number, number, number]; // w (along shelf), h, d
  gadget?: GadgetKind;
  build?: PieceKind;
  hue: number; // art hue 0..360
  cap: number; // per shelf bay
}

export const ITEMS: Record<ItemKind, ItemDef> = {
  game: { kind: 'game', name: 'Game Case', bulk: 1, size: [0.3, 0.4, 0.09], hue: 208, cap: 8 },
  surprise: { kind: 'surprise', name: 'Surprise Box', bulk: 1, size: [0.24, 0.24, 0.24], hue: 318, cap: 8 },
  costume: { kind: 'costume', name: 'Costume Box', bulk: 1, size: [0.36, 0.46, 0.1], hue: 268, cap: 6 },
  plush: { kind: 'plush', name: 'Boxed Plush', bulk: 2, size: [0.42, 0.5, 0.32], hue: 28, cap: 4 },
  pillow: { kind: 'pillow', name: 'Floor-Pillow Pack', bulk: 2, size: [0.56, 0.56, 0.24], hue: 172, cap: 4 },
  blaster: { kind: 'blaster', name: 'Foam Blaster', bulk: 2, size: [0.7, 0.34, 0.12], gadget: 'blaster', hue: 18, cap: 3 },
  bat: { kind: 'bat', name: 'Foam Bat', bulk: 2, size: [0.24, 0.86, 0.2], gadget: 'bat', hue: 96, cap: 3 },
  balls: { kind: 'balls', name: 'Dodgeball Pack', bulk: 2, size: [0.46, 0.34, 0.44], gadget: 'balls', hue: 356, cap: 3 },
  noodle: { kind: 'noodle', name: 'Mega Noodle', bulk: 2, size: [0.2, 0.9, 0.2], gadget: 'noodle', hue: 300, cap: 3 },
  gunk: { kind: 'gunk', name: 'Gunk Balloons', bulk: 2, size: [0.4, 0.36, 0.3], gadget: 'gunk', hue: 128, cap: 3 },
  marbles: { kind: 'marbles', name: 'Bag of Marbles', bulk: 1, size: [0.26, 0.3, 0.16], gadget: 'marbles', hue: 196, cap: 4 },
  bricks: { kind: 'bricks', name: 'Brick Tub', bulk: 2, size: [0.42, 0.42, 0.42], build: 'wall', hue: 48, cap: 4 },
  track: { kind: 'track', name: 'Track Kit', bulk: 2, size: [0.68, 0.44, 0.15], build: 'ramp', hue: 232, cap: 4 },
  tent: { kind: 'tent', name: 'Pop-Up Tent Kit', bulk: 2, size: [0.26, 0.74, 0.26], build: 'bin', hue: 142, cap: 3 },
  dollhouse: { kind: 'dollhouse', name: 'Dollhouse', bulk: 4, size: [0.82, 0.66, 0.4], build: 'screen', hue: 334, cap: 2 },
  playhouse: { kind: 'playhouse', name: 'Playhouse Kit', bulk: 4, size: [0.9, 0.68, 0.3], build: 'screen', hue: 4, cap: 2 },
};
export const ITEM_KINDS = Object.keys(ITEMS) as ItemKind[];

const CLIP: Record<GadgetKind, number> = { bat: T.batUses, noodle: T.noodleUses, blaster: T.dartClip, balls: T.ballCount, gunk: T.gunkCount, marbles: T.marblesCount };
export const freshGadget = (kind: GadgetKind): Gadget => ({ kind, ammo: CLIP[kind], reload: 0 });

export interface PieceDef {
  kind: PieceKind;
  name: string;
  time: number;
  hp: number;
  w: number; // footprint along local x (unrotated)
  d: number; // footprint along local y
  top: number;
}
export const PIECES: Record<PieceKind, PieceDef> = {
  wall: { kind: 'wall', name: 'Half Wall', time: 2, hp: 60, w: 3, d: 0.6, top: 1.0 },
  ramp: { kind: 'ramp', name: 'Launch Ramp', time: 2, hp: 80, w: 2.4, d: 3, top: 1.0 },
  screen: { kind: 'screen', name: 'Tall Screen', time: 3, hp: 100, w: 3, d: 0.7, top: 2.5 },
  bin: { kind: 'bin', name: 'Display Bin', time: 3, hp: 60, w: 2, d: 1.6, top: 1.0 },
};
/** the ramp the crew roll out for the Big Jump: a track-kit ramp that has been eating its greens */
export const SHOW_RAMP = { w: 3.2, d: 4.2, top: 1.5 };

export type DeptId = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export const DEPT = { games: 0, plush: 1, wheels: 2, building: 3, court: 4, sports: 5, dolls: 6, checkouts: 7, party: 8 } as const;
export const DEPT_NAMES = [
  'Games & Gadgets', 'Plush Parade', 'Wheels & Rides',
  'Building Yard', 'Demo Court', 'Sports & Foam',
  'Dolls & Dress-Up', 'Checkouts', 'Party & Play',
];
export const DEPT_SHORT = ['Games', 'Plush', 'Wheels', 'Building', 'Court', 'Sports', 'Dolls', 'Checkouts', 'Party'];
// Brand hue per department, used by floor paint, signage and the minimap.
export const DEPT_HUE = [208, 28, 356, 48, 0, 96, 322, 190, 268];

export type Mode = 'toyrun' | 'lss' | 'practice';

export const CONTESTANTS: { name: string; hue: number; sat: number; lit: number }[] = [
  { name: 'Ace', hue: 48, sat: 100, lit: 52 },
  { name: 'Jules', hue: 356, sat: 82, lit: 52 },
  { name: 'Ren', hue: 208, sat: 90, lit: 52 },
  { name: 'Mika', hue: 142, sat: 70, lit: 42 },
  { name: 'Odette', hue: 322, sat: 80, lit: 58 },
  { name: 'Bram', hue: 24, sat: 92, lit: 52 },
  { name: 'Sunny', hue: 180, sat: 75, lit: 42 },
  { name: 'Dex', hue: 268, sat: 70, lit: 58 },
  { name: 'Pilar', hue: 96, sat: 62, lit: 46 },
  { name: 'Koji', hue: 232, sat: 72, lit: 60 },
  { name: 'Wren', hue: 0, sat: 0, lit: 92 },
  { name: 'Tavi', hue: 12, sat: 60, lit: 34 },
  { name: 'Lux', hue: 290, sat: 80, lit: 42 },
  { name: 'Nell', hue: 160, sat: 55, lit: 68 },
  { name: 'Gus', hue: 220, sat: 20, lit: 30 },
  { name: 'Faye', hue: 340, sat: 90, lit: 72 },
];

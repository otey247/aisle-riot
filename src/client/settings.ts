// Player settings, bindings and the persistent contestant profile.
// Storage may be unavailable inside an embedded frame: every access is guarded and falls back to memory.
import type { World } from '../sim/world';
import { ITEMS, T } from '../sim/defs';
import { counted } from '../sim/modes';
import type { QualitySetting } from './gfx/quality';
import { freshMemory, type Memory, type Settling } from './rivals';
import { EPISODES, type Season } from './season';
import { hatId } from './looks';

export type Action =
  | 'forward' | 'back' | 'left' | 'right'
  | 'sprint' | 'dodge' | 'interact' | 'attack' | 'brace' | 'release'
  | 'gear' | 'rotate' | 'dismantle' | 'reload' | 'hands' | 'taunt' | 'shoulder' | 'map' | 'scores' | 'pause';

export const ACTIONS: { id: Action; label: string; group: 'Move' | 'Act' | 'Fight' | 'Build' | 'View' }[] = [
  { id: 'forward', label: 'Move forward', group: 'Move' },
  { id: 'back', label: 'Move back', group: 'Move' },
  { id: 'left', label: 'Move left', group: 'Move' },
  { id: 'right', label: 'Move right', group: 'Move' },
  { id: 'sprint', label: 'Sprint / cart dash', group: 'Move' },
  { id: 'dodge', label: 'Dodge / cart brake', group: 'Move' },
  { id: 'interact', label: 'Grab, sweep, load, tag', group: 'Act' },
  { id: 'release', label: 'Let go of handle / exit ride', group: 'Act' },
  { id: 'gear', label: 'Gear wheel (hold)', group: 'Act' },
  { id: 'attack', label: 'Jab, hold to charge / gadget / cart boost', group: 'Fight' },
  { id: 'brace', label: 'Guard, lock on / aim', group: 'Fight' },
  { id: 'reload', label: 'Reload blaster', group: 'Fight' },
  { id: 'hands', label: 'Empty hands on / off', group: 'Fight' },
  { id: 'taunt', label: 'Taunt', group: 'Fight' },
  { id: 'rotate', label: 'Rotate build piece', group: 'Build' },
  { id: 'dismantle', label: 'Dismantle own piece (hold)', group: 'Build' },
  { id: 'shoulder', label: 'Swap camera shoulder', group: 'View' },
  { id: 'map', label: 'Store map', group: 'View' },
  { id: 'scores', label: 'All totals (hold; on the map for controllers)', group: 'View' },
  { id: 'pause', label: 'Pause', group: 'View' },
];

// Keyboard / mouse codes: KeyboardEvent.code, or Mouse0 (left), Mouse1 (middle), Mouse2 (right).
export const DEFAULT_KEYS: Record<Action, string[]> = {
  forward: ['KeyW', 'ArrowUp'], back: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'],
  sprint: ['ShiftLeft'], dodge: ['Space'], interact: ['KeyE'], attack: ['Mouse0'], brace: ['Mouse2'], release: ['KeyF'],
  gear: ['KeyQ'], rotate: ['KeyR'], dismantle: ['KeyX'], reload: ['KeyR'], hands: ['KeyH'], taunt: ['KeyT'], shoulder: ['KeyV'],
  map: ['KeyM'], scores: ['Tab'], pause: ['Escape', 'KeyP'],
};
// Standard gamepad button indices. Sticks: left = move, right = look.
// RT attack (tap: combo, hold: charge; in a cart: kick-off boost) · LT guard + lock-on / aim · A dodge, cart brake · X interact · B let go · Y reload
// LB gear wheel · RB rotate a build piece · L3 sprint (press to toggle) · R3 swap shoulder
// D-pad: up empty hands, down dismantle, left hotbar (fixed), right taunt · View: map + standings · Menu: pause
export const DEFAULT_PAD: Record<Action, number> = {
  forward: -1, back: -1, left: -1, right: -1,
  sprint: 10, dodge: 0, interact: 2, attack: 7, brace: 6, release: 1,
  gear: 4, rotate: 5, dismantle: 13, reload: 3, hands: 12, taunt: 15, shoulder: 11, map: 8, scores: -1, pause: 9,
};
// the controller layout shipped with settings version 4, kept so the migration can tell an untouched default from a choice
const PAD_V4: Partial<Record<Action, number>> = {
  sprint: 10, dodge: 0, interact: 2, attack: 7, brace: 6, release: 1,
  gear: 4, rotate: 5, dismantle: 13, reload: 3, hands: 12, shoulder: 11, map: 8, scores: 15, pause: 9,
};

export interface Settings {
  version: number;
  sens: number; // mouse sensitivity multiplier 0.2..3
  padSens: number;
  invertY: boolean;
  fov: number; // 55..95
  shake: number; // 0..1 camera shake scale
  quality: QualitySetting; // auto | low | medium | high | ultra
  master: number; sfx: number; music: number; voice: number; // 0..1
  announcer: boolean; // spoken PA (speech synthesis) on top of captions
  captions: boolean;
  captionSize: 0 | 1 | 2;
  hudScale: number; // 0.8..1.3
  holdToggle: boolean; // long holds (sweep, retag, build) latch on one press
  sprintToggle: boolean;
  reduceMotion: boolean; // no shake, speed blur or flashes
  colorAssist: boolean; // contestant patterns + high-contrast outlines instead of hue alone
  cartSteer: 'camera' | 'keys';
  minimap: boolean;
  rumble: number; // 0..1 controller vibration strength
  tells: boolean; // badges over rivals about to hit you
  aimAssist: 0 | 1 | 2; // controller aim help: off, light, strong
  tube: boolean; // 1990s television picture: scanlines, soft corners, colour bleed
  keys: Record<Action, string[]>;
  pad: Record<Action, number>;
  difficulty: 0 | 1 | 2;
  minutes: number; // Toy Run length
  mixed: boolean; // a single match gets the store rearranged
}

export function defaultSettings(): Settings {
  return {
    version: 5, sens: 1, padSens: 1, invertY: false, fov: 64, shake: 1, quality: 'auto',
    master: 0.9, sfx: 0.9, music: 0.55, voice: 0.9, announcer: true, captions: true, captionSize: 1, hudScale: 1,
    holdToggle: false, sprintToggle: false, reduceMotion: false, colorAssist: false, cartSteer: 'camera', minimap: true, rumble: 1, tells: true, aimAssist: 1, tube: false,
    keys: JSON.parse(JSON.stringify(DEFAULT_KEYS)), pad: { ...DEFAULT_PAD }, difficulty: 1, minutes: 10, mixed: false,
  };
}

// ---------- progression ----------
export interface Unlock { id: string; kind: 'outfit' | 'decal' | 'stamp'; name: string; level: number; hue?: number; note: string; }
export const UNLOCKS: Unlock[] = [
  { id: 'outfit-floor', kind: 'outfit', name: 'Floor Yellow', level: 1, hue: 48, note: 'Standard-issue contestant jersey.' },
  { id: 'decal-plain', kind: 'decal', name: 'Stock Cart', level: 1, note: 'Bare wire, clean flag.' },
  { id: 'decal-checker', kind: 'decal', name: 'Checker Flag', level: 2, note: 'Race-day chequers on your cart flag.' },
  { id: 'outfit-clearance', kind: 'outfit', name: 'Clearance Red', level: 3, hue: 356, note: 'Seen on every final markdown.' },
  { id: 'decal-flames', kind: 'decal', name: 'Flame Job', level: 4, note: 'Flame licks along the basket.' },
  { id: 'outfit-nightshift', kind: 'outfit', name: 'Night Shift', level: 5, hue: 232, note: 'Stockroom blue with reflective tape.' },
  { id: 'decal-stars', kind: 'decal', name: 'Star Shopper', level: 6, note: 'Gold stars on the flag.' },
  { id: 'outfit-mint', kind: 'outfit', name: 'Mint Condition', level: 7, hue: 160, note: 'Still in the box.' },
  { id: 'decal-bolt', kind: 'decal', name: 'Express Lane', level: 8, note: 'Lightning bolt flag.' },
  { id: 'outfit-royal', kind: 'outfit', name: 'Loyalty Purple', level: 10, hue: 280, note: 'Top-tier member colours.' },
  { id: 'outfit-gold', kind: 'outfit', name: 'Golden Receipt', level: 12, hue: 42, note: 'For shoppers who have seen it all.' },
];
// Receipt stamps are match achievements: cosmetic, shown on the results receipt and the profile card.
export const STAMPS: { id: string; name: string; note: string }[] = [
  { id: 'first-win', name: 'First Place', note: 'Win a Toy Run.' },
  { id: 'last-standing', name: 'Last Standing', note: 'Win Last Shopper Standing.' },
  { id: 'full-cart', name: 'Full Cart', note: 'Finish with 16 bulk in your tagged cart.' },
  { id: 'sticky-fingers', name: 'Sticky Fingers', note: 'Steal 8 boxes in one match.' },
  { id: 'architect', name: 'Architect', note: 'Build 4 pieces in one match.' },
  { id: 'untouchable', name: 'Untouchable', note: 'Finish a Toy Run without being knocked out.' },
  { id: 'bouncer', name: 'Bouncer', note: 'Knock out 3 shoppers in one match.' },
  { id: 'thirty', name: 'Thirty Club', note: 'Bank 30 boxes in one Toy Run.' },
  { id: 'podium', name: 'Podium', note: 'Finish in the top three.' },
  { id: 'flyer', name: 'Frequent Flyer', note: 'Fill the Frequent Flyer card: jump four ramps in one match.' },
  { id: 'settled', name: 'Settled', note: 'Put your rival on the floor and finish above them.' },
  { id: 'champion', name: 'Season Champion', note: 'Win the finale of a season.' },
  { id: 'graduate', name: 'Graduate', note: 'Complete the practice aisle.' },
];

export interface Profile {
  version: number;
  xp: number;
  matches: number; wins: number; bestToyRun: number; bestPlace: number;
  stamps: string[];
  outfit: string; decal: string;
  practiceDone: boolean;
  hat: number; // what they have picked for their head (looks.ts): -1 their own cap
  paper: boolean; // has been given the paper crown
  took: boolean; // and has taken off the last one
  seenHints: string[];
  seasons: number[]; // who won each season so far, by contestant
}
export function defaultProfile(): Profile {
  return { version: 2, xp: 0, matches: 0, wins: 0, bestToyRun: 0, bestPlace: 0, stamps: [], outfit: 'outfit-floor', decal: 'decal-plain', practiceDone: false, seenHints: [], seasons: [], hat: -1, paper: false, took: false };
}
export const XP_PER_LEVEL = 600;
export const levelOf = (xp: number) => 1 + Math.floor(xp / XP_PER_LEVEL);
export const levelProgress = (xp: number) => (xp % XP_PER_LEVEL) / XP_PER_LEVEL;
export const isUnlocked = (p: Profile, u: Unlock) => levelOf(p.xp) >= u.level;

export interface Rewards {
  xp: number;
  lines: { label: string; xp: number }[];
  levelBefore: number; levelAfter: number;
  newStamps: string[]; // stamp ids earned this match for the first time
  newUnlocks: string[]; // unlock ids
  place: number; total: number; won: boolean;
  rival?: Settling; // what it did to the accounts (rivals.ts)
  last?: boolean; // last in an episode: the paper crown
}

// Apply a finished match to the profile and describe what changed.
export function awardMatch(p: Profile, w: World, meId: number): Rewards {
  const me = w.shoppers[meId];
  const lines: { label: string; xp: number }[] = [];
  const add = (label: string, xp: number) => { if (xp > 0) lines.push({ label, xp: Math.round(xp) }); };
  const n = counted(w).length;
  const place = me.place || n;
  const won = place === 1;
  const practice = w.mode === 'practice';
  if (practice) add('Practice aisle complete', p.practiceDone ? 60 : 300);
  else {
    add('Showed up', 100);
    add(`Finished ${ordinal(place)} of ${n}`, Math.max(0, (n - place)) * 22);
    if (won) add(w.mode === 'toyrun' ? 'Won the Toy Run' : 'Last Shopper Standing', 250);
    if (w.mode === 'toyrun') add(`${me.score} boxes banked`, me.score * 6);
    add(`${me.stat.stolen} boxes stolen`, me.stat.stolen * 8);
    add(`${me.stat.kos} knockouts`, me.stat.kos * 30);
    add(`${me.stat.built} pieces built`, me.stat.built * 15);
  }
  const xp = lines.reduce((a, l) => a + l.xp, 0);
  const levelBefore = levelOf(p.xp);
  const earned: string[] = [];
  const stamp = (id: string, ok: boolean) => { if (ok && !p.stamps.includes(id)) { p.stamps.push(id); earned.push(id); } };
  if (practice) stamp('graduate', true);
  else {
    const cart = me.cartId >= 0 ? w.carts[me.cartId] : null;
    const cartBulk = cart && cart.owner === me.id ? cart.items.reduce((a, id) => a + ITEMS[w.items[id].kind].bulk, 0) : 0;
    stamp('first-win', won && w.mode === 'toyrun');
    stamp('last-standing', won && w.mode === 'lss');
    stamp('full-cart', cartBulk >= 16);
    stamp('sticky-fingers', me.stat.stolen >= 8);
    stamp('architect', me.stat.built >= 4);
    stamp('untouchable', w.mode === 'toyrun' && me.stat.falls === 0);
    stamp('bouncer', me.stat.kos >= 3);
    stamp('thirty', w.mode === 'toyrun' && me.score >= 30);
    stamp('podium', place <= 3);
    stamp('flyer', me.flown.length >= T.flyerStamps);
    p.matches++;
    if (won) p.wins++;
    if (w.mode === 'toyrun') p.bestToyRun = Math.max(p.bestToyRun, me.score);
    p.bestPlace = p.bestPlace ? Math.min(p.bestPlace, place) : place;
  }
  if (practice) p.practiceDone = true;
  p.xp += xp;
  const levelAfter = levelOf(p.xp);
  const newUnlocks = UNLOCKS.filter(u => u.level > levelBefore && u.level <= levelAfter).map(u => u.id);
  return { xp, lines, levelBefore, levelAfter, newStamps: earned, newUnlocks, place, total: me.score, won };
}
export function ordinal(n: number) { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }

// ---------- storage ----------
const mem: Record<string, string> = {};
function read(key: string): string | null { try { return window.localStorage.getItem(key); } catch { return mem[key] ?? null; } }
function write(key: string, v: string) { mem[key] = v; try { window.localStorage.setItem(key, v); } catch { /* memory only */ } }

export function loadSettings(): Settings {
  const d = defaultSettings();
  try {
    const raw = read('aisle-riot.settings');
    if (raw) {
      const s = JSON.parse(raw);
      if (s && s.version === d.version) return { ...d, ...s, keys: { ...d.keys, ...s.keys }, pad: { ...d.pad, ...s.pad } };
      if (s && (s.version === 3 || s.version === 4)) {
        const out: Settings = { ...d, ...s, version: d.version, keys: { ...d.keys, ...s.keys }, pad: { ...d.pad, ...s.pad } };
        // v3 → v4: the camera moved over the shoulder; everything carries over except the old wide field of view
        if (s.version === 3) out.fov = d.fov;
        // v4 → v5: controller-first layout. A button the player rebound stays theirs; untouched defaults follow the new layout.
        const sp: Record<string, number> = s.pad || {};
        for (const a of Object.keys(d.pad) as Action[]) {
          const had = sp[a];
          out.pad[a] = had === undefined || had === PAD_V4[a] ? d.pad[a] : had;
        }
        // taunt is new: it gives way if the player already put something on its button or key
        for (const a of Object.keys(out.pad) as Action[]) if (a !== 'taunt' && out.pad[a] === out.pad.taunt) out.pad.taunt = -1;
        const sk: Record<string, string[]> = s.keys || {};
        if (!sk.taunt) for (const a of Object.keys(out.keys) as Action[]) if (a !== 'taunt' && out.keys[a].includes('KeyT')) out.keys.taunt = [];
        return out;
      }
    }
  } catch { /* defaults */ }
  return d;
}
export function saveSettings(s: Settings) { write('aisle-riot.settings', JSON.stringify(s)); }
export function loadProfile(): Profile {
  const d = defaultProfile();
  try { const raw = read('aisle-riot.profile'); if (raw) { const p = JSON.parse(raw); // (the first version had nothing to wear in it: all it had is still good)
    if (p && (p.version === 1 || p.version === d.version)) return { ...d, ...p, version: d.version, hat: hatId(p.hat) }; } } catch { /* defaults */ }
  return d;
}
export function loadMemory(): Memory {
  try { const m = JSON.parse(read('aisle-riot.rivals') ?? ''); if (m && m.version === 1) return { ...freshMemory(), ...m }; } catch { /* nobody remembers a thing */ }
  return freshMemory();
}
/** the season as it stands, and as it stood before the last thing that happened to it (in case this one cannot be read) */
export function loadSeason(): Season | null {
  for (const k of ['aisle-riot.season', 'aisle-riot.season.before']) {
    try { const s = JSON.parse(read(k) ?? '') as Season; if (s?.version === 1 && Array.isArray(s.past) && s.order.every(id => id in EPISODES)) return s; } catch { /* the one before it, then */ }
  }
  return null;
}
export function saveSeason(s: Season) { const was = read('aisle-riot.season'); if (was) write('aisle-riot.season.before', was); write('aisle-riot.season', JSON.stringify(s)); }
/** an episode that was left in the middle (main.ts) */
export const loadTaping = (): string | null => read('aisle-riot.taping');
export function saveTaping(t: string | null) { if (t !== null) { write('aisle-riot.taping', t); return; } delete mem['aisle-riot.taping']; try { window.localStorage.removeItem('aisle-riot.taping'); } catch { /* memory only */ } }
export function saveMemory(m: Memory) { write('aisle-riot.rivals', JSON.stringify(m)); }
export function saveProfile(p: Profile) { write('aisle-riot.profile', JSON.stringify(p)); }

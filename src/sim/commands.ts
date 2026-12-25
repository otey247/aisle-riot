// The door a player's commands come in through. Whatever arrives, from this keyboard or from the other side of the
// internet, a contestant only ever gets a command that a real controller could have sent. Bots do not come this way:
// they think inside the match and write their own.
import type { World } from './world';
import type { Cmd, Shopper, WheelAction } from './state';
import { clamp, wrapAngle } from './util';

/** menu choices one command may carry (a step is a sixtieth of a second: nobody makes a fifth) */
export const MAX_ACTIONS = 4;

/** what may arrive: any of the fields, holding anything */
export type RawCommand = { [K in keyof Cmd]?: unknown };

const num = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && v === v ? clamp(v, lo, hi) : 0);
// a camera looking at the horizon points a long way past the walls, and which way is what counts: the match itself brings
// a build spot within arm's reach and a throw within throwing range
const FAR = 1e5, spot = (v: unknown) => num(v, -FAR, FAR);
const ITEM = new Set(['open', 'build', 'drop', 'toCart', 'toTote']), PLAIN = new Set(['dropGadget', 'reload', 'rot', 'cancel']);

function action(w: World, v: unknown): WheelAction | null {
  if (typeof v !== 'object' || !v) return null;
  const { a, item, v: on } = v as Record<string, unknown>;
  if (typeof a !== 'string') return null;
  if (a === 'hands') return typeof on === 'boolean' ? { a, v: on } : { a };
  if (PLAIN.has(a)) return { a } as WheelAction;
  // (whether they may touch that item is the match's business: here it only has to be one)
  return ITEM.has(a) && Number.isInteger(item) && (item as number) >= 0 && (item as number) < w.items.length ? { a, item } as WheelAction : null;
}

/** The command a contestant gets out of whatever was sent, written into `out`. */
export function cleanCommand(w: World, raw: RawCommand, out: Cmd): Cmd {
  out.mx = num(raw.mx, -1, 1); out.my = num(raw.my, -1, 1);
  out.throttle = num(raw.throttle, -1, 1); out.steer = num(raw.steer, -1, 1);
  const yaw = num(raw.aimYaw, -Infinity, Infinity);
  out.aimYaw = Math.abs(yaw) <= 100 ? yaw : Number.isFinite(yaw) ? wrapAngle(yaw) : 0;
  out.aimX = spot(raw.aimX); out.aimY = spot(raw.aimY);
  out.buildX = spot(raw.buildX); out.buildY = spot(raw.buildY);
  out.sprint = raw.sprint === true; out.interact = raw.interact === true; out.attack = raw.attack === true; out.brace = raw.brace === true;
  out.dodge = raw.dodge === true; out.release = raw.release === true; out.dismantle = raw.dismantle === true; out.taunt = raw.taunt === true;
  // naming the thing to use is how bots do it: a player has to point at it
  out.target = null;
  out.actions.length = 0;
  if (Array.isArray(raw.actions)) for (const v of raw.actions.slice(0, MAX_ACTIONS)) { const a = action(w, v); if (a) out.actions.push(a); }
  return out;
}

/** Hand shopper `id` their player's command for the next step. False when it is no command at all, or there is no such
 *  player to take it: a bot, a stranger, or somebody whose connection has gone. */
export function giveCommand(w: World, id: number, raw: RawCommand): boolean {
  const s = w.shoppers[id];
  if (!s || s.bot || s.away > 0 || s.gone || typeof raw !== 'object' || !raw) return false;
  cleanCommand(w, raw, s.cmd);
  return true;
}

/** Hands off everything, still looking the same way. */
export function letGo(s: Pick<Shopper, 'cmd'>) {
  const c = s.cmd;
  c.mx = c.my = c.throttle = c.steer = 0;
  c.sprint = c.interact = c.attack = c.brace = c.dodge = c.release = c.dismantle = c.taunt = false;
  c.target = null; c.actions.length = 0;
}

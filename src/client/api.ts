// Contracts between the match shell (main.ts), the renderer, the DOM interface and the audio engine.
// main.ts owns the World and the frame loop; the UI and audio only ever read the World.
import type { World } from '../sim/world';
import type { SimEvent, WheelAction } from '../sim/state';
import type { Mode } from '../sim/defs';
import type { Grudge } from '../sim/world';
import type { Settings, Profile, Action, Rewards } from './settings';
import type { Season } from './season';
import type { Memory } from './rivals';
import type { FinaleUi } from './ui/finale';
import type { RoomUi } from './ui/room';
import type { RoomView, Settings as Show } from '../net/talk';
import type { Line } from './net/party';

export interface ViewApi {
  // Sim-space point (x east, y south, z up) → CSS pixels. Returns false when the point is behind the camera.
  project(x: number, y: number, z: number, out: { x: number; y: number }): boolean;
  hudRects: { x0: number; y0: number; x1: number; y1: number }[]; // where the HUD has something to read (CSS pixels): hit words keep off it
  threatened(id: number): boolean; // set by the HUD: this rival has a warning up
  readonly camera: { readonly position: { readonly x: number; readonly y: number; readonly z: number } }; // render space: x east, y up, z south
  camYaw: number; // sim-space yaw the camera looks along (0 = +x east, PI/2 = +y south)
  width: number; height: number; // CSS pixels
}

export interface FrameInfo {
  w: World;
  me: number; // local shopper id
  watch: number; // shopper the camera follows (me unless spectating after elimination)
  view: ViewApi;
  dt: number; // real seconds since the previous frame
  device: 'kbm' | 'pad';
  touch: boolean; // on-screen touch controls are active
  lock: number; // shopper id the local player is locked on (guard held on a controller), or -1
  assist: number; // shopper id aim assist is pulling toward this frame, or -1
  glyph(a: Action): string; // short label for the current binding: 'E', 'LMB', 'SHIFT', 'A', 'RT'
  cinematic: boolean; // flyover / attract camera: hide gameplay HUD, keep captions
  paused: boolean;
  fps: number;
}

/** seat: which of the sixteen the local player is (0 unless said otherwise; the menus always play as contestant 01) */
export interface MatchRequest { mode: Mode; minutes: number; difficulty: 0 | 1 | 2; seat?: number; grudges?: Grudge[]; /** which floor (sim/floor.ts); none: the usual one */ floor?: number; }

export type UiSound = 'hover' | 'click' | 'back' | 'toggle' | 'start' | 'tick' | 'stamp' | 'level' | 'deny';

/** A visit to a room with other people in it, as the screens see it and what they may ask of it (net/party.ts, main.ts). */
export interface RoomHost {
  /** there are rooms to be had where this page came from: without them the game is played alone, and says nothing about it */
  readonly offered: boolean;
  /** the show last asked for with whoever is there (null: any) */
  readonly wanted: Show['mode'] | null;
  readonly line: Line;
  readonly code: string;
  /** how things stand in the room when last heard; whether this player is its host; and the contestant they are next, or -1 */
  readonly view: RoomView | null; readonly host: boolean; readonly seat: number;
  /** what is wrong with the line, if anything is, and the seconds left to get back in once it is down */
  /** it is a match between strangers: nobody's room, with no code to give anybody. When the line-up goes in, milliseconds
   *  from now (0: it does not by itself), and the seconds until a bot takes over from a player who is not there (0: none does) */
  readonly anybody: boolean; readonly starts: number; readonly dozing: number;
  readonly trouble: 'lost' | 'held' | 'patchy' | 'slow' | null; readonly left: number;
  /** the server has been away, and the match goes on when this many more are back */
  readonly waiting: number;
  /** the address that leads into the room */
  readonly link: string;
  play(show: Show['mode'] | null): void; // with whoever is there. null: whichever show is on
  open(): void; // a new room, and into it
  enter(code: string): void;
  sit(seat: number): void;
  ready(on: boolean): void;
  set(s: Show): void; // the host's: what is played
  start(again: boolean): void; // the host's. again: on the same floor as the last one
  lineup(): void; // from the receipt back to the line
  reload(): void; // the page, and back into the same room
  leave(): void;
}

/** The season, as the screens see it and what they may ask of it (season.ts, main.ts). */
export interface SeasonHost {
  readonly now: Season | null; // null: none has been started
  readonly memory: Memory;
  /** the next episode was left in the middle, this many seconds into it */
  readonly taping: { time: number } | null;
  /** what is being played is an episode of it */
  readonly on: boolean;
  begin(skill: 0 | 1 | 2, minutes: 5 | 10): void;
  roll(): void; // the next episode, or on with the one that was left
  rerun(): void; // the last one again
  leave(): void; // in the middle of one: it is kept
  giveUp(): void; // and this is not: it counts as the last place
}

/** The turntable in the locker (gfx/turntable.ts): the picture goes onto this canvas for as long as it is open. */
export interface Wearing { hat: number; /** the jersey's */ hue: number; back: number; parts: number; decal: string }
export interface StandHost {
  open(on: HTMLCanvasElement): void;
  close(): void;
  /** put this on them, or on their cart, and look there (tail: at the cart, from behind). pleased: it is theirs now */
  show(what: Wearing, shot: 'head' | 'body' | 'back' | 'cart' | 'tail', pleased?: boolean): void;
  turn(by: number): void;
}

// Everything the interface may ask of the shell.
export interface UiHost {
  settings: Settings;
  profile: Profile;
  readonly room: RoomHost;
  readonly season: SeasonHost;
  readonly stand: StandHost;
  /** this contestant's model is still on its way, and how much of the models is here, percent; or -1 */
  coming(id: number): number;
  applySettings(): void; // persist settings and push them to renderer / audio / input
  saveProfile(): void;
  startMatch(req: MatchRequest): void; // called from a click or key handler (pointer lock + audio unlock happen inside)
  resume(): void;
  restart(): void;
  quitToMenu(): void;
  sound(id: UiSound): void;
  warn(answer: 'guard' | 'dodge' | 'none', pan: number): void; // somebody is about to hit the player; pan -1 left .. 1 right
  // Rebinding: resolves with the captured code ('KeyE', 'Mouse0') or pad button index, or null if cancelled with Escape.
  captureKey(): Promise<string | null>;
  captureButton(): Promise<number | null>;
  glyphFor(a: Action, device: 'kbm' | 'pad'): string;
  padConnected(): boolean;
  // 'blocked': this page is not allowed to read controllers (an embedded frame without the gamepad permission).
  // Settings should say so in one line instead of offering bindings that cannot work.
  padStatus(): 'ok' | 'none' | 'blocked';
  padGeneric(): boolean; // the connected controller does not report the standard layout: button names are generic
  rumbleTest(): void; // a short pulse at the current strength, for the settings row
}

/** room: anything to do with other people that is not a match being played (ui/room.ts) */
export type Screen = 'boot' | 'title' | 'season' | 'room' | 'play' | 'pause' | 'results';
export type NavKey = 'up' | 'down' | 'left' | 'right' | 'accept' | 'back' | 'tabPrev' | 'tabNext';

export interface Ui {
  readonly screen: Screen;
  readonly finale: FinaleUi; // what is written over the staged ending (driven by finale.ts)
  readonly room: RoomUi; // going into a room, the line-up, and looking on
  // --- shell ---
  showTitle(): void; // main menu over the attract camera
  offerRooms(): void; // it has turned out that there are rooms to be had
  showRoom(page: 'door' | 'going' | 'lineup' | 'watch'): void;
  /** the visit is over: why, in words, over the title */
  showGone(title: string, say: string, again: boolean, anybody?: boolean): void;
  /** something changed in the room (any screen) */
  roomNews(): void;
  showPlay(w: World, me: number): void; // match starts: build per-match HUD state
  showPause(): void;
  hidePause(): void;
  showResults(w: World, me: number, rewards: Rewards): void;
  /** the season: the next episode and the table. fresh: straight from an episode, so the points are still to go on */
  showSeason(fresh: boolean): void;
  nav(k: NavKey): void; // gamepad / keyboard menu navigation
  type(key: string): boolean; // a key as it would be typed: true when the screen that is up wanted it
  main(): void; // the controller's Menu button outside a match: the one thing this screen is for
  // --- per frame (play, pause, results all keep receiving frames) ---
  frame(f: FrameInfo): void;
  event(ev: SimEvent, f: FrameInfo): void; // every sim event, in order, before frame()
  caption(text: string, kind: string): void; // PA line (kind: host | closure | alert | tutorial)
  captionsClear(): void; // the floor's lines are old news once the show has cut away
  toast(text: string): void; // short system line, e.g. 'Controller connected'
  // --- gear wheel (hold Q): radial pick of a box from tote / own cart in reach / own bin in reach ---
  wheelOpen(f: FrameInfo): void;
  wheelMove(dx: number, dy: number): void; // pointer-space delta (kbm) while open
  wheelAim(x: number, y: number): void; // stick direction (pad), magnitude 0..1
  wheelAlt(kind: 'move' | 'drop'): WheelAction | null; // act on the highlighted box without closing
  wheelClose(): WheelAction | null; // commit the highlighted slot's primary action
  readonly wheelIsOpen: boolean;
  // --- hotbar (bottom-right): slot 0 hands, 1 gadget, 2..4 kits in reach ---
  hotbar(slot: number): WheelAction | null; // the action that selects that slot, or null when there is nothing to do
  hotbarCycle(): WheelAction | null; // gamepad: step to the next occupied slot
  hotbarAt(x: number, y: number): number; // touch: slot under a client-space point, or -1
  // --- map overlay ---
  setMap(open: boolean, standings?: boolean): void; // standings: show the full table beside the map (controllers, touch)
  setScores(open: boolean): void;
}

export type ShowSound = 'wipe' | 'slam' | 'roll' | 'place' | 'cannon';

export interface AudioCtl {
  unlock(): void; // call inside a user gesture
  apply(s: Settings): void; // volumes, announcer on/off
  setListener(x: number, y: number, yaw: number): void; // sim space, every frame
  event(ev: SimEvent, w: World, me: number): void; // positional one-shots, stingers, PA voice
  frame(w: World, me: number, dt: number, paused: boolean): void; // loops: cart rattle, skid, crowd bed, music intensity
  music(track: 'menu' | 'match' | 'final' | 'results' | 'off'): void;
  ui(id: UiSound): void;
  warn(answer: 'guard' | 'dodge' | 'none', pan: number): void;
  /** the staged ending: its own sounds, and the end-of-match stinger held back until the podium calls the winner */
  show(id: ShowSound): void;
  holdEnd(on: boolean): void;
  stopAll(): void;
}

export const MODE_INFO: Record<Mode, { name: string; tag: string; rules: string[] }> = {
  toyrun: {
    name: 'Toy Run', tag: 'Most sealed boxes at the buzzer',
    rules: ['Ten minutes on the clock. Sixteen shoppers.', 'Tote, tagged cart and display bin all count.', 'Knocked out? You are back in five seconds.', 'The host calls a show segment every minute. Go and win it.'],
  },
  lss: {
    name: 'Last Shopper Standing', tag: 'One composure bar. No returns.',
    rules: ['Departments close in pairs from 3:00.', 'Closed floors drain composure fast.', 'Show segments pay out in composure.', 'The final red carpet shrinks under the rocket.'],
  },
  practice: {
    name: 'Practice Aisle', tag: 'Three minutes, one rival, every verb',
    rules: ['Sweep a shelf.', 'Unfold a wall.', 'Take your cart back.', 'Jab, tackle and taunt.'],
  },
};

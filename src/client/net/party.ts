// A visit to a room, from the title screen to going home. A connection (online.ts) is one line that is up until it is not;
// a visit outlasts it. When the line goes the place in the room is kept for twenty seconds, and this tries to get back to
// it by itself, for as long as that: nobody should have to know what happened, only how long they have.
//
// A visit starts with a code, or with a wish to play with whoever is there (`play`), and then the server says where.
//
// Nothing is drawn here, and nothing ticks by itself: whoever has a clock calls `step`.
import { T } from '../../sim/defs';
import { SLOW, WHY, readCode, type Look, type RoomView, type Settings, type Why, type Wish } from '../../net/talk';
import { enterRoom, findMatch, roomsAt, newToken, type Listening, type Me, type Online } from './online';
import type { RemoteSession } from './remote';

/** How long it goes on trying when nobody answers at all, milliseconds. The place is then kept for as long as the server is
 *  away: it may be that which has fallen over, and it takes everything up again where it was when it is back. */
const AWAY = 150_000;
/** What has become of the visit when it is over: what the room said, that it could not be found, or that it was us. */
export type End = Why | 'late' | 'unreached' | 'left' | 'busy' | 'enough';
const SAY: Record<'late' | 'unreached' | 'left' | 'busy' | 'enough', string> = {
  late: 'You were gone for more than twenty seconds, and the show went on without you.',
  unreached: 'The room could not be reached. Look at your connection, and try again.',
  left: '',
  busy: 'Every store the server has is open. Try again in a minute.',
  enough: 'You have been in and out a good deal just now. Try again in a minute.',
};

export interface Company {
  /** How things stand in the room, every time something in it changes. back: the line has just come up, and there may have
   *  been a match, or no longer be one, since anything was last heard. (If there is one, `match` is next.) */
  room(v: RoomView, back: boolean): void;
  /** Play this, in place of any match there was before. `same`: it is the one that was on when the line went. */
  match(s: RemoteSession, v: RoomView, same: boolean): void;
  /** the visit is over, and why, in words for the player */
  over(why: End, say: string): void;
}

/** off: not in a room. going: on the way into one. in: there. lost: the line is down, and the place is kept */
export type Line = 'off' | 'going' | 'in' | 'lost';

/** how long the place is kept (the room's own GRACE), and how long a first try may take, milliseconds */
const KEPT = T.disconnectGrace * 1000, FIRST = 9000;
/** a try that has not come to anything by now will not, and how long to wait before the next */
const TRY = 4000, AGAIN = 700, LATER = 1000;
/** Tries that come to nothing before it only asks whether there is anybody there. A browser holds back a page whose
 *  WebSockets keep failing, after a dozen of them for as long as five seconds at a time: by then a server that is back may
 *  have waited long enough. It does not do that to an ordinary question */
const MISSES = 2;
/** A line this quiet is taken to be down: in a match something comes thirty times a second, between them every four seconds */
const QUIET_MATCH = 3500, QUIET = 10000;
/** and one this quiet in a match is said to be patchy */
const PATCHY = 700;
/** rooms it lets itself be sent to before it gives up: one may have filled up on the way there */
const SENT = 4;
/** `step` has not been called for this long: the page was asleep, and it is too early to say what it has missed */
const SLEPT = 2000;

export class Party {
  line: Line = 'off'; code = '';
  /** how things stood in the room when last heard */
  view: RoomView | null = null;
  online: Online | null = null;
  private me!: Me; private since = 0; private tried = 0; private next = 0; private trying = false; private misses = 0; private slow = false;
  /** when somebody first answered after the line went, whatever came of it: never, so far */
  private reached = Infinity; private told: RemoteSession | null = null;
  /** what is played, if it was not a room we were after but a match, the rooms that had none left, and who we are in one */
  private wish: Wish | null = null; private as: (code: string) => Me = () => this.me; private asked = 0;
  /** when a bot takes over, because nobody is at the controls here (0: somebody is) */
  private asleep = 0;
  private last = 0; private woke = 0; private run = -1; private seed = -1; private who = -1;

  constructor(private readonly on: Company, private readonly now = () => performance.now(), private readonly enter: (code: string, me: Me, on: Listening) => Online = enterRoom,
    private readonly there: (say: (yes: boolean) => void) => void = say => void roomsAt().then(v => say(v !== null)),
    private readonly find: (w: Wish) => Promise<{ code: string } | 'none' | 'enough'> = findMatch) {}

  /** it is a match between strangers, or on the way to be one */
  get anybody() { return this.view ? this.view.anybody : !!this.wish; }

  /** the contestant this player is in the next match, or -1: looking on */
  get seat() { return this.mine?.seat ?? -1; }
  get mine() { return this.view?.people.find(p => p.id === this.view!.you) ?? null; }
  get host() { return !!this.view && this.view.host === this.view.you; }
  /** seconds left to get back in, while the line is down */
  get left() { return this.line === 'lost' ? Math.max(0, (KEPT - (this.now() - this.since)) / 1000) : 0; }
  /** seconds until a bot takes over from somebody who is not there, if one is about to */
  get dozing() { return this.line === 'in' && this.asleep ? Math.max(0, (this.asleep - this.now()) / 1000) : 0; }
  /** milliseconds until the line-up goes in by itself, or 0: it does not */
  get starts() { return this.line === 'in' && this.view?.starts ? Math.max(1, this.view.starts - (this.now() - this.viewed)) : 0; }
  private viewed = 0;
  /** What is to be said about the line, when anything is: lost, patchy (nothing has come in for a moment, in a match), slow.
   *  Or held, which has nothing to do with this line: the server has been away, and the match waits for the others. */
  get trouble(): 'lost' | 'held' | 'patchy' | 'slow' | null {
    if (this.line === 'lost') return 'lost';
    if (this.line !== 'in' || !this.online) return null;
    if (this.waiting) return 'held';
    if (this.view?.playing && this.now() - Math.max(this.online.heard, this.woke) > PATCHY) return 'patchy';
    this.slow = this.online.trip > (this.slow ? SLOW * 0.8 : SLOW);
    return this.slow ? 'slow' : null;
  }

  /** how many others the match is waiting for, after the server has been away */
  get waiting() { return this.line === 'in' && this.view?.playing ? this.view.waiting : 0; }

  /** Go wherever there is a match for whoever comes along. `as`: who we are in the room with that code */
  play(mode: Wish['mode'], as: (code: string) => Me) {
    this.stop();
    this.code = ''; this.wish = { mode, avoid: [] }; this.as = as; this.line = 'going'; this.since = this.now(); this.view = null; this.run = -1; this.trying = true;
    this.seek();
  }
  private seek() {
    const n = ++this.asked, w = this.wish!; this.code = ''; this.tried = this.now();
    void this.find(w).then(r => {
      if (n !== this.asked || this.line !== 'going' || w !== this.wish) return;
      if (typeof r === 'string') { const k = r === 'none' ? 'busy' : r; this.end(k, SAY[k]); return; }
      this.code = r.code; this.me = this.as(r.code); this.try();
    });
  }
  /** Go into a room. The code may be typed any old way. */
  go(code: string, me: Me) {
    this.stop(); this.wish = null;
    this.code = readCode(code) ?? code; this.me = me; this.line = 'going'; this.since = this.now(); this.view = null; this.run = -1;
    this.try();
  }
  /** Go home. The place is given up. */
  leave() { if (this.line === 'off') return; const o = this.online; this.report(); this.line = 'off'; this.online = null; this.view = null; o?.leave(); this.on.over('left', SAY.left); }
  /** (what the room is told next time, if the line should go) */
  remember(l: Partial<Me>) { if (this.me) this.me = { ...this.me, ...l }; }
  sit(seat: number) { this.remember({ seat }); this.online?.sit(seat); }
  wear(l: Look) { this.remember(l); this.online?.wear(l); }
  ready(on: boolean) { this.online?.ready(on); }
  set(s: Settings) { this.online?.set(s); }
  start(again: boolean) { this.online?.start(again); }

  /** once to a match: when it is over on this page, or left */
  private report() { const s = this.online?.session; if (!s || s.me < 0 || s === this.told || this.line !== 'in') return; this.told = s; this.online!.report(s.report); }

  private stop() { this.asked++; this.asleep = 0; this.online?.drop(); this.online = null; this.line = 'off'; this.trying = false; }
  private end(why: End, say: string) { this.stop(); this.on.over(why, say); }

  private try() {
    this.trying = true; const t = this.tried = this.now();
    this.online?.drop();
    if (this.line !== 'lost' || this.misses < MISSES) { this.dial(); return; }
    this.there(yes => { if (!this.trying || this.tried !== t || this.line !== 'lost') return; if (yes) this.dial(); else this.miss(); });
  }
  private miss() { this.misses++; this.trying = false; this.next = this.now() + (this.left > 0 || this.line === 'going' ? AGAIN : LATER); }
  private dial() {
    // (one that has been let go of may still have something to say)
    const mine = () => this.online === o;
    const o: Online = this.enter(this.code, this.me, {
      up: () => { if (mine()) this.reached = Math.min(this.reached, this.now()); },
      room: v => { if (!mine()) return; const back = this.line !== 'in'; this.view = v; this.viewed = this.now(); this.line = 'in'; this.trying = false; const s = this.mine?.seat ?? -1; if (s >= 0) this.remember({ seat: s }); this.on.room(v, back); },
      match: s => {
        if (!mine() || !this.view) return;
        const same = s.mirror.run === this.run && s.w.opts.seed === this.seed && s.me === this.who;
        this.run = s.mirror.run; this.seed = s.w.opts.seed; this.who = s.me; this.on.match(s, this.view, same);
      },
      idle: secs => { if (mine()) this.asleep = secs ? this.now() + secs * 1000 : 0; },
      over: (why, say) => {
        if (!mine() || why === 'left') return;
        // (it filled up, or closed, while we were on our way to it)
        if (this.wish && this.line === 'going' && (why === 'full' || why === 'none') && this.wish.avoid.length < SENT) { this.wish.avoid.push(this.code); this.online = null; this.since = Math.max(this.since, this.now() - FIRST / 2); this.seek(); return; }
        if (why !== 'lost' && why !== 'silent') { this.end(why, say || WHY[why]); return; }
        if (this.line === 'in') this.lose(); else this.miss();
      },
    });
    this.online = o;
  }
  private lose() { this.line = 'lost'; this.asleep = 0; this.reached = Infinity; this.misses = 0; this.since = this.now(); this.trying = false; this.next = this.since + 150; if (this.view) this.on.room(this.view, false); }

  /** Whatever is due. To be called a few times a second. */
  step() {
    const t = this.now();
    if (t - this.last > SLEPT) this.woke = t;
    this.last = t;
    if (this.line === 'off') return;
    if (this.line === 'in') {
      if (t - Math.max(this.online!.heard, this.woke) > (this.view?.playing ? QUIET_MATCH : QUIET)) { this.online!.drop(); this.lose(); }
      else if (this.online!.session?.w.ms.phase === 'ended') this.report();
      return;
    }
    // (a server that has been away keeps everybody's place from when it is back)
    const met = this.reached < Infinity;
    if (this.line === 'going' ? t - this.since > FIRST : met ? t - this.since > KEPT && t - this.reached > KEPT / 2 : t - this.since > AWAY) { const k = this.line === 'going' || !met ? 'unreached' : 'late'; this.end(k, SAY[k]); return; }
    if (!this.code) return; // (it has not been said where to yet)
    if (this.trying && t - this.tried > TRY) { this.misses++; this.try(); } else if (!this.trying && t >= this.next) this.try();
  }
}

// ---------- who we are ----------
// The room knows a player by something only their browser knows, and gives them their place back for it. Each window is
// somebody of its own, so that two of them can play each other on one computer; a window that has gone (closed by mistake,
// or by a phone that wanted the memory) leaves what it knew to the next one that comes into the same room.
interface Known { code: string; token: string; at: number }
const HERE = 'aisle-riot.seat', LEFT = 'aisle-riot.seats', KID = 'aisle-riot.kid';
const read = (s: () => Storage, k: string): any => { try { return JSON.parse(s().getItem(k) ?? 'null'); } catch { return null; } };
const write = (s: () => Storage, k: string, v: unknown) => { try { if (v === null) s().removeItem(k); else s().setItem(k, JSON.stringify(v)); } catch { /* then it is only for as long as the page is open */ } };
const tab = () => sessionStorage, all = () => localStorage;
/** a window that has not been heard of for this long has gone, and is forgotten after this long, milliseconds */
const GONE = 5000, FORGET = 10 * 60 * 1000;

/** What to tell the room we are: whoever we were in it before, if we were. */
export function tokenFor(code: string): string {
  const here = read(tab, HERE) as Known | null; if (here?.code === code && here.token) return here.token;
  const old = read(all, LEFT) as Known | null, ago = Date.now() - (old?.at ?? 0);
  const token = old?.code === code && old.token && ago > GONE && ago < FORGET ? old.token : newToken();
  write(tab, HERE, { code, token, at: 0 }); return token;
}
/** Still here: to be said every couple of seconds. */
export function beat(code: string) { const here = read(tab, HERE) as Known | null; if (here?.code === code) write(all, LEFT, { ...here, at: Date.now() }); }
export function forget() { write(tab, HERE, null); write(all, LEFT, null); }
/** the contestant somebody was last time */
export const lastKid = (): number => { const k = read(all, KID); return Number.isInteger(k) && k >= 0 && k < 16 ? k : 0; };
export const keepKid = (seat: number) => { if (seat >= 0) write(all, KID, seat); };

/** the code in the address of this page, if there is one: https://somewhere/#K7FQX */
export const codeInLink = (hash = location.hash) => readCode(hash.replace(/^#/, ''));
/** the address that leads into a room */
export const linkTo = (code: string) => `${location.href.replace(/#.*$/, '').replace(/index\.html$/, '')}#${code}`;

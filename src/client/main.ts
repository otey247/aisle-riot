// Aisle Riot — match shell. Owns the frame loop, the camera direction and every hand-off between the match (session.ts),
// renderer, interface and audio.
import { rampSites } from '../sim/ramps';
import { another } from '../sim/floor';
import type { Night } from './gfx/textures';
import type { MatchOpts, World } from '../sim/world';
import { heardBy } from '../sim/announce';
import { letGo } from '../sim/commands';
import { SKILL, initBot } from '../sim/bots';
import { Commentary } from './commentary';
import { padFeel } from './padfeel';
import { TICK, CONTESTANTS, T } from '../sim/defs';
import { knockout } from '../sim/shopper';
import { emptyCmd, SimEvent } from '../sim/state';
import { clamp, wrapAngle } from '../sim/util';
import { LocalSession, goOn, localMatch, demoMatch, matchOpts, type Session, type Watcher } from './session';
import { View } from './gfx/view';
import { stepDown } from './gfx/quality';
import { Input } from './input';
import { createAudio } from './audio';
import { assets } from './assets';
import { createUi } from './ui/index';
import { skipAhead, SKIP_FRAME } from './ui/skip';
import type { FrameInfo, MatchRequest, RoomHost, SeasonHost, UiHost, Ui, AudioCtl } from './api';
import { loadSettings, saveSettings, loadProfile, saveProfile, loadMemory, saveMemory, loadSeason, saveSeason, loadTaping, saveTaping, awardMatch, UNLOCKS, type Rewards, Action, Settings, Profile } from './settings';
import { Ledger, grudges, lastSeason, remember, say as grievance, type Memory } from './rivals';
import { EPISODES, LAST, episodeOpts, headStart, newSeason, next, over, placesOf, rerun, shown, table, walkedOut, type Season } from './season';
import { DRESS, PAPER, cameLast, dress, hatOn, wearing } from './looks';
import { pack, unpack } from './pack';
import { putAway, type KeptMatch } from '../sim/keep';
import { Recorder } from './replay';
import { OUTSIDE } from '../net/table';
import { Finale } from './finale';
import { Lineup } from './lineup';
import { openRoom, roomsAt } from './net/online';
import { VERSION } from '../net/version';
import { Party, beat, codeInLink, forget, keepKid, lastKid, linkTo, tokenFor, type End } from './net/party';

declare const DEV: boolean;

/** lineup: waiting with other people for a match to start. watch: looking on at one that they are in */
type State = 'title' | 'lineup' | 'watch' | 'play' | 'ending' | 'results';

/** The game, started: prepared resolves once the view can draw the title (View.prepare); progress is how far that has got, 0..1. */
interface Booted { prepared: Promise<void>; progress(): number }

function boot(): Booted {
  const app = document.getElementById('app')!;
  const stage = document.createElement('div'); stage.style.cssText = 'position:absolute;inset:0;';
  const uiRoot = document.createElement('div'); uiRoot.style.cssText = 'position:absolute;inset:0;';
  app.append(stage, uiRoot);

  const settings: Settings = loadSettings();
  const profile: Profile = loadProfile(), memory = loadMemory();
  let season = loadSeason();
  // (with other people everybody wears their contestant's own colours: it is how sixteen of them are told apart, and
  // contestant 01 may well be somebody else)
  const OWN_HUE = CONTESTANTS[0].hue; let company = false;
  const applyOutfit = () => { const u = company ? undefined : UNLOCKS.find(o => o.id === profile.outfit); CONTESTANTS[0].hue = u?.hue ?? OWN_HUE; };
  /** everybody puts on what they come in. (Not while anybody is looking: at the start of a show, or in the locker) */
  const getDressed = () => dress(profile, memory, season, company ? others() : null);
  /** the people in the room, as whoever they are in the match that is on, or will be in the next one */
  const others = () => { const v = party.view; return (v?.people ?? []).map(p => ({ ...p, seat: v!.playing ? p.playing : p.seat })); };
  applyOutfit(); getDressed();

  let view: View;
  try { view = new View(stage, settings); }
  catch (e) {
    app.innerHTML = '<div style="position:absolute;inset:0;display:grid;place-items:center;text-align:center;font:600 20px \'Barlow Condensed\',sans-serif;letter-spacing:.04em"><div><div style="font:400 64px Anton,sans-serif">AISLE RIOT</div><p>This device could not start WebGL, which the game needs to draw the store.</p></div></div>';
    return { prepared: Promise.resolve(), progress: () => 1 };
  }
  const input = new Input(view.renderer.domElement, settings);
  const audio: AudioCtl = createAudio(settings);

  let state: State = 'title';
  let session: Session; // the match on the screen, whoever it is played with; w and me are its own (join)
  let w: World;
  let me = 0;
  let watch = 0;
  /** Whom the picture follows: them, from when it is known where they are. (Among strangers the server only says once somebody
   *  is being followed: net/veil.ts) */
  let eye = 0;
  let paused = false; // the pause menu is up. A match with other people in it goes on behind it (stopped)
  const stopped = () => paused && session.alone;
  let redraw = false; // the window changed size: the canvas went blank with it, so this frame is drawn whatever is being held
  let ffT = -1; // Last Shopper fast-forward: seconds since its time-lapse picture was last drawn, or -1 while it is not running
  let hitFreeze = 0; // hit-stop: seconds the sim and the animation still have to wait after a hit on or by the player
  const HIT_STOP_MAX = 0.14; // the tiers ask for 45 ms (light) to 130 ms (knockout): see gfx/impact.ts
  let lastReq: MatchRequest = { mode: 'toyrun', minutes: settings.minutes, difficulty: settings.difficulty };
  let endT = 0;
  let introCut = false;
  let attractT = 0, attractId = 0;
  // The contestants' models are 24 MB. Until theirs is here somebody has a simple body in its place, and that is not to be
  // seen: the title has an empty store till then, nobody is in the line-up before they can be, and a match of one's own
  // stays at its opening shot. For as long as more of them keeps coming: not when nothing has for CAST_STALL seconds, and
  // no match for longer than CAST_MATCH in all
  const CAST_STALL = 20, CAST_MATCH = 75;
  let castIdle = 0, castOpen = 0, castOver = false, castGot = -1, castLast = 0, castSaid = 0, castPct = -1, empty = false;
  // 'auto' starts where gfx/quality.ts autoStartQuality puts it (software rasterizer: low, touch: medium, else high);
  // the watchdog below can only step down from there
  let quality = view.quality;
  let slow = 0, warm = 0, fpsAvg = 60;
  let heard = false; // the match has had what the controls asked for: what is only pressed is let go of
  const latch: Partial<Record<Action, boolean>> = {};
  let holdLatch = false, holdSeenAct = false, sprintLatch = false;
  // controller: L3 toggles sprint, guard locks on, a right-stick flick changes target
  let padSprint = false, restT = 0;
  let lockId = -1, lockBlind = 0, flickReady = true, skipPause = false;
  let wheelOpen = false, mapOpen = false;
  const wish = emptyCmd(); // what the controls are asking for this frame
  const mv = { x: 0, y: 0 }, lk = { x: 0, y: 0 };

  // ---------- other people ----------
  let offered = false, opening = 0; // there are rooms where this page came from; the last time one was asked for
  let wanted: RoomHost['wanted'] = null; // (what they last asked to play with whoever is there)
  let mine = false, again = false, known = 0, coming = 0; // the room was opened by us just now; a rematch as soon as there can be one; the match that is on its way in
  function enter(code: string) {
    company = true; applyOutfit();
    party.go(code, { token: tokenFor(code), seat: lastKid(), ...wearing(profile, memory, season) });
    // (the door says so itself, and has the code still in it if there turns out to be no such room)
    if (ui.room.page !== 'door') ui.showRoom('going');
  }
  const room: RoomHost = {
    get offered() { return offered; }, get wanted() { return wanted; }, get line() { return party.line; }, get code() { return party.code; }, get view() { return party.view; }, get host() { return party.host; }, get seat() { return party.seat; },
    get trouble() { return party.trouble; }, get left() { return party.left; }, get anybody() { return party.anybody; }, get starts() { return party.starts; }, get dozing() { return party.dozing; }, get waiting() { return party.waiting; }, get link() { return linkTo(party.code); },
    play(show) {
      audio.unlock(); opening++; mine = false; wanted = show; company = true; applyOutfit();
      party.play(show, code => ({ token: tokenFor(code), seat: lastKid(), ...wearing(profile, memory, season) })); ui.showRoom('going');
    },
    open() {
      audio.unlock(); const n = ++opening; party.code = ''; ui.showRoom('going');
      void openRoom().then(r => {
        if (n !== opening) return;
        if (typeof r !== 'string') { mine = true; enter(r.code); }
        else if (r === 'enough') ui.showGone('THAT IS A LOT OF ROOMS', 'You have opened several in a row. Go back into one of those, or wait a minute for another.', false);
        else ui.showGone('NO ROOM TO BE HAD', 'The server could not open a room just now. Try again in a minute.', false);
      });
    },
    enter(code) { audio.unlock(); opening++; mine = false; enter(code); },
    sit(seat) { party.sit(seat); }, ready(on) { party.ready(on); }, set(s) { party.set(s); },
    // (the server is a few seconds behind the ending: what is still in the air comes down first)
    start(same) { audio.unlock(); if (party.view?.playing) again = same; else party.start(same); },
    lineup() { toLineup(); },
    reload() { try { history.replaceState(null, '', '#' + party.code); } catch { /* then it is only the page */ } location.reload(); },
    leave() { opening++; if (party.line === 'off') toTitle(); else party.leave(); },
  };
  const GONE: Record<End, string> = {
    old: 'THERE IS A NEW VERSION', none: 'NO SUCH ROOM', full: 'THE LINE IS FULL', elsewhere: 'YOU ARE IN ANOTHER WINDOW', closed: 'THE ROOM HAS CLOSED', silent: 'THE LINE WENT QUIET', rubbish: 'SOMETHING GOT GARBLED',
    broken: 'THE ROOM BROKE', restart: 'THE SERVER IS RESTARTING', late: 'THE SHOW WENT ON', unreached: 'NOBODY PICKED UP', left: '', tries: 'TOO MANY GUESSES', idle: 'A BOT HAS YOUR CART', busy: 'THE STORES ARE FULL', enough: 'CATCH YOUR BREATH',
  };
  const party = new Party({
    room(v, back) {
      keepKid(party.seat);
      if (back) {
        try { history.replaceState(null, '', '#' + v.code); } catch { /* an address that cannot be written on */ }
        if (mine) { mine = false; party.set({ mode: 'toyrun', minutes: settings.minutes === 5 ? 5 : 10, difficulty: settings.difficulty, mixed: settings.mixed }); }
        // nothing on: to the line. (With a match on, it comes next: `match`.) Somebody at an ending, or reading their receipt, is left to it
        const missed = (state === 'play' || state === 'watch') && w.ms.phase !== 'ended';
        if (!v.playing && (state === 'title' || missed)) { toLineup(); if (missed) ui.toast('The show ended while you were away'); }
        // (gone for so long that the room had forgotten them: they are somebody new in it)
        else if (v.playing && state === 'play' && v.you !== known) ui.toast('The show went on without you. You are in the line for the next one');
      }
      known = v.you; if (state === 'lineup' || state === 'watch' || state === 'play') getDressed();
      if (again && !v.playing) { again = false; if (party.host) party.start(true); }
      ui.roomNews();
    },
    match(s, v, same) {
      // (the line went and came back over the ending: that is this page's own by now, and is not played twice)
      if (same && (state === 'ending' || state === 'results')) return;
      again = false; const n = ++coming, over = s.w.ms.phase === 'ended', late = same || s.w.ms.phase !== 'intro';
      // (and somebody who walks in on the sweeping up has a place in the line, and nothing to see)
      if (over && s.me < 0) { if (state !== 'lineup') toLineup(); return; }
      const go = () => { if (n !== coming) return; if (s.me >= 0) startMatch({ ...v.settings, difficulty: v.settings.difficulty as 0 | 1 | 2, seat: s.me }, s, late); else startWatch(s); };
      if (late) { go(); if (s.me >= 0 && !over) ui.toast(same || !v.anybody ? 'Back in the show' : `You are ${CONTESTANTS[s.me].name}. A bot has kept the cart warm`); } else ui.finale.pass(go);
    },
    over(why, say) {
      coming++; again = mine = company = false; applyOutfit();
      try { history.replaceState(null, '', location.pathname + location.search); } catch { /* as above */ }
      if (why === 'left') { forget(); toTitle(); return; }
      if (state === 'ending' || state === 'results') { ui.toast(say); ui.roomNews(); return; } // (the ending is this page's own, and so is the receipt)
      const waiting = why === 'late' && state === 'lineup'; // (there was no show to go on without them)
      if (state !== 'title') toTitle();
      // two builds that do not go together: is it this page that is behind, or the room? A room plays the match it was opened with to its end
      if (why === 'old') { const n = coming; void roomsAt().then(v => { if (n !== coming || party.line !== 'off') return; if (v === VERSION) ui.showGone('THAT ROOM IS A VERSION BEHIND', 'It was opened before the game was last updated, and will close by itself. Open a new one, and send the others its link.', false); else ui.showGone(GONE.old, say, false); }); return; }
      ui.showGone(waiting ? 'YOUR PLACE HAS GONE' : GONE[why], waiting ? 'You were gone for more than twenty seconds. The room may well still be there.' : say, why !== 'none' && why !== 'tries' && why !== 'closed' && why !== 'broken' && why !== 'restart' && why !== 'busy' && why !== 'enough', party.anybody);
    },
  });
  // (not by the frame: a page that nobody is looking at draws none, and has a place to keep all the same)
  let beaten = 0; setInterval(() => { party.step(); const t = performance.now(); if (party.line === 'in' && t - beaten > 1900) { beaten = t; beat(party.code); } }, 250);

  const host: UiHost = {
    settings, profile, room, get season() { return seasonHost; },
    stand: { open: c => view.turntable.open(c), close: () => { if (view.turntable.on) view.turntable.close(); }, show: (what, shot, pleased) => view.turntable.show(what, shot, pleased), turn: by => view.turntable.turn(by) },
    coming: id => (view.actors?.absent(id) ? castPct : -1),
    applySettings() {
      saveSettings(settings);
      audio.apply(settings);
      const want = settings.quality === 'auto' ? quality : settings.quality;
      if (want !== view.quality) { quality = want; view.setQuality(want); }
      applyOutfit();
    },
    saveProfile() { saveProfile(profile); applyOutfit(); if (state !== 'play') getDressed(); },
    startMatch(req) { audio.unlock(); startMatch(req); },
    resume() { resume(); },
    restart() { audio.unlock(); startMatch(lastReq); },
    quitToMenu() { room.leave(); },
    sound(id) { audio.ui(id); },
    warn(answer, pan) { audio.warn(answer, pan); input.rumble(answer === 'dodge' ? 0.25 : 0, 0.35, answer === 'dodge' ? 90 : 45); },
    captureKey: () => input.captureKey(),
    captureButton: () => input.captureButton(),
    glyphFor: (a, d) => input.glyph(a, d),
    padConnected: () => input.padConnected(),
    padStatus: () => input.padStatus(),
    padGeneric: () => input.padIsGeneric(),
    rumbleTest: () => { const d = input.device; input.device = 'pad'; input.rumble(0.7, 0.7, 220); input.device = d; },
  };
  const ui: Ui = createUi(uiRoot, host);
  const commentary = new Commentary();
  // the tape of the match and the show that is made of it (finale.ts). `kept` is what the buzzer's tick said that has
  // to wait for the podium: the PA's winner call and the end stinger
  const tape = new Recorder(), kept: SimEvent[] = [];
  commentary.onLine = (text, kind) => ui.caption(text, kind);

  const frameInfo: FrameInfo = {
    w: null as unknown as World, me: 0, watch: 0, view, dt: 0, device: 'kbm', touch: false, lock: -1, assist: -1,
    glyph: (a) => input.glyph(a), cinematic: true, paused: false, fps: 60,
  };

  const finale = new Finale({
    view, ui: ui.finale, audio, commentary,
    key: () => (input.touch ? 'TAP' : input.device === 'pad' ? 'A' : 'ENTER'),
    calm: () => settings.reduceMotion,
    reveal() { audio.holdEnd(false); for (const ev of kept) say(ev, true); kept.length = 0; },
    buzz: (s, k, ms) => buzz(s, k, ms),
    finish: () => finish(),
    hush: () => ui.captionsClear(),
  });
  const lineup = new Lineup(view, () => settings.reduceMotion);
  ui.room.onLook = (at, wide) => lineup.look(at, wide);
  ui.room.onRoom = (left, foot) => lineup.room(left, foot);
  ui.room.onFollow = dir => { if (state === 'watch') nextAlive(dir); };

  // ---------- flow ----------
  function join(s: Session) { session = s; w = s.w; me = s.me; view.live = !s.alone; }
  function attract() {
    join(demoMatch(view.floor)); watch = 0; getDressed();
    view.setWorld(w, -1, profile);
    // start mid-action so the store is already busy behind the menu
    session.run(60 * 14, {});
    view.interp.reset(w);
    view.orbit.x = 42; view.orbit.y = 42; view.orbit.z = 1.1; view.orbit.r = 6.5; view.orbit.h = 2.5; view.orbit.speed = 0.06; view.orbit.fov = 54; view.orbit.collide = true;
    view.setMode('orbit');
    attractT = 0; attractId = 3; empty = false; { const t = w.shoppers[3]; view.orbit.x = t.x; view.orbit.y = t.y; }
  }
  /** off the floor, for a screen of some kind */
  function offAir(to: State) {
    state = to; paused = false; onAir = false; finale.stop(); lineup.close(); kept.length = 0; ffT = -1;
    if (wheelOpen) { ui.wheelClose(); wheelOpen = false; }
    input.gameplay = false; input.exitLock(); input.clear();
    audio.stopAll();
  }
  function toTitle() {
    offAir('title'); audio.music('menu');
    attract();
    ui.showTitle();
  }
  /** The line at the doors, before the next match in a room. (The store behind it is one that nobody is playing in.) */
  function toLineup() {
    offAir('lineup'); audio.music('menu');
    join(demoMatch(view.floor)); watch = 0; getDressed();
    view.setWorld(w, -1, profile);
    lineup.open(w, Math.max(0, party.seat));
    ui.showRoom('lineup'); lineup.show(ui.room.stands());
  }
  /** Looking on at a match that other people are in, the way it is seen behind the title. */
  function startWatch(s: Session) {
    offAir('watch'); audio.music('match');
    join(s); watch = Math.max(0, party.view?.people.find(p => p.playing >= 0)?.playing ?? 0); attractT = 0; skipAhead.reset(false); getDressed();
    view.setWorld(w, -1, profile); commentary.reset(w, -1); tape.reset(-1);
    const t = w.shoppers[watch]; view.orbit.x = t.x; view.orbit.y = t.y; view.orbit.z = 1.1; view.orbit.r = 6.5; view.orbit.h = 2.5; view.orbit.speed = 0.06; view.orbit.fov = 54; view.orbit.collide = true;
    view.setMode('orbit');
    ui.showRoom('watch');
  }
  /** late: it is on already, and there is no time for introductions */
  function startMatch(req: MatchRequest, match = localMatch({ ...req, grudges: req.mode === 'practice' ? undefined : grudges(memory, req.seat ?? 0), floor: req.floor ?? (settings.mixed && req.mode !== 'practice' ? another(view.floor, (Math.random() * 1e6) | 0) : 0) }), late = false, night: Night | null = null) {
    view.night(night); lastReq = req; finale.stop(); lineup.close(); kept.length = 0;
    join(match);
    watch = me; paused = false; endT = 0; introCut = false; skipAhead.reset(session.alone); ffT = -1;
    holdLatch = false; sprintLatch = false; wheelOpen = false; mapOpen = false;
    padSprint = false; lockId = -1; lockBlind = 0; view.lockId = -1; view.assistId = -1; input.assistSlow = 1;
    getDressed(); view.setWorld(w, me, profile); commentary.reset(w, me); tape.reset(me);
    ledger = new Ledger(me); onAir = false; earned = null; settle = 0; since = 0; foe = session.alone ? w.opts.grudges?.find(g => g.keep && g.b === me)?.a ?? -1 : -1; met = foe >= 0 && !late ? 0 : 2; titled = late ? 2 : 0;
    const s = w.shoppers[me];
    view.snapBehind(s.yaw);
    // flyover: start high over the Demo Court, then swoop to the contestant door
    view.orbit.x = 42; view.orbit.y = 42; view.orbit.z = 2.4; view.orbit.r = 27; view.orbit.h = 8.3; view.orbit.speed = 0.2; view.orbit.fov = 52; view.orbit.collide = false;
    view.orbit.a = Math.atan2(s.y - 42, s.x - 42) + 2.1;
    view.setMode('orbit');
    if (late) { introCut = true; view.setMode('chase', 0); }
    state = 'play';
    input.gameplay = true; input.clear(); input.requestLock();
    audio.stopAll(); audio.music('match');
    ui.showPlay(w, me);
    if (typeof DEV !== 'undefined' && DEV && (window as any).__game?.robot) (window as any).__game.autopilot();
  }
  function pause() {
    if (state !== 'play' || paused) return;
    paused = true; input.gameplay = false; input.exitLock(); input.clear();
    if (wheelOpen) { ui.wheelClose(); wheelOpen = false; }
    ui.showPause();
  }
  function resume() {
    if (!paused) return;
    paused = false; input.gameplay = true; input.clear(); input.requestLock();
    ui.hidePause();
  }
  // ---------- whoever remembers the player from last time ----------
  let ledger = new Ledger(0), foe = -1, met = 0; // met: 0 not introduced yet, 1 on the screen, 2 done
  let titled = 0; // the episode's own card, the same way
  /** first of all: which episode it is, and what is different tonight */
  function title(t: number) {
    const e = onAir && season ? next(season) : null;
    if (titled === 0 && t > 0.75) { titled = e ? 1 : 2; if (e && season) { ui.finale.open(); ui.finale.plate({ kick: season.past.length === LAST ? 'THE FINALE' : `EPISODE ${season.past.length + 1}`, title: season.past.length === LAST ? 'WINNER TAKES THE SEASON' : e.name.toUpperCase(), sub: e.card }); } }
    else if (titled === 1 && t > 4.3) { titled = 2; if (met !== 1) ui.finale.close(); }
  }
  /** before the horn: the camera finds them, and a card says what it is about */
  function introduce(t: number) {
    if (met === 0 && t > (titled === 1 ? 3 : 2.3)) {
      met = 1;
      const s = w.shoppers[foe], over = memory.all[foe]?.over;
      view.orbit.x = s.x; view.orbit.y = s.y; view.orbit.z = 1.25; view.orbit.r = 3.7; view.orbit.h = 1.75; view.orbit.speed = 0.16; view.orbit.fov = 46; view.orbit.collide = true; view.orbit.sight = true; view.orbit.a = s.yaw; view.orbit.span = 3;
      view.setMode('orbit', 0);
      ui.finale.open(); ui.finale.plate({ kick: 'YOUR RIVAL', title: s.name.toUpperCase(), sub: over ? grievance(over) : undefined });
    } else if (met === 1 && t > (titled ? 5.9 : 5.3)) { met = 2; ui.finale.close(); introCut = true; view.snapBehind(w.shoppers[me].yaw); view.setMode('chase', 0); }
  }
  /** The buzzer has gone: what it earned is the player's from now on, whatever becomes of the page while the show is being
   *  wound up. (What it was is on the receipt, a while later) */
  let earned: Rewards | null = null;
  function settleUp() {
    if (earned || me < 0) return;
    earned = awardMatch(profile, w, me);
    if (session.alone && w.mode !== 'practice') {
      const place = (id: number) => w.shoppers[id].place || 99, s = onAir ? season : null, before = JSON.parse(JSON.stringify(memory)) as Memory;
      earned.rival = remember(memory, ledger, s ? `in episode ${s.past.length + 1}` : '', id => place(me) < place(id), !!s);
      if (earned.rival.settled) earn('settled');
      saveMemory(memory);
      if (s) { aired(s, placesOf(w), before); earned.last = cameLast(s); commentary.signOff(s.champion, s.champion >= 0 ? w.shoppers[s.champion].name : '', earned.rival.settled, earned.last); }
    }
    saveProfile(profile);
  }
  const earn = (stamp: string) => { if (!profile.stamps.includes(stamp)) { profile.stamps.push(stamp); earned?.newStamps.push(stamp); earned?.newUnlocks.push(...UNLOCKS.filter(u => u.stamp === stamp).map(u => u.id)); } };
  function finish() {
    if (me < 0) { toLineup(); return; } // (somebody who only looked on has nothing to pay for)
    state = 'results';
    input.gameplay = false; input.exitLock(); input.clear();
    finale.hold(); // (the winner is called before the receipt says so, however it was got to)
    settleUp();
    audio.music('results');
    ui.showResults(w, me, earned!);
  }

  // ---------- the season ----------
  /** an episode of it is what is being played */
  let onAir = false, since = 0, settle = 0;
  interface Taping { v: string; n: number; at: number; time: number; by: Ledger['by']; match: string }
  const readTaping = (): Taping | null => {
    try { const t = JSON.parse(loadTaping() ?? 'null') as Taping | null; if (t && season && t.v === VERSION && t.n === season.n && t.at === season.past.length + season.takes * 100) return t; } catch { /* then it starts again */ }
    return null;
  };
  /** put the episode away as it is now, to go on from there: every half a minute, and whenever the page may be about to go */
  function stow() {
    if (!onAir || !season || earned || state !== 'play' || w.ms.phase === 'ended') return;
    since = 0;
    try { saveTaping(JSON.stringify({ v: VERSION, n: season.n, at: season.past.length + season.takes * 100, time: w.time, by: ledger.by, match: pack(putAway(w)) } satisfies Taping)); }
    catch (e) { if (typeof DEV !== 'undefined' && DEV) throw e; }
  }
  /** the host is told what tonight is */
  function brief() {
    const s = season!, e = next(s)!, t = s.past.length ? table(s) : [], r = memory.rival, hat = hatOn(profile, memory, s);
    commentary.season({ episode: e.id, rival: r >= 0 && !memory.settled.includes(r) ? r : -1, place: t.find(l => l.id === me)?.rank ?? 0, leader: t[0]?.id ?? -1, finale: s.past.length === LAST, start: headStart(s)[me],
      hat: hat === PAPER ? 'paper' : hat > 0 && hat < PAPER ? 'won' : '', paper: DRESS.some((d, i) => i !== me && d.hat === PAPER) }, w);
  }
  function aired(s: Season, places: number[], before: Memory) {
    const done = shown(s, places, before);
    profile.took = false; if (cameLast(s)) profile.paper = true;
    if (done) { profile.seasons = [...profile.seasons.slice(0, s.n - 1), s.champion]; if (s.champion === 0) earn('champion'); }
    saveSeason(s); saveTaping(null);
  }
  const seasonHost: SeasonHost = {
    get now() { return season; }, memory, get on() { return onAir; },
    get taping() { const t = readTaping(); return t && { time: t.time }; },
    begin(skill, minutes) {
      season = newSeason((season?.n ?? 0) + (season && over(season) ? 1 : season ? 0 : 1), (Math.random() * 1e9) | 0, skill, minutes);
      lastSeason(memory); saveMemory(memory); saveSeason(season); saveTaping(null); getDressed();
    },
    roll() {
      if (!season || over(season)) return;
      audio.unlock();
      const t = readTaping(), e = next(season)!, req: MatchRequest = { mode: e.mode, minutes: season.minutes, difficulty: season.skill };
      if (t) {
        try { const s = goOn(unpack(t.match) as KeptMatch); startMatch(req, s, true, next(season)!.night); ledger = new Ledger(me, t.by); met = 2; onAir = true; brief(); settle = 2.2; ui.toast(`Episode ${season.past.length + 1}, from where you left it`); return; }
        catch (err) { if (typeof DEV !== 'undefined' && DEV) throw err; saveTaping(null); }
      }
      const opts = episodeOpts(season, memory, SKILL[season.skill]);
      ui.finale.pass(() => { startMatch(req, new LocalSession(opts, 0), false, next(season!)!.night); onAir = true; brief(); });
    },
    rerun() { if (!season) return; const m = rerun(season); if (m) { Object.assign(memory, m); saveMemory(memory); } if (profile.seasons.length >= season.n) profile.seasons.length = season.n - 1; saveProfile(profile); saveSeason(season); saveTaping(null); getDressed(); },
    leave() { stow(); toTitle(); },
    giveUp() {
      if (!season || !onAir) return;
      const before = JSON.parse(JSON.stringify(memory)) as Memory, places = walkedOut(placesOf(w));
      remember(memory, ledger, `in episode ${season.past.length + 1}`, () => false); saveMemory(memory);
      aired(season, places, before); saveProfile(profile);
      toTitle(); ui.showSeason(true);
    },
  };

  input.onNav = (k) => {
    if (state === 'play' && !paused) return;
    if (finale.live) { if (k === 'accept' || k === 'back') finale.skip(); return; }
    if (paused && k === 'back' && ui.screen === 'pause') { /* the pause menu decides whether back means resume */ }
    ui.nav(k);
  };
  input.onLockLost = () => { if (state === 'play' && !paused) pause(); };
  input.onTap = (x, y) => {
    if (state !== 'play' || paused || wheelOpen) return false;
    const slot = ui.hotbarAt(x, y);
    if (slot < 0) return false;
    const pick = ui.hotbar(slot);
    if (pick) { session.choose(pick); audio.ui('tick'); }
    return true;
  };
  input.onPad = (on) => ui.toast(on ? (input.padIsGeneric() ? 'Controller connected · unfamiliar layout, check the bindings' : 'Controller connected') : 'Controller disconnected');
  let blockedToast = false;
  const padBlocked = () => { if (!blockedToast) { blockedToast = true; ui.toast('Controllers are blocked in this embedded view · open the game in its own tab to use one'); } };
  input.onPadBlocked = padBlocked;
  // Menu / Start: resume from the pause screen, accept anywhere else
  input.onStart = () => {
    if (state === 'play' && paused && ui.screen === 'pause') { resume(); skipPause = true; }
    else if (finale.live) finale.skip();
    else if (state !== 'play' || paused) ui.main();
  };
  input.onType = key => ui.type(key);
  window.addEventListener('paste', e => { const t = e.clipboardData?.getData('text'); if (t && ui.room.paste(t)) e.preventDefault(); });
  window.addEventListener('resize', () => { view.resize(); redraw = true; });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { stow(); if (state === 'play') pause(); } });
  window.addEventListener('pagehide', () => stow());
  // first gesture anywhere unlocks audio for the title music
  const unlock = () => { audio.unlock(); };
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });

  // ---------- local player command ----------
  function nextAlive(dir: number) {
    const n = w.shoppers.length;
    for (let i = 1; i <= n; i++) { const id = (watch + dir * i + n * 2) % n; if (w.shoppers[id].state !== 'out' && id !== me) { watch = id; return; } }
  }
  // ---------- lock-on ----------
  // Guard held on a controller frames the nearest rival ahead and keeps every swing and throw pointed at them.
  const LOCK_RANGE = 14, LOCK_KEEP = 17, LOCK_CONE = 0.9;
  function lockable(id: number, range: number) {
    const s = w.shoppers[me], t = w.shoppers[id];
    if (!t || id === me || t.state === 'ko' || t.state === 'out' || Math.abs(t.z - s.z) > 2.2) return false;
    return Math.hypot(t.x - s.x, t.y - s.y) <= range;
  }
  function pickLock(): number {
    const s = w.shoppers[me];
    let best = -1, bs = 1e9;
    for (const t of w.shoppers) {
      if (!lockable(t.id, LOCK_RANGE)) continue;
      const d = Math.hypot(t.x - s.x, t.y - s.y);
      const off = Math.abs(wrapAngle(Math.atan2(t.y - s.y, t.x - s.x) - view.camYaw));
      if (off > LOCK_CONE && d > 2.2) continue; // someone right on top of you counts wherever the camera points
      // whoever is carrying the box, wearing the bounty, or owed one by you is who you meant
      const sg = w.ms.seg, want = (sg && sg.phase === 'live' && sg.kind !== 'cord' && !sg.jump && sg.holder === t.id) || s.rival === t.id;
      const sc = off + d / LOCK_RANGE * 0.6 - (want ? 0.22 : 0);
      if (sc < bs && (d < 1.2 || w.los(s.x, s.y, t.x, t.y))) { bs = sc; best = t.id; }
    }
    return best;
  }
  // the next rival to the left (dir −1) or right (dir +1) of the current one, as seen from the shopper
  function switchLock(dir: number) {
    const s = w.shoppers[me], cur = w.shoppers[lockId];
    const base = Math.atan2(cur.y - s.y, cur.x - s.x);
    let best = -1, bs = 1e9;
    for (const t of w.shoppers) {
      if (t.id === lockId || !lockable(t.id, LOCK_KEEP)) continue;
      const off = wrapAngle(Math.atan2(t.y - s.y, t.x - s.x) - base) * dir;
      if (off <= 0.02 || off > 1.9) continue;
      if (off < bs && w.los(s.x, s.y, t.x, t.y)) { bs = off; best = t.id; }
    }
    if (best >= 0) { lockId = best; lockBlind = 0; audio.ui('tick'); input.rumble(0, 0.3, 35); }
  }
  function updateLock(dt: number, held: boolean) {
    if (!held) { lockId = -1; flickReady = true; view.lockId = -1; return; }
    const s = w.shoppers[me];
    if (lockId >= 0) {
      const t = w.shoppers[lockId];
      if (!lockable(lockId, LOCK_KEEP)) lockId = -1;
      else {
        // a second out of sight behind a shelf and the lock lets go
        lockBlind = w.los(s.x, s.y, t.x, t.y) || Math.hypot(t.x - s.x, t.y - s.y) < 1.2 ? 0 : lockBlind + dt;
        if (lockBlind > 1) lockId = -1;
      }
    }
    if (lockId < 0) { lockId = pickLock(); lockBlind = 0; if (lockId >= 0) { audio.ui('tick'); input.rumble(0, 0.3, 35); } }
    else {
      input.stick(true, lk);
      if (Math.abs(lk.x) > 0.72 && flickReady) { flickReady = false; switchLock(Math.sign(lk.x)); }
      else if (Math.abs(lk.x) < 0.35) flickReady = true;
    }
    view.lockId = lockId;
  }

  function control(dt: number) {
    const s = w.shoppers[me];
    const cmd = wish;
    const phase = w.ms.phase;
    const live = phase === 'play';
    const pad = input.device === 'pad', touch = input.touch, helped = pad || touch;
    const canAct = live && s.state !== 'ko' && s.state !== 'out';
    // --- controller help: lock-on while guard is held, aim assist otherwise ---
    const g0 = s.gadget && !s.hands && !s.gold ? s.gadget.kind : '';
    view.projSpeed = g0 === 'blaster' ? T.dartSpeed : g0 === 'balls' ? T.ballSpeed : g0 === 'gunk' ? T.gunkSpeed : 0;
    view.assistRanged = view.projSpeed > 0;
    view.assist = helped && canAct ? settings.aimAssist : 0;
    view.autoCentre = helped;
    updateLock(dt, helped && canAct && input.down('brace') && !wheelOpen && !s.preview && view.mode === 'chase');
    input.assistSlow = lockId < 0 && view.assistId >= 0 ? (view.assistRanged ? (settings.aimAssist > 1 ? 0.58 : 0.72) : 0.9) : 1;
    // camera
    input.look(dt, lk);
    if (wheelOpen) {
      input.rawLook(lk); ui.wheelMove(lk.x, lk.y);
      input.stick(true, lk); if (pad || touch) ui.wheelAim(lk.x, lk.y);
    } else if (view.mode === 'chase' && lockId < 0) view.look(lk.x, lk.y);

    // spectating after elimination
    if (s.state === 'out' && w.mode === 'lss') {
      if (watch === me || w.shoppers[watch].state === 'out') nextAlive(1);
      if (input.pressed('attack') || input.pressed('right')) nextAlive(1);
      if (input.pressed('brace') || input.pressed('left')) nextAlive(-1);
      // out early: interact runs the rest of the episode ahead to the buzzer (ui/skip.ts)
      skipAhead.update(dt, input.pressed('interact'), input.down('interact'), settings.holdToggle);
    } else watch = me;

    input.move(mv);
    const mag = Math.hypot(mv.x, mv.y);
    const yaw = view.camYaw, cs = Math.cos(yaw), sn = Math.sin(yaw);
    cmd.mx = mv.y * cs - mv.x * sn; cmd.my = mv.y * sn + mv.x * cs;
    // vehicles: head where the stick points relative to the camera, or classic tank steering
    cmd.throttle = 0; cmd.steer = 0;
    if (s.state === 'cart' || s.state === 'ride') {
      const vyaw = s.yaw;
      if (settings.cartSteer === 'keys') { cmd.throttle = mv.y; cmd.steer = mv.x; }
      else if (mag > 0.12) {
        if (mv.y < -0.55 && Math.abs(mv.x) < 0.6) { cmd.throttle = -1; cmd.steer = clamp(wrapAngle(yaw - vyaw) * -1.2, -1, 1) + mv.x; }
        else {
          const want = yaw + Math.atan2(mv.x, mv.y);
          const diff = wrapAngle(want - vyaw);
          cmd.steer = clamp(diff * 2.3, -1, 1);
          cmd.throttle = Math.min(1, mag) * (Math.abs(diff) > 2.1 ? 0.45 : 1);
        }
      }
    }
    cmd.aimYaw = view.aim.yaw; cmd.aimX = view.aim.x; cmd.aimY = view.aim.y; cmd.buildX = view.aim.bx; cmd.buildY = view.aim.by;

    // latched presses survive until a simulation step has seen them
    const L = (a: Action) => { if (input.pressed(a)) latch[a] = true; return input.down(a) || !!latch[a]; };
    const gear = input.down('gear');
    if (!live) { wheelOpen && (ui.wheelClose(), wheelOpen = false); }
    else if (gear && !wheelOpen && s.state !== 'ko' && s.state !== 'out') {
      if (s.preview) session.choose({ a: 'cancel' }); else { wheelOpen = true; ui.wheelOpen(frameInfo); }
    } else if (!gear && wheelOpen) { wheelOpen = false; const a = ui.wheelClose(); if (a) session.choose(a); }
    if (wheelOpen) {
      if (input.pressed('brace')) { const a = ui.wheelAlt('move'); if (a) session.choose(a); }
      if (input.pressed('dismantle')) { const a = ui.wheelAlt('drop'); if (a) session.choose(a); }
    }
    // hotbar: number row picks a slot, D-pad left steps through them
    if (canAct && !wheelOpen) {
      const dg = input.digit();
      const pick = dg ? ui.hotbar(dg - 1) : input.padFree(14) ? ui.hotbarCycle() : null;
      if (pick) { session.choose(pick); audio.ui('tick'); } else if (dg) audio.ui('deny');
    }
    const preview = !!s.preview;
    if (preview) {
      if (input.pressed('rotate') || input.wheelSteps !== 0) session.choose({ a: 'rot' });
      if (input.pressed('brace')) session.choose({ a: 'cancel' });
    } else {
      if (input.pressed('reload')) session.choose({ a: 'reload' });
      if (input.pressed('hands')) session.choose({ a: 'hands' });
    }

    // sprint toggle
    let sprint = L('sprint');
    if (settings.sprintToggle) { if (input.pressed('sprint')) sprintLatch = !sprintLatch; if (mag < 0.2) sprintLatch = false; sprint = sprintLatch; }
    else {
      // a stick click is no thing to hold while steering: on a controller sprint latches until the stick rests
      if (input.padPressed('sprint')) padSprint = !padSprint;
      restT = mag < 0.2 ? restT + dt : 0;
      if (!pad || restT > 0.18) padSprint = false;
      sprint = sprint || padSprint;
    }
    // hold-to-toggle for long interactions
    let interact = L('interact');
    if (settings.holdToggle) {
      if (input.pressed('interact')) { if (holdLatch) holdLatch = false; else if (s.verb && s.verb.hold) { holdLatch = true; holdSeenAct = false; } }
      if (holdLatch) { if (s.act) holdSeenAct = true; else if (holdSeenAct) holdLatch = false; if (preview && !s.act && holdSeenAct) holdLatch = false; }
      interact = interact || holdLatch;
    }
    cmd.sprint = sprint;
    cmd.interact = interact && !wheelOpen;
    cmd.attack = L('attack') && !wheelOpen && !preview;
    cmd.brace = input.down('brace') && !wheelOpen && !preview;
    cmd.dodge = L('dodge');
    cmd.taunt = L('taunt');
    cmd.release = L('release');
    cmd.dismantle = input.down('dismantle') && !wheelOpen;

    if (input.pressed('shoulder')) view.shoulder = -view.shoulder;
    // on a controller or a touch screen the map carries the full standings: one button, both answers
    if (input.pressed('map')) { mapOpen = !mapOpen; ui.setMap(mapOpen, helped); }
    if (input.pressed('scores')) ui.setScores(true);
    if (input.released('scores')) ui.setScores(false);
  }

  // ---------- what is done about each step of the match ----------
  const pre = () => view.interp.pre(w);
  /** the match behind the title */
  const looking: Watcher = { before: pre, after() { for (const ev of w.events) view.event(ev, w, -1); } };
  const playing: Watcher = {
    before() {
      if (typeof DEV !== 'undefined' && DEV) (window as any).__game?.hold?.(w.shoppers[me].cmd);
      pre();
    },
    heard() { heard = true; },
    own(events) { for (const ev of events) dispatch(ev); },
    told() { tape.tick(w); },
    after() {
      for (const ev of w.events) { ledger.note(ev); dispatch(ev); }
      const imp = view.impact;
      if (imp.hitStop <= 0) return false;
      // the impact tick is the frame that holds: stop stepping here, drop the catch-up and show the contact pose
      if (session.alone && !settings.reduceMotion) hitFreeze = Math.min(HIT_STOP_MAX, imp.hitStop);
      imp.hitStop = 0;
      return hitFreeze > 0;
    },
  };
  /** a match that other people are in, and we are not */
  const watching: Watcher = { before: pre, told() { tape.tick(w); }, after() { for (const ev of w.events) dispatch(ev); } };
  /** run ahead to the buzzer: 25 ms of it a frame at most, and only the step that ends the match is voiced and shown */
  let aheadAt = 0;
  const ahead: Watcher = {
    before: pre,
    after() {
      tape.tick(w); for (const ev of w.events) ledger.note(ev);
      if (w.ms.phase !== 'play') { for (const ev of w.events) dispatch(ev); return true; }
      return performance.now() - aheadAt >= 25;
    },
  };
  /** the floor after the buzzer, kept alive for the celebration */
  const after: Watcher = { before: pre, after() { if (finale.active) tape.tick(w); for (const ev of w.events) view.event(ev, w, me); } };

  // ---------- frame ----------
  let last = performance.now();
  function frame(now: number) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, Math.max(0.0001, (now - last) / 1000));
    last = now;
    input.frame(dt);
    heard = false;
    // the picture is held while a tier's programs compile (View.holdFor: behind the splash, and after a change of
    // quality): the match waits with it, so nobody loses the time they could not see. Input and sound carry on.
    const held = view.busy;
    const opening = state === 'play' && w.ms.phase === 'intro' && !introCut, coming = view.arriving > 0;
    const bytes = coming ? assets.arrived('characters/', 'title') : null, waited = Math.min(1, (now - castLast) / 1000); castLast = now;
    if (!bytes) { castIdle = 0; castOver = false; castGot = -1; }
    else { const got = bytes.got - view.arriving; if (got !== castGot) { castGot = got; castIdle = 0; } else castIdle += waited; }
    if (!opening) castOpen = 0; else { if (!castOpen) castOver = false; if (!paused) castOpen += waited || 1e-3; }
    if (castIdle > CAST_STALL || castOpen > CAST_MATCH) castOver = true;
    view.offstage = coming && !castOver && (opening || state === 'title' || state === 'lineup' || state === 'watch');
    const early = view.offstage && opening && session.alone; castPct = bytes ? Math.floor(100 * bytes.got / Math.max(1, bytes.of)) : -1;
    if (!early) castSaid = 0;
    else if ((castSaid -= dt) <= 0) { castSaid = 1; ui.toast(castPct < 100 ? `The contestants are on their way: ${castPct}%` : 'The contestants are getting ready'); }
    // (a match with other people in it waits for nobody's picture, and no knockout beat slows it down)
    if (settle > 0 && !paused && !held && !early) settle -= dt;
    const waits = (held || early || settle > 0) && session.alone, pace = session.alone ? view.timeScale : 1;
    let draw = true; // false on the frames the fast-forward's picture is held (ui/skip.ts)

    if (state === 'lineup') {
      lineup.show(ui.room.stands());
      if (!held) lineup.update(dt);
    } else if (state === 'watch') {
      session.advance(dt, null, watching, 3);
      view.interp.blend(w, session.part, session.led);
      if (w.shoppers[watch].state === 'out' || w.shoppers[watch].gone) nextAlive(1);
      const t = view.interp.shoppers[watch], k = Math.hypot(t.x - view.orbit.x, t.y - view.orbit.y) > 9 ? 1 : 1 - Math.exp(-dt * 5);
      view.orbit.x += (t.x - view.orbit.x) * k; view.orbit.y += (t.y - view.orbit.y) * k;
      ui.room.watching(w, watch);
      if (w.ms.phase === 'ended') { state = 'ending'; endT = 0; ui.room.hide(); finale.begin(w, -1, tape, false); }
    } else if (state === 'title') {
      // attract: a live bot match under a broadcast camera
      session.advance(held || view.offstage ? 0 : dt, null, looking, 3);
      view.interp.blend(w, session.part);
      attractT += dt;
      let cutTo = false;
      if (view.offstage) { if (!empty) { empty = true; view.orbit.collide = false; view.orbit.fov = 52; view.orbit.a = -0.3; } attractT = 0; }
      else if (empty) { empty = false; cutTo = true; view.orbit.collide = true; view.orbit.fov = 54; }
      if (attractT > 9) { attractT = 0; attractId = (attractId + 5) % w.shoppers.length; cutTo = true; }
      const t = view.interp.shoppers[attractId];
      // a broadcast cut between contestants, then a tight follow
      const k = cutTo || Math.hypot(t.x - view.orbit.x, t.y - view.orbit.y) > 9 ? 1 : 1 - Math.exp(-dt * 5);
      view.orbit.x += (t.x - view.orbit.x) * k; view.orbit.y += (t.y - view.orbit.y) * k;
      view.orbit.r = 6.5; view.orbit.h = 2.5; view.orbit.z = 1.1;
      // (nobody there yet: the Demo Court, from up in the lights)
      if (empty) { view.orbit.x = view.orbit.y = 42; view.orbit.r = 27; view.orbit.h = 8.3; view.orbit.z = 2.4; }
      if (w.ms.phase === 'ended' && w.ms.t > 6) attract();
    } else {
      if (state === 'play') {
        if (!paused && input.pressed('pause') && !skipPause) pause();
        // input and camera run every frame; during a hit-stop only the sim waits, so presses stay latched for the next step
        // (behind the menu of a match that goes on, the contestant stands where they were left)
        if (paused) letGo({ cmd: wish }); else control(dt);
        if (!stopped()) {
          if (skipAhead.on && w.ms.phase === 'play') {
            // a cut to one wide shot of the centre court, and from there a time-lapse (SKIP_FRAME): followed and
            // drawn every frame, each frame was a different place, a full-screen strobe for as long as the skip ran
            const first = ffT < 0;
            if (first) { ffT = 0; view.courtShot(); }
            ffT += dt;
            draw = first || (ffT >= SKIP_FRAME && !settings.reduceMotion);
            if (draw && !first) ffT = 0;
            aheadAt = performance.now();
            session.run(skipAhead.steps(dt, w.ms.duration - w.time, TICK), ahead);
            warm = 0; slow = 0; // (long frames by design: not a reason to drop the quality)
            if (w.ms.phase !== 'play') draw = true; // the buzzer: straight to the winner
          } else if (ffT >= 0) {
            // stopped before the buzzer: back behind whoever is being watched, as a cut
            ffT = -1; view.snapBehind(w.shoppers[watch].yaw); view.setMode('chase', 0);
          }
          view.hold = hitFreeze > 0;
          if (hitFreeze > 0) hitFreeze -= dt;
          else if (!waits) {
            // a knockout beat slows real time down for the sim (gfx/impact.ts); the sim itself is untouched
            // (while the match waits for others to be back, there is nobody to do it to)
            session.advance(dt * pace, party.waiting ? null : wish, playing, 5);
            if (heard) for (const k in latch) latch[k as Action] = false;
            if (onAir && (since += dt) > 30) stow();
          }
        }
      } else if (finale.world) {
        // the staged ending has its own floor (finale.ts): the live one is over and stays as it was
        if (!held) finale.update(dt);
      } else if (state === 'ending' || state === 'results') {
        // (a final knockout's slow motion plays out into the celebration)
        session.advance(waits ? 0 : dt * pace, null, after, 3);
        if (finale.active && !held) finale.update(dt);
      }
      if (redraw) { draw = true; redraw = false; }
      // (between two frames of the fast-forward's time-lapse the floor holds too)
      if (draw && !finale.world) view.interp.blend(w, stopped() ? 1 : session.part, session.led);
      if (state !== 'play' || stopped()) { hitFreeze = 0; view.hold = false; view.impact.hitStop = 0; }

      // camera direction through the match phases
      const ms = w.ms;
      if (state === 'play') {
        if (ms.phase === 'intro' && !introCut) title(ms.t);
        if (ms.phase === 'intro' && !introCut && met < 2) introduce(ms.t);
        else if (ms.phase === 'intro' && !introCut && ms.t > 4.3) { introCut = true; view.snapBehind(w.shoppers[me].yaw); view.setMode('chase', 3.0); }
        else if (ms.phase !== 'intro' && view.mode !== 'chase' && ffT < 0) { introCut = true; view.setMode('chase', 0.8); }
        if (introCut && (titled === 1 || met === 1)) { titled = met = 2; ui.finale.close(); }
        if (ms.phase === 'ended') { state = 'ending'; settleUp(); endT = 0; ffT = -1; input.gameplay = false; input.exitLock(); if (wheelOpen) { ui.wheelClose(); wheelOpen = false; } if (paused) { paused = false; ui.hidePause(); } if (w.mode !== 'practice') finale.begin(w, me, tape, skipAhead.on); }
      }
      if (state === 'ending' && !finale.active) {
        // a rehearsal ends on its winner; a broadcast has the staged ending
        endT += dt;
        // (a fast-forward that ran to this buzzer left no shot to hold: it cuts straight to the winner)
        if ((endT > 1.2 || skipAhead.on) && view.mode !== 'orbit') {
          const win = ms.winners.length ? ms.winners[0] : me;
          const p = view.interp.shoppers[win];
          view.orbit.x = p.x; view.orbit.y = p.y; view.orbit.z = 1.3; view.orbit.r = 5.4; view.orbit.h = 2.6; view.orbit.speed = 0.42; view.orbit.fov = 50; view.orbit.collide = true; view.orbit.sight = true;
          // the winner's shot, to the results: the turn crosses their face half way through it (View.pickOrbit)
          view.orbit.a = w.shoppers[win].yaw; view.orbit.span = 2;
          view.setMode('orbit', skipAhead.on ? 0 : 1.4);
        }
        if (endT > 2.5) finish();
      }
    }

    // presentation
    const scene = finale.world ?? lineup.world;
    const cinematic = state === 'title' || state === 'lineup' || state === 'watch' || (state === 'play' && w.ms.phase === 'intro' && !introCut) || state === 'ending' && (finale.active ? !!finale.world : endT > 1.2);
    // (a frame not drawn leaves the last one on the canvas: the fast-forward's held picture)
    session.follow(watch);
    { const on = Math.max(0, watch), at = (id: number) => (w.shoppers[id]?.x ?? OUTSIDE) > OUTSIDE; if (at(on) || !at(eye)) eye = on; }
    if (view.turntable.on && input.turning) view.turntable.turn(input.turning * dt * 3.4);
    if (draw) view.render(scene ?? w, eye, me, dt, stopped());
    frameInfo.w = w; frameInfo.me = Math.max(0, me); frameInfo.watch = eye; frameInfo.dt = dt; frameInfo.device = input.device; frameInfo.touch = input.touch; frameInfo.lock = state === 'play' ? lockId : -1; frameInfo.assist = state === 'play' ? view.assistId : -1;
    frameInfo.cinematic = cinematic; frameInfo.paused = paused;
    fpsAvg += (1 / dt - fpsAvg) * 0.05; frameInfo.fps = fpsAvg;
    if (state !== 'title' && state !== 'lineup') {
      ui.frame(frameInfo);
      const lp = view.interp.shoppers[eye];
      if (finale.world) audio.setListener(finale.ear.x, finale.ear.y, finale.ear.yaw); else audio.setListener(lp.x, lp.y, view.camYaw);
      audio.frame(w, me, dt, stopped() || state !== 'play');
      if ((state === 'play' || state === 'watch') && !stopped() && !held && !early) commentary.frame(w, me, dt);
    } else ui.frame(frameInfo);

    // automatic quality: step down when frames run long (not while the picture is held: nothing is drawn then, and
    // where the driver compiles in turns the frames between are long for a reason a lower tier would not cure)
    if (held) { warm = 0; slow = 0; }
    else if (settings.quality === 'auto' && !stopped() && !document.hidden) {
      warm += dt;
      if (warm > 4) {
        if (dt > 1 / 34) slow += dt; else slow = Math.max(0, slow - dt * 0.5);
        if (slow > 2.5 && quality !== 'low') { quality = stepDown(quality); view.setQuality(quality); slow = 0; warm = 0; }
      }
    }
    skipPause = false;
    input.endFrame();
  }

  const buzz = (strong: number, weak: number, ms: number) => input.rumble(strong, weak, ms);
  function dispatch(ev: SimEvent) {
    // a line about the local player is said to them (sim/announce.ts)
    if (ev.you) ev = { ...ev, s: heardBy(ev, me), you: undefined };
    // the winner is called on the podium, not at the buzzer
    if (w.ms.phase === 'ended' && w.mode !== 'practice' && (ev.type === 'pa' || ev.type === 'end' || ev.type === 'buzzer')) {
      if (!kept.length) audio.holdEnd(true);
      if (ev.type !== 'buzzer') { kept.push(ev); ui.event(ev, frameInfo); return; }
    }
    say(ev);
  }
  /** told: the HUD has had it already */
  function say(ev: SimEvent, told = false) {
    view.event(ev, finale.world ?? w, me);
    audio.event(ev, w, me);
    if (!told) ui.event(ev, frameInfo);
    commentary.event(ev, w, me);
    if (ev.type === 'pa' && ev.s) ui.caption(ev.s, ev.k ?? 'host');
    padFeel(ev, w, me, buzz);
  }

  frameInfo.w = null as unknown as World;
  toTitle();
  // somebody who followed a link to a room goes straight to it, and nobody is offered what is not to be had
  void roomsAt().then(v => { offered = v !== null; if (!offered) return; const code = codeInLink(); if (code && party.line === 'off') enter(code); else ui.offerRooms(); });
  window.addEventListener('hashchange', () => { const code = codeInLink(); if (code && offered && (party.line === 'off' || code !== party.code) && state !== 'play') { if (party.line !== 'off') party.leave(); enter(code); } });
  // an embedded frame can deny controllers outright: say so once, up front, instead of leaving a dead pad unexplained
  if (input.padStatus() === 'blocked') padBlocked();
  requestAnimationFrame(frame);
  // the title has filled the scene: compile what its first frames draw, bake the lamps' horizon, take the probe
  const prepared = view.prepare();

  if (typeof DEV !== 'undefined' && DEV) Object.assign(window as any, {
    __game: { get w() { return w; }, finale, lineup, party, tape, memory, DRESS, get season() { return season; }, seasonHost, stow, get ledger() { return ledger; }, view, input, ui, audio, commentary, assets, host, settings, localMatch, startMatch, pause, resume, finish, toTitle, dispatch, get state() { return state; }, get paused() { return paused; }, get me() { return me; }, get lockId() { return lockId; }, emptyCmd,
      rampSites, EPISODES,
      // any match at all, played from the first of its people
      play: (o: MatchOpts, night?: Night) => startMatch({ mode: o.mode, minutes: 5, difficulty: 1 }, new LocalSession(o, o.humans[0] ?? 0), false, night),
      // the same match, played through the network format and over a line as bad as asked for (seconds, and the share lost)
      netMatch: async (req: MatchRequest, how = { delay: 0.05, jitter: 0.02, loss: 0 }) => (await import('./net/pretend')).pretend(matchOpts(req), req.seat ?? 0, how),
      // a room on a server that is running somewhere (src/client/net/online.ts)
      online: () => import('./net/online'),
      /** test hook: has the last word on the player's command each tick */ hold: null,
      // test hook: let the AI drive the local shopper so the HUD and camera can be reviewed in motion
      knockout: (id: number) => knockout(w, w.shoppers[id], -1, 'test'),
      /** test hook: a bot has the controls from the first tick of every match, however slow the machine is */ robot: false,
      autopilot(on = true) { const sh = w.shoppers[me]; sh.bot = on; if (on && !sh.brain) initBot(w, sh); } },
  });
  return { prepared, progress: () => view.holdK };
}

// fonts first: every texture and sign is drawn with them
(async () => {
  // asset files marked 'boot' (assets/groups.json) start downloading at once, alongside the fonts
  void assets.load('boot');
  try {
    await Promise.all([document.fonts.load('40px Anton'), document.fonts.load('600 40px "Barlow Condensed"'), document.fonts.load('500 40px "Barlow Condensed"'), document.fonts.load('700 40px "Barlow Condensed"'), document.fonts.load('400 40px "Inter Tight"')]);
  } catch { /* fall back to system faces */ }
  const splash = document.getElementById('boot'), note = document.getElementById('boot-s');
  // the splash counts the boot group's bytes; a stalled or slow download never holds the game: past the
  // deadline it boots with the procedural versions and the files keep arriving in the background
  try {
    await assets.init();
    if (assets.groupBytes('boot') > 0) {
      const label = note?.textContent ?? '';
      await assets.loadWithin('boot', { stallMs: 8000, maxMs: 30000, onProgress: (got, total) => { if (note) note.textContent = `${label} ${Math.min(100, Math.floor((100 * got) / Math.max(1, total)))}%`; } });
    }
  } catch { /* no assets */ }
  // two frames so the splash paints before the store is built
  await new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  try {
    const { prepared, progress } = boot();
    // the title screen is built: what it shows comes first, then everything else trickles in unless data is scarce
    const saveData = !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    void assets.load('title').then(() => { if (!saveData) void assets.load('lazy'); });
    // the splash stays up while the title's programs compile and the lamps' horizon bakes (View.prepare: the page
    // stays free, and its note counts the programs in), then for two frames drawn behind it, which compile what no
    // scene walk finds (the shadow pass's own programs). The view gives up on a driver that stops answering (3 s
    // without a program finishing, 20 s in all); the 25 s here is only a backstop behind that.
    const count = setInterval(() => { if (note && progress() < 1) note.textContent = `WARMING UP THE LIGHTS ${Math.floor(100 * progress())}%`; }, 100);
    await Promise.race([prepared, new Promise<void>(r => setTimeout(r, 25000))]);
    clearInterval(count);
    await new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    if (splash) { splash.classList.add('gone'); setTimeout(() => splash.remove(), 600); }
  } catch (e) {
    // no WebGL, or the context was refused: say so instead of leaving a black page
    if (note) note.textContent = 'THIS STORE NEEDS WEBGL 2. TRY A CURRENT DESKTOP BROWSER WITH HARDWARE ACCELERATION ON.';
    if (typeof DEV !== 'undefined' && DEV) console.error(e);
  }
})();

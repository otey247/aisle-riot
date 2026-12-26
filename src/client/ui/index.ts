// Aisle Riot interface: broadcast HUD, gear wheel, menus and the results receipt.
import './ui.css';
import type { World } from '../../sim/world';
import type { SimEvent, WheelAction } from '../../sim/state';
import type { Ui, UiHost, FrameInfo, Screen, NavKey } from '../api';
import type { Rewards } from '../settings';
import { div, clamp } from './dom';
import { ico, publishIcons } from './icons';
import { Hud, Captions } from './hud';
import { Wheel } from './wheel';
import { Menus } from './menus';
import { FinaleUi } from './finale';
import { Results } from './results';
import { RoomUi } from './room';

export function createUi(root: HTMLElement, host: UiHost): Ui {
  const layer = div('ar-ui', root);
  publishIcons(layer);
  // the '?' pictogram needs the display face
  try { document.fonts.ready.then(() => publishIcons(layer)); } catch { /* no font loading API */ }

  const fit = () => {
    const w = root.clientWidth || window.innerWidth, h = root.clientHeight || window.innerHeight;
    layer.style.fontSize = (16 * clamp(Math.min(w / 1600, h / 900), 0.44, 1.7)).toFixed(2) + 'px';
    layer.classList.toggle('narrow', w / h < 1.45);
    // the menus are read on a phone held upright (a link to a room is opened that way up), and the show is not
    tall = w / h < 0.9; layer.classList.toggle('tall', tall); for (const e of [menuRoot, receipt]) if (e) e.style.fontSize = tall ? clamp(Math.min(w / 31, h / 56), 9, 20).toFixed(2) + 'px' : '';
    room?.fit(w, h);
  };
  let room: RoomUi | null = null, menuRoot: HTMLElement | null = null, receipt: HTMLElement | null = null, tall = false;
  fit();
  window.addEventListener('resize', fit);

  const hud = new Hud(layer, host);
  const wheel = new Wheel(layer, host);
  const finale = new FinaleUi(layer, () => host.settings.reduceMotion);
  const caps = new Captions(layer, host);
  const menus = new Menus(layer, host);
  const results = new Results(layer, host);
  const turn = div('turn off', layer); ico('turn', '', turn); div('turn-t', turn, 'TURN YOUR PHONE ON ITS SIDE');
  const people = room = new RoomUi(layer, host); menuRoot = menus.root; receipt = results.root; fit();
  // the practice receipt's FIRST EPISODE: back on the title, with the episode's contestants introduced
  results.toLineup = (mode) => { host.quitToMenu(); menus.openLineup(mode); };

  menus.onOnline = () => ui.showRoom('door');
  menus.onOver = () => { people.under(false); people.back(); };
  people.sheet = id => { people.under(true); menus.openOver(id); };

  let screen: Screen = 'boot';
  let lastRm: boolean | null = null;
  const sync = () => {
    const rm = host.settings.reduceMotion;
    if (rm !== lastRm) { lastRm = rm; layer.classList.toggle('reduce', rm); }
  };
  sync();
  const setScreen = (s: Screen) => { screen = s; layer.dataset.screen = s; };
  setScreen('boot');

  const ui: Ui = {
    get screen() { return screen; },
    finale, room: people,
    showTitle() {
      setScreen('title'); people.hide();
      if (wheel.isOpen) wheel.close();
      results.hide(); hud.show(false); caps.clear();
      menus.showTitle();
    },
    offerRooms() { menus.offer(); },
    showRoom(page) {
      setScreen('room'); people.under(false);
      if (wheel.isOpen) wheel.close();
      results.hide(); menus.hide(); hud.show(false); if (page !== 'door') caps.clear();
      people.open(page);
    },
    showGone(title: string, say: string, again: boolean, anybody = false) { if (screen !== 'room') { ui.showTitle(); menus.hide(); setScreen('room'); } people.gone(title, say, again, anybody); },
    roomNews() { people.news(); results.news(); },
    showPlay(w: World, me: number) {
      setScreen('play'); people.hide();
      menus.hide(); results.hide();
      if (wheel.isOpen) wheel.close();
      caps.clear();
      hud.reset(w, me); hud.show(true);
    },
    showPause() {
      if (screen !== 'play') return;
      setScreen('pause');
      if (wheel.isOpen) wheel.close();
      hud.setMap(false); hud.setScores(false);
      menus.showPause();
    },
    hidePause() {
      if (screen !== 'pause') return;
      setScreen('play');
      menus.hide();
    },
    showResults(w: World, me: number, rewards: Rewards) {
      setScreen('results');
      menus.hide();
      if (wheel.isOpen) wheel.close();
      hud.show(false);
      results.show(w, me, rewards);
    },
    nav(k: NavKey) {
      if (screen === 'results') results.nav(k);
      else if (menus.open) menus.nav(k);
      else if (screen === 'room') people.nav(k);
    },
    type(key: string) { return screen === 'room' && !menus.open && people.type(key); },
    main() { if (screen === 'room' && !menus.open && people.page === 'lineup') people.main(); else ui.nav('accept'); },
    frame(f: FrameInfo) {
      sync();
      menus.setDevice(f.device);
      if (screen === 'play' || screen === 'pause') {
        hud.show(!f.cinematic && screen === 'play');
        hud.frame(f);
        wheel.frame(f);
      }
      results.clock(); people.frame(f.dt, f.view, f.device, f.touch);
      turn.classList.toggle('off', !(tall && f.touch && screen === 'play'));
      caps.tick(f.dt);
    },
    event(ev: SimEvent, f: FrameInfo) { if (screen === 'play' || screen === 'pause') hud.event(ev, f); },
    caption(text: string, kind: string) { caps.push(text, kind); },
    captionsClear() { caps.clear(); },
    toast(text: string) { caps.toast(text); },
    wheelOpen(f: FrameInfo) { if (screen === 'play') wheel.open(f); },
    wheelMove(dx: number, dy: number) { wheel.move(dx, dy); },
    wheelAim(x: number, y: number) { wheel.aim(x, y); },
    wheelAlt(kind: 'move' | 'drop'): WheelAction | null { return wheel.alt(kind); },
    wheelClose(): WheelAction | null { return wheel.close(); },
    get wheelIsOpen() { return wheel.isOpen; },
    hotbar(slot: number): WheelAction | null { return screen === 'play' ? hud.hotbar(slot) : null; },
    hotbarCycle(): WheelAction | null { return screen === 'play' ? hud.hotbarCycle() : null; },
    hotbarAt(x: number, y: number): number { return screen === 'play' ? hud.hotbarAt(x, y) : -1; },
    setMap(open: boolean, standings?: boolean) { if (screen === 'play') hud.setMap(open, standings); },
    setScores(open: boolean) { if (screen === 'play') hud.setScores(open); },
  };
  return ui;
}

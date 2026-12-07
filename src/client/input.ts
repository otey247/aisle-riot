// Keyboard + mouse (pointer lock with a free-cursor fallback) and standard gamepads, behind one action map.
import type { Settings, Action } from './settings';
import type { NavKey } from './api';

const PAD_GLYPH = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'VIEW', 'MENU', 'LS', 'RS', 'D-UP', 'D-DOWN', 'D-LEFT', 'D-RIGHT'];
const KEY_GLYPH: Record<string, string> = {
  Mouse0: 'LMB', Mouse1: 'MMB', Mouse2: 'RMB', Mouse3: 'M4', Mouse4: 'M5', Space: 'SPACE', ShiftLeft: 'SHIFT', ShiftRight: 'R-SHIFT', ControlLeft: 'CTRL', ControlRight: 'R-CTRL',
  AltLeft: 'ALT', AltRight: 'R-ALT', Escape: 'ESC', Tab: 'TAB', Enter: 'ENTER', Backspace: 'BKSP', CapsLock: 'CAPS',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
  Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\',
};
export function keyGlyph(code: string): string {
  if (KEY_GLYPH[code]) return KEY_GLYPH[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'NUM ' + code.slice(6);
  return code.toUpperCase();
}
export const padGlyph = (b: number) => PAD_GLYPH[b] ?? (b < 0 ? '—' : 'B' + b);

const GAME_KEYS = new Set(['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace', 'Quote', 'Slash', 'AltLeft', 'F1', 'F3']);

export class Input {
  device: 'kbm' | 'pad' = 'kbm';
  locked = false;
  lockFailed = false;
  gameplay = false; // true while a match has control of the cursor
  onNav: (k: NavKey) => void = () => {};
  onLockLost: () => void = () => {};
  onPad: (connected: boolean, id: string) => void = () => {};
  onAnyKey: () => void = () => {};
  wheelSteps = 0;

  private keys = new Set<string>();
  private edge = new Set<string>();
  private up = new Set<string>();
  private mdx = 0; private mdy = 0;
  private cursorX = 0.5; private cursorY = 0.5;
  private padNow: boolean[] = []; private padPrev: boolean[] = [];
  private ax = [0, 0, 0, 0];
  private padIndex = -1;
  private navRepeat = 0; private navDir: NavKey | null = null;
  private capKey: ((v: string | null) => void) | null = null;
  private capBtn: ((v: number | null) => void) | null = null;
  private lockWanted = false;

  constructor(private el: HTMLElement, private settings: Settings) {
    const kd = (e: KeyboardEvent) => {
      if (this.capKey) { e.preventDefault(); e.stopPropagation(); const f = this.capKey; this.capKey = null; f(e.code === 'Escape' ? null : e.code); return; }
      if (this.capBtn && e.code === 'Escape') { e.preventDefault(); const f = this.capBtn; this.capBtn = null; f(null); return; }
      const tgt = e.target as HTMLElement | null;
      const typing = !!tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.tagName === 'SELECT');
      if (this.gameplay && (GAME_KEYS.has(e.code) || e.code.startsWith('Key'))) e.preventDefault();
      if (e.repeat) { if (!this.gameplay && !typing) this.menuKey(e, true); return; }
      this.device = 'kbm';
      this.keys.add(e.code); this.edge.add(e.code);
      this.onAnyKey();
      if (!this.gameplay && !typing) this.menuKey(e, false);
    };
    const ku = (e: KeyboardEvent) => { this.keys.delete(e.code); this.up.add(e.code); };
    window.addEventListener('keydown', kd, true);
    window.addEventListener('keyup', ku, true);
    window.addEventListener('blur', () => { this.keys.clear(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.keys.clear(); });
    window.addEventListener('mousedown', (e) => {
      const code = 'Mouse' + e.button;
      if (this.capKey) { e.preventDefault(); e.stopPropagation(); const f = this.capKey; this.capKey = null; f(code); return; }
      this.device = 'kbm';
      if (!this.gameplay) return;
      this.keys.add(code); this.edge.add(code);
      if (!this.locked && !this.lockFailed) this.requestLock();
      e.preventDefault();
    }, true);
    window.addEventListener('mouseup', (e) => { const code = 'Mouse' + e.button; this.keys.delete(code); this.up.add(code); });
    window.addEventListener('contextmenu', (e) => { if (this.gameplay) e.preventDefault(); });
    window.addEventListener('mousemove', (e) => {
      this.cursorX = e.clientX / Math.max(1, window.innerWidth); this.cursorY = e.clientY / Math.max(1, window.innerHeight);
      if (!this.gameplay) return;
      this.device = 'kbm';
      if (this.locked || this.lockFailed || this.keys.has('Mouse2') || this.keys.has('Mouse0')) { this.mdx += e.movementX || 0; this.mdy += e.movementY || 0; }
      else if (!this.locked) { this.mdx += e.movementX || 0; this.mdy += e.movementY || 0; }
    });
    window.addEventListener('wheel', (e) => { if (this.gameplay) { this.wheelSteps += Math.sign(e.deltaY); e.preventDefault(); } }, { passive: false });
    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === this.el;
      if (was && !this.locked && this.gameplay && this.lockWanted) this.onLockLost();
    });
    document.addEventListener('pointerlockerror', () => { this.lockFailed = true; });
    window.addEventListener('gamepadconnected', (e) => { this.padIndex = e.gamepad.index; this.onPad(true, e.gamepad.id); });
    window.addEventListener('gamepaddisconnected', (e) => { if (e.gamepad.index === this.padIndex) { this.padIndex = -1; this.padNow.length = 0; this.onPad(false, e.gamepad.id); if (this.device === 'pad') this.device = 'kbm'; } });
  }

  private menuKey(e: KeyboardEvent, repeat: boolean) {
    const map: Record<string, NavKey> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right', Enter: 'accept', NumpadEnter: 'accept', Escape: 'back', Backspace: 'back', KeyQ: 'tabPrev', KeyE: 'tabNext' };
    const k = map[e.code];
    if (!k) return;
    if (repeat && (k === 'accept' || k === 'back')) return;
    e.preventDefault();
    this.onNav(k);
  }

  // ---------- pointer lock ----------
  requestLock() {
    this.lockWanted = true;
    if (this.locked) return;
    try {
      const r: any = (this.el as any).requestPointerLock?.();
      if (r && typeof r.catch === 'function') r.catch(() => { this.lockFailed = true; });
      if (!(this.el as any).requestPointerLock) this.lockFailed = true;
    } catch { this.lockFailed = true; }
  }
  exitLock() {
    this.lockWanted = false;
    try { if (document.pointerLockElement) document.exitPointerLock(); } catch { /* ignore */ }
  }

  // ---------- per frame ----------
  frame(dt: number) {
    this.padPrev = this.padNow;
    this.padNow = [];
    let gp: Gamepad | null = null;
    try {
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      if (this.padIndex >= 0) gp = pads[this.padIndex] ?? null;
      if (!gp) for (const p of pads) if (p && p.connected && p.mapping === 'standard') { gp = p; this.padIndex = p.index; break; }
    } catch { gp = null; }
    if (gp) {
      for (let i = 0; i < gp.buttons.length; i++) this.padNow[i] = gp.buttons[i].pressed || gp.buttons[i].value > 0.45;
      const dz = (v: number) => { const a = Math.abs(v); return a < 0.17 ? 0 : Math.sign(v) * (a - 0.17) / 0.83; };
      for (let i = 0; i < 4; i++) this.ax[i] = dz(gp.axes[i] ?? 0);
      let any = Math.abs(this.ax[0]) + Math.abs(this.ax[1]) + Math.abs(this.ax[2]) + Math.abs(this.ax[3]) > 0.3;
      for (let i = 0; i < this.padNow.length; i++) if (this.padNow[i] && !this.padPrev[i]) {
        any = true;
        if (this.capBtn) { const f = this.capBtn; this.capBtn = null; f(i); this.padPrev[i] = true; }
      }
      if (any) { if (this.device !== 'pad') this.onAnyKey(); this.device = 'pad'; }
      if (!this.gameplay) this.padMenu(dt);
    } else { this.ax[0] = this.ax[1] = this.ax[2] = this.ax[3] = 0; }
  }
  private padMenu(dt: number) {
    const hit = (b: number) => this.padNow[b] && !this.padPrev[b];
    if (hit(0)) this.onNav('accept');
    if (hit(1)) this.onNav('back');
    if (hit(4)) this.onNav('tabPrev');
    if (hit(5)) this.onNav('tabNext');
    let dir: NavKey | null = null;
    if (this.padNow[12] || this.ax[1] < -0.6) dir = 'up'; else if (this.padNow[13] || this.ax[1] > 0.6) dir = 'down';
    else if (this.padNow[14] || this.ax[0] < -0.6) dir = 'left'; else if (this.padNow[15] || this.ax[0] > 0.6) dir = 'right';
    if (dir !== this.navDir) { this.navDir = dir; this.navRepeat = 0.36; if (dir) this.onNav(dir); }
    else if (dir) { this.navRepeat -= dt; if (this.navRepeat <= 0) { this.navRepeat = 0.11; this.onNav(dir); } }
  }
  endFrame() { this.edge.clear(); this.up.clear(); this.mdx = 0; this.mdy = 0; this.wheelSteps = 0; }

  // ---------- queries ----------
  down(a: Action): boolean {
    for (const c of this.settings.keys[a]) if (this.keys.has(c)) return true;
    const b = this.settings.pad[a];
    return b >= 0 && !!this.padNow[b];
  }
  pressed(a: Action): boolean {
    for (const c of this.settings.keys[a]) if (this.edge.has(c)) return true;
    const b = this.settings.pad[a];
    return b >= 0 && !!this.padNow[b] && !this.padPrev[b];
  }
  released(a: Action): boolean {
    for (const c of this.settings.keys[a]) if (this.up.has(c)) return true;
    const b = this.settings.pad[a];
    return b >= 0 && !this.padNow[b] && !!this.padPrev[b];
  }
  anyPressed(): boolean { if (this.edge.size) return true; for (let i = 0; i < this.padNow.length; i++) if (this.padNow[i] && !this.padPrev[i]) return true; return false; }
  // x: strafe right, y: forward; magnitude ≤ 1
  move(out: { x: number; y: number }) {
    let x = (this.down('right') ? 1 : 0) - (this.down('left') ? 1 : 0), y = (this.down('forward') ? 1 : 0) - (this.down('back') ? 1 : 0);
    if (x || y) { const m = Math.hypot(x, y); x /= m; y /= m; }
    else { x = this.ax[0]; y = -this.ax[1]; const m = Math.hypot(x, y); if (m > 1) { x /= m; y /= m; } }
    out.x = x; out.y = y;
  }
  // camera deltas in radians for this frame
  look(dt: number, out: { x: number; y: number }) {
    const s = this.settings;
    let x = this.mdx * 0.0023 * s.sens, y = this.mdy * 0.0023 * s.sens;
    // free-cursor fallback: resting the pointer near a screen edge keeps turning
    if (this.gameplay && !this.locked && this.device === 'kbm') {
      const ex = this.cursorX < 0.07 ? -1 : this.cursorX > 0.93 ? 1 : 0;
      x += ex * 2.2 * dt * s.sens;
    }
    const rx = this.ax[2], ry = this.ax[3];
    x += rx * Math.abs(rx) * 3.4 * dt * s.padSens; y += ry * Math.abs(ry) * 2.2 * dt * s.padSens;
    out.x = x; out.y = s.invertY ? -y : y;
  }
  rawLook(out: { x: number; y: number }) { out.x = this.mdx; out.y = this.mdy; }
  stick(right: boolean, out: { x: number; y: number }) { out.x = this.ax[right ? 2 : 0]; out.y = this.ax[right ? 3 : 1]; }

  glyph(a: Action, device: 'kbm' | 'pad' = this.device): string {
    if (device === 'pad') {
      if (a === 'forward' || a === 'back' || a === 'left' || a === 'right') return 'L-STICK';
      return padGlyph(this.settings.pad[a]);
    }
    const k = this.settings.keys[a];
    return k.length ? keyGlyph(k[0]) : '—';
  }
  padConnected() { return this.padIndex >= 0; }
  captureKey(): Promise<string | null> { return new Promise(res => { this.capKey = res; }); }
  captureButton(): Promise<number | null> { return new Promise(res => { this.capBtn = res; }); }
  rumble(strong: number, weak: number, ms: number) {
    if (this.device !== 'pad' || this.padIndex < 0) return;
    try { const gp: any = navigator.getGamepads()[this.padIndex]; gp?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: Math.min(1, strong), weakMagnitude: Math.min(1, weak) })?.catch?.(() => {}); } catch { /* unsupported */ }
  }
  clear() { this.keys.clear(); this.edge.clear(); this.up.clear(); this.mdx = this.mdy = 0; }
}

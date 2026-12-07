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

const TOUCH_GLYPH: Partial<Record<Action, string>> = {
  forward: 'STICK', back: 'STICK', left: 'STICK', right: 'STICK', sprint: 'FULL STICK', interact: 'USE', attack: 'HIT', dodge: 'DODGE', brace: 'GUARD',
  gear: 'GEAR', release: 'DROP', rotate: 'ROT', reload: 'ROT', pause: 'II',
};

export class Input {
  device: 'kbm' | 'pad' = 'kbm';
  locked = false;
  lockFailed = false;
  gameplay = false; // true while a match has control of the cursor
  onNav: (k: NavKey) => void = () => {};
  onLockLost: () => void = () => {};
  onPad: (connected: boolean, id: string) => void = () => {};
  onAnyKey: () => void = () => {};
  onTap: (x: number, y: number) => boolean = () => false; // touch: a tap the interface may claim (hotbar slots)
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
  private lockFailAt = 0;
  // touch layer
  touch = false;
  private touchShown = false;
  private tEl: HTMLElement | null = null;
  private tax = [0, 0, 0, 0];
  private vdown = new Set<Action>(); private vedge = new Set<Action>(); private vup = new Set<Action>();

  constructor(private el: HTMLElement, private settings: Settings) {
    const kd = (e: KeyboardEvent) => {
      if (this.capKey) { e.preventDefault(); e.stopPropagation(); const f = this.capKey; this.capKey = null; f(e.code === 'Escape' ? null : e.code); return; }
      if (this.capBtn && e.code === 'Escape') { e.preventDefault(); const f = this.capBtn; this.capBtn = null; f(null); return; }
      const tgt = e.target as HTMLElement | null;
      const typing = !!tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.tagName === 'SELECT');
      if (this.gameplay && (GAME_KEYS.has(e.code) || e.code.startsWith('Key'))) e.preventDefault();
      if (e.repeat) { if (!this.gameplay && !typing) this.menuKey(e, true); return; }
      this.device = 'kbm';
      if (this.touch) { this.touch = false; this.vdown.clear(); this.tax[0] = this.tax[1] = this.tax[2] = this.tax[3] = 0; }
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
      // a refused lock is retried on a later click: browsers refuse for a moment after Esc
      if (!this.locked && (!this.lockFailed || performance.now() - this.lockFailAt > 1500)) this.requestLock();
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
      if (this.locked) this.lockFailed = false;
      if (was && !this.locked && this.gameplay && this.lockWanted) this.onLockLost();
    });
    document.addEventListener('pointerlockerror', () => { this.lockFailed = true; this.lockFailAt = performance.now(); });
    window.addEventListener('touchstart', () => { if (!this.touch) { this.touch = true; if (!this.tEl) this.initTouch(); this.onAnyKey(); } }, { passive: true });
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
      if (r && typeof r.catch === 'function') r.catch(() => { this.lockFailed = true; this.lockFailAt = performance.now(); });
      if (!(this.el as any).requestPointerLock) { this.lockFailed = true; this.lockFailAt = performance.now(); }
    } catch { this.lockFailed = true; this.lockFailAt = performance.now(); }
  }
  exitLock() {
    this.lockWanted = false;
    try { if (document.pointerLockElement) document.exitPointerLock(); } catch { /* ignore */ }
  }

  // ---------- touch ----------
  // A thumb stick on the left, drag-to-look on the right, and a cluster of solid buttons.
  private initTouch() {
    const st = document.createElement('style');
    st.textContent = `
.tch{position:fixed;inset:0;z-index:40;display:none;touch-action:none;user-select:none;-webkit-user-select:none;font-family:'Barlow Condensed',system-ui,sans-serif;font-weight:700;letter-spacing:.08em}
.tch-b{position:absolute;border-radius:50%;background:rgba(12,13,16,.72);color:#fff;border:2px solid rgba(255,255,255,.85);display:flex;align-items:center;justify-content:center;font-size:3.4vmin;box-shadow:0 .6vmin 1.6vmin rgba(0,0,0,.45)}
.tch-b.on{background:#fff;color:#0c0d10}
.tch-ring{position:absolute;width:26vmin;height:26vmin;margin:-13vmin 0 0 -13vmin;border-radius:50%;border:2px solid rgba(255,255,255,.7);background:rgba(12,13,16,.35);display:none}
.tch-knob{position:absolute;left:50%;top:50%;width:11vmin;height:11vmin;margin:-5.5vmin 0 0 -5.5vmin;border-radius:50%;background:#fff;box-shadow:0 .6vmin 1.6vmin rgba(0,0,0,.45)}`;
    document.head.appendChild(st);
    const root = this.tEl = document.createElement('div'); root.className = 'tch';
    const ring = document.createElement('div'); ring.className = 'tch-ring';
    const knob = document.createElement('div'); knob.className = 'tch-knob'; ring.appendChild(knob); root.appendChild(ring);
    // [action, label, right vmin, bottom vmin, size vmin]
    const defs: [Action, string, number, number, number][] = [
      ['attack', 'HIT', 5, 9, 20], ['interact', 'USE', 27, 5, 17], ['dodge', 'DODGE', 6, 32, 14.5], ['brace', 'GUARD', 23, 25, 13.5],
      ['gear', 'GEAR', 39, 21, 13], ['release', 'DROP', 46, 5, 11.5], ['rotate', 'ROT', 22, 41, 10.5],
    ];
    const btns: { a: Action; el: HTMLElement }[] = [];
    for (const [a, label, r, b, size] of defs) {
      const el = document.createElement('div'); el.className = 'tch-b'; el.textContent = label;
      el.style.cssText = `right:${r}vmin;bottom:${b}vmin;width:${size}vmin;height:${size}vmin`;
      root.appendChild(el); btns.push({ a, el });
    }
    const pause = document.createElement('div'); pause.className = 'tch-b'; pause.textContent = 'II';
    pause.style.cssText = 'left:50%;top:17vmin;width:9vmin;height:9vmin;margin-left:-4.5vmin';
    root.appendChild(pause); btns.push({ a: 'pause', el: pause });
    document.body.appendChild(root);

    type Track = { kind: 'stick' | 'look' | 'btn'; x: number; y: number; ox: number; oy: number; a?: Action; el?: HTMLElement };
    const tracks = new Map<number, Track>();
    const vmin = () => Math.min(window.innerWidth, window.innerHeight) / 100;
    // ROT doubles as reload, as R does on a keyboard
    const press = (a: Action, el: HTMLElement) => { this.vdown.add(a); this.vedge.add(a); if (a === 'rotate') { this.vdown.add('reload'); this.vedge.add('reload'); } el.classList.add('on'); };
    const lift = (a: Action, el: HTMLElement) => { this.vdown.delete(a); this.vup.add(a); if (a === 'rotate') { this.vdown.delete('reload'); this.vup.add('reload'); } el.classList.remove('on'); };
    root.addEventListener('touchstart', (e) => {
      e.preventDefault();
      for (const t of Array.from(e.changedTouches)) {
        const hit = btns.find(b => b.el === t.target);
        if (hit) {
          const r = hit.el.getBoundingClientRect();
          tracks.set(t.identifier, { kind: 'btn', x: t.clientX, y: t.clientY, ox: r.left + r.width / 2, oy: r.top + r.height / 2, a: hit.a, el: hit.el });
          press(hit.a, hit.el);
        } else if (this.onTap(t.clientX, t.clientY)) { /* claimed by the interface */
        } else if (t.clientX < window.innerWidth * 0.42 && ![...tracks.values()].some(k => k.kind === 'stick')) {
          tracks.set(t.identifier, { kind: 'stick', x: t.clientX, y: t.clientY, ox: t.clientX, oy: t.clientY });
          ring.style.display = 'block'; ring.style.left = t.clientX + 'px'; ring.style.top = t.clientY + 'px'; knob.style.transform = '';
        } else tracks.set(t.identifier, { kind: 'look', x: t.clientX, y: t.clientY, ox: t.clientX, oy: t.clientY });
      }
    }, { passive: false });
    root.addEventListener('touchmove', (e) => {
      e.preventDefault();
      for (const t of Array.from(e.changedTouches)) {
        const k = tracks.get(t.identifier); if (!k) continue;
        if (k.kind === 'look') { this.mdx += (t.clientX - k.x) * 2.3; this.mdy += (t.clientY - k.y) * 2.3; }
        else if (k.kind === 'stick') {
          const R = 11 * vmin();
          let dx = (t.clientX - k.ox) / R, dy = (t.clientY - k.oy) / R;
          const m = Math.hypot(dx, dy); if (m > 1) { dx /= m; dy /= m; }
          this.tax[0] = dx; this.tax[1] = dy;
          knob.style.transform = `translate(${(dx * R).toFixed(1)}px,${(dy * R).toFixed(1)}px)`;
          // a full push is a sprint
          if (m > 0.96) this.vdown.add('sprint'); else this.vdown.delete('sprint');
        } else if (k.a === 'gear') {
          // holding GEAR and sliding the thumb aims the wheel
          const R = 9 * vmin();
          let dx = (t.clientX - k.ox) / R, dy = (t.clientY - k.oy) / R;
          const m = Math.hypot(dx, dy); if (m > 1) { dx /= m; dy /= m; }
          this.tax[2] = dx; this.tax[3] = dy;
        }
        k.x = t.clientX; k.y = t.clientY;
      }
    }, { passive: false });
    const end = (e: TouchEvent) => {
      e.preventDefault();
      for (const t of Array.from(e.changedTouches)) {
        const k = tracks.get(t.identifier); if (!k) continue;
        tracks.delete(t.identifier);
        if (k.kind === 'stick') { this.tax[0] = this.tax[1] = 0; this.vdown.delete('sprint'); ring.style.display = 'none'; }
        else if (k.kind === 'btn' && k.a && k.el) { lift(k.a, k.el); if (k.a === 'gear') this.tax[2] = this.tax[3] = 0; }
      }
    };
    root.addEventListener('touchend', end, { passive: false });
    root.addEventListener('touchcancel', end, { passive: false });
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
  endFrame() { this.edge.clear(); this.up.clear(); this.vedge.clear(); this.vup.clear(); this.mdx = 0; this.mdy = 0; this.wheelSteps = 0; if (this.tEl) this.tEl.style.display = this.touch && this.gameplay ? 'block' : 'none'; if (this.touch !== this.touchShown) { this.touchShown = this.touch; document.body.classList.toggle('touch', this.touch); } }

  // ---------- queries ----------
  down(a: Action): boolean {
    if (this.vdown.has(a)) return true;
    for (const c of this.settings.keys[a]) if (this.keys.has(c)) return true;
    const b = this.settings.pad[a];
    return b >= 0 && !!this.padNow[b];
  }
  pressed(a: Action): boolean {
    if (this.vedge.has(a)) return true;
    for (const c of this.settings.keys[a]) if (this.edge.has(c)) return true;
    const b = this.settings.pad[a];
    return b >= 0 && !!this.padNow[b] && !this.padPrev[b];
  }
  released(a: Action): boolean {
    if (this.vup.has(a)) return true;
    for (const c of this.settings.keys[a]) if (this.up.has(c)) return true;
    const b = this.settings.pad[a];
    return b >= 0 && !this.padNow[b] && !!this.padPrev[b];
  }
  // number row 1..5 pressed this frame (0 = none), unless that key is bound to an action
  digit(): number {
    for (let n = 1; n <= 5; n++) {
      const code = 'Digit' + n;
      if (!this.edge.has(code)) continue;
      let bound = false;
      for (const a in this.settings.keys) if (this.settings.keys[a as Action].includes(code)) bound = true;
      if (!bound) return n;
    }
    return 0;
  }
  // a pad button no action uses, pressed this frame
  padFree(b: number): boolean {
    if (!this.padNow[b] || this.padPrev[b]) return false;
    for (const a in this.settings.pad) if (this.settings.pad[a as Action] === b) return false;
    return true;
  }
  anyPressed(): boolean { if (this.edge.size) return true; for (let i = 0; i < this.padNow.length; i++) if (this.padNow[i] && !this.padPrev[i]) return true; return false; }
  // x: strafe right, y: forward; magnitude ≤ 1
  move(out: { x: number; y: number }) {
    let x = (this.down('right') ? 1 : 0) - (this.down('left') ? 1 : 0), y = (this.down('forward') ? 1 : 0) - (this.down('back') ? 1 : 0);
    if (x || y) { const m = Math.hypot(x, y); x /= m; y /= m; }
    else { x = this.ax[0] + this.tax[0]; y = -this.ax[1] - this.tax[1]; const m = Math.hypot(x, y); if (m > 1) { x /= m; y /= m; } }
    out.x = x; out.y = y;
  }
  // camera deltas in radians for this frame
  look(dt: number, out: { x: number; y: number }) {
    const s = this.settings;
    let x = this.mdx * 0.0023 * s.sens, y = this.mdy * 0.0023 * s.sens;
    // free-cursor fallback: resting the pointer near a screen edge keeps turning
    if (this.gameplay && !this.locked && this.device === 'kbm' && !this.touch) {
      const ex = this.cursorX < 0.07 ? -1 : this.cursorX > 0.93 ? 1 : 0;
      x += ex * 2.2 * dt * s.sens;
    }
    const rx = this.ax[2], ry = this.ax[3];
    x += rx * Math.abs(rx) * 3.4 * dt * s.padSens; y += ry * Math.abs(ry) * 2.2 * dt * s.padSens;
    out.x = x; out.y = s.invertY ? -y : y;
  }
  rawLook(out: { x: number; y: number }) { out.x = this.mdx; out.y = this.mdy; }
  stick(right: boolean, out: { x: number; y: number }) { out.x = this.ax[right ? 2 : 0] + this.tax[right ? 2 : 0]; out.y = this.ax[right ? 3 : 1] + this.tax[right ? 3 : 1]; }

  glyph(a: Action, device: 'kbm' | 'pad' = this.device): string {
    if (this.touch) return TOUCH_GLYPH[a] ?? '—';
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
  clear() { this.keys.clear(); this.edge.clear(); this.up.clear(); this.vdown.clear(); this.vedge.clear(); this.vup.clear(); this.tax[0] = this.tax[1] = this.tax[2] = this.tax[3] = 0; this.mdx = this.mdy = 0; }
}

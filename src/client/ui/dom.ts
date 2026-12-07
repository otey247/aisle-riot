// Small DOM helpers. Everything written per frame goes through a diffing setter so the DOM is only
// touched when a value actually changes.
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, parent?: HTMLElement | null, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
}
export const div = (cls?: string, parent?: HTMLElement | null, text?: string) => el('div', cls, parent, text);
export const span = (cls?: string, parent?: HTMLElement | null, text?: string) => el('span', cls, parent, text);

export class Txt {
  private last: string | number = '\u0000';
  constructor(public el: HTMLElement) {}
  set(v: string | number) { if (v !== this.last) { this.last = v; this.el.textContent = typeof v === 'number' ? String(v) : v; } }
}
export class Flag {
  private last = -1;
  constructor(public el: HTMLElement, private cls: string) {}
  set(on: boolean) { const n = on ? 1 : 0; if (n !== this.last) { this.last = n; this.el.classList.toggle(this.cls, on); } }
}
export class Sty {
  private last: string | number = '\u0000';
  constructor(public el: HTMLElement, private prop: string) {}
  set(v: string | number) { if (v !== this.last) { this.last = v; this.el.style.setProperty(this.prop, typeof v === 'number' ? String(v) : v); } }
}
export class Attr {
  private last = '\u0000';
  constructor(public el: Element, private name: string) {}
  set(v: string) { if (v !== this.last) { this.last = v; this.el.setAttribute(this.name, v); } }
}
// Show / hide with display toggling, diffed.
export class Vis {
  private last = -1;
  constructor(public el: HTMLElement) {}
  set(on: boolean) { const n = on ? 1 : 0; if (n !== this.last) { this.last = n; this.el.classList.toggle('off', !on); } }
  get on() { return this.last === 1; }
}

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export function mmss(sec: number): string {
  const s = Math.max(0, Math.ceil(sec - 1e-6));
  const m = (s / 60) | 0, r = s % 60;
  return m + ':' + (r < 10 ? '0' : '') + r;
}
export function mmssFloor(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = (s / 60) | 0, r = s % 60;
  return m + ':' + (r < 10 ? '0' : '') + r;
}

// Key / button labels for the bindings table.
export function keyLabel(code: string): string {
  if (!code) return '—';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'NUM ' + code.slice(6).toUpperCase();
  const m: Record<string, string> = {
    Mouse0: 'LMB', Mouse1: 'MMB', Mouse2: 'RMB', Mouse3: 'MB4', Mouse4: 'MB5',
    ShiftLeft: 'L-SHIFT', ShiftRight: 'R-SHIFT', ControlLeft: 'L-CTRL', ControlRight: 'R-CTRL', AltLeft: 'L-ALT', AltRight: 'R-ALT',
    Space: 'SPACE', Escape: 'ESC', Tab: 'TAB', Enter: 'ENTER', Backspace: 'BKSP', CapsLock: 'CAPS',
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
  };
  return m[code] ?? code.toUpperCase();
}
const PAD = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'VIEW', 'MENU', 'L3', 'R3', 'D▲', 'D▼', 'D◀', 'D▶', 'HOME'];
export function padLabel(i: number): string { return i < 0 ? '—' : PAD[i] ?? 'B' + i; }

// What is written over the staged ending (finale.ts): the wipe between scenes, the replay's title and tape badge, the
// name plates on the podium, and the button that skips ahead.
import { div, span, Txt } from './dom';

export interface Plate {
  /** the block at the front: a place ('1ST'), or nothing */
  block?: string;
  /** the winner's block is the brand yellow; every other is white */
  gold?: boolean;
  kick: string; title: string; sub?: string;
}

export class FinaleUi {
  root: HTMLElement;
  private wipeEl: HTMLElement; private plateEl: HTMLElement; private bug: HTMLElement; private bugT: Txt; private skipEl: HTMLElement; private skipK: Txt; private skipL: Txt;
  private wipeN = 0;
  /** the picture was tapped or clicked */
  onSkip: () => void = () => {};

  constructor(parent: HTMLElement, private reduce: () => boolean) {
    const r = this.root = div('fin off', parent);
    this.plateEl = div('fin-plate off', r);
    this.bug = div('fin-bug off', r); span('fin-bug-d', this.bug); span('fin-bug-l', this.bug, 'REPLAY'); this.bugT = new Txt(span('fin-bug-s', this.bug));
    this.skipEl = div('fin-skip off', r); this.skipK = new Txt(span('key', this.skipEl)); this.skipL = new Txt(span('fin-skip-l', this.skipEl));
    const w = this.wipeEl = div('fin-wipe off', r);
    for (let i = 0; i < 4; i++) div('fin-bar b' + i, w);
    const m = div('fin-mark', w); span('', m, 'AISLE'); span('fin-mark-2', m, 'RIOT');
    r.addEventListener('pointerdown', (e) => { e.preventDefault(); this.onSkip(); });
  }

  open() { this.root.classList.remove('off'); this.plate(null); this.replay(null); this.skip(null, ''); }
  close() { this.root.classList.add('off'); this.wipeEl.classList.add('off'); this.wipeN++; }

  /** Cover the picture, run `cut` while nothing shows, and uncover it. Reduce motion: a short dip to black. */
  wipe(cut: () => void) {
    const n = ++this.wipeN, w = this.wipeEl, calm = this.reduce();
    w.classList.remove('off', 'in', 'out'); w.classList.toggle('calm', calm); void w.offsetWidth;
    w.classList.add('in');
    window.setTimeout(() => {
      if (n !== this.wipeN) return;
      cut();
      // two frames of the new scene behind the bars before they leave: its first frame can be a long one
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (n !== this.wipeN) return;
        w.classList.remove('in'); w.classList.add('out');
        window.setTimeout(() => { if (n === this.wipeN) w.classList.add('off'); }, 420);
      }));
    }, calm ? 140 : 330);
  }

  /** The same between two scenes that have nothing to do with an ending. */
  pass(cut: () => void) { this.open(); this.wipe(() => { cut(); const n = this.wipeN; window.setTimeout(() => { if (n === this.wipeN) this.close(); }, 460); }); }

  plate(p: Plate | null) {
    const e = this.plateEl;
    if (!p) { e.classList.add('off'); return; }
    e.textContent = '';
    if (p.block) div('fin-block' + (p.gold ? ' gold' : ''), e, p.block);
    const t = div('fin-t', e);
    div('fin-kick', t, p.kick); div('fin-title', t, p.title); if (p.sub) div('fin-sub', t, p.sub);
    e.classList.remove('off'); e.classList.remove('show'); void e.offsetWidth; e.classList.add('show');
  }
  /** the tape badge, with the camera it is from; null takes it down */
  replay(cam: string | null) { this.bug.classList.toggle('off', cam === null); if (cam !== null) this.bugT.set(cam); }
  skip(key: string | null, label: string) { this.skipEl.classList.toggle('off', key === null); if (key !== null) { this.skipK.set(key); this.skipL.set(label); } }
}

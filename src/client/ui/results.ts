// The receipt: what you banked, where you finished, what it earned.
import type { World } from '../../sim/world';
import type { Shopper } from '../../sim/state';
import type { UiHost, NavKey } from '../api';
import { MODE_INFO } from '../api';
import { Rewards, STAMPS, UNLOCKS, levelProgress, ordinal, XP_PER_LEVEL } from '../settings';
import { div, span, mmssFloor } from './dom';
import { chipCss } from './hud';

const CAUSE: Record<string, string> = { shove: 'SHOVED OUT', bat: 'FOAM BAT', dart: 'FOAM DARTS', ball: 'DODGEBALL', cart: 'RUN DOWN BY A CART', ride: 'RUN DOWN BY A RIDE-ON', 'closing time': 'CLOSING TIME', impact: 'RUN DOWN BY A CART' };
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export class Results {
  root: HTMLElement;
  private btns: HTMLElement[] = []; private focus = 0;
  private timers: number[] = [];
  open = false;
  constructor(parent: HTMLElement, private host: UiHost) { this.root = div('results off', parent); }

  hide() { this.open = false; this.root.classList.add('off'); for (const t of this.timers) clearTimeout(t); this.timers.length = 0; this.root.textContent = ''; }

  show(w: World, meId: number, rw: Rewards) {
    this.hide();
    this.open = true;
    const r = this.root; r.classList.remove('off');
    const me = w.shoppers[meId], n = w.shoppers.length, lss = w.mode === 'lss', practice = w.mode === 'practice';
    const rm = this.host.settings.reduceMotion;
    div('results-scrim', r);
    const wrap = div('res', r);

    // ---- headline ----
    const head = div('res-head', wrap);
    div('res-kick', head, `${MODE_INFO[w.mode].name.toUpperCase()} · FINAL`);
    const winners = w.ms.winners;
    const shared = winners.length > 1 && winners.includes(meId);
    const title = practice ? 'READY FOR THE FLOOR' : rw.won ? (shared ? 'SHARED FIRST PLACE' : lss ? 'LAST SHOPPER STANDING' : 'FIRST PLACE') : `${ordinal(rw.place).toUpperCase()} OF ${n}`;
    const t = div('res-title' + (rw.won ? ' won' : ''), head, title);
    void t;
    const nameList = winners.filter(i => i !== meId).map(i => w.shoppers[i].name.toUpperCase());
    const names = nameList.length > 1 ? nameList.slice(0, -1).join(', ') + ' and ' + nameList[nameList.length - 1] : nameList.join('');
    let sub = '';
    if (practice) sub = 'You swept, built, fought for your cart and read the receipt.';
    else if (rw.won && !shared) sub = lss ? 'Everyone else is on the floor. The store is yours.' : `${me.score} boxes banked. Nobody had more.`;
    else if (shared) sub = `Level with ${names} on ${me.score}.`;
    else if (winners.length) sub = lss ? `${names} outlasted the floor.` : `${names} won with ${w.shoppers[winners[0]].score}. You banked ${me.score}.`;
    div('res-sub', head, sub);

    const body = div('res-body', wrap);

    // ---- receipt ----
    const paperWrap = div('paper-wrap', body);
    const paper = div('paper', paperWrap);
    const line = (l: string, v: string, cls = '') => { const e = div('pl ' + cls, paper); span('pl-l', e, l); span('pl-d', e); span('pl-v', e, v); return e; };
    const rule = () => div('prule', paper);
    div('p-brand', paper, 'THE BIG BOX');
    div('p-c', paper, 'STORE 001 · AISLE RIOT LIVE');
    div('p-c', paper, `${MODE_INFO[w.mode].name.toUpperCase()} · ${mmssFloor(w.time)} ON THE CLOCK · ${n} SHOPPERS`);
    rule();
    line('TOTE', String(me.sTote)); line('TAGGED CART', String(me.sCart)); line('DISPLAY BIN', String(me.sBin));
    rule();
    line('TOTAL BOXES', String(me.score), 'pl-big');
    if (!practice) line('FINISH', `${ordinal(rw.place).toUpperCase()} OF ${n}`, 'pl-big');
    if (lss && me.state === 'out' && me.cause) line('WENT OUT TO', CAUSE[me.cause] ?? me.cause.toUpperCase());
    rule();
    const st = me.stat;
    const grid = div('p-grid', paper);
    const cell = (l: string, v: number) => { const c = div('p-cell', grid); div('p-cell-v', c, String(v)); div('p-cell-l', c, l); };
    cell('SWEPT', st.swept); cell('STOLEN', st.stolen); cell('LOST', st.lost); cell('KOS', st.kos); cell('FALLS', st.falls); cell('BUILT', st.built);
    rule();
    div('p-h', paper, 'LOYALTY POINTS');
    for (const l of rw.lines) line(l.label.toUpperCase(), '+' + l.xp);
    if (!rw.lines.length) line('NOTHING THIS TIME', '+0');
    line('POINTS THIS MATCH', `+${rw.xp} XP`, 'pl-big');
    const lv = div('p-level', paper);
    const lvA = span('p-lv', lv, 'LVL ' + rw.levelBefore);
    const bar = span('p-bar', lv); const fill = span('p-fill', bar);
    const lvB = span('p-lv', lv, 'LVL ' + (rw.levelBefore + 1));
    const p = this.host.profile;
    const before = Math.max(0, p.xp - rw.xp);
    const fromP = levelProgress(before), toP = levelProgress(p.xp), ups = rw.levelAfter - rw.levelBefore;
    fill.style.width = (fromP * 100) + '%';
    const lvNote = div('p-c p-lvnote', paper, ups > 0 ? `LEVEL ${rw.levelAfter} REACHED` : `${XP_PER_LEVEL - (p.xp % XP_PER_LEVEL)} XP TO LEVEL ${rw.levelAfter + 1}`);
    void lvNote;
    const later = (ms: number, fn: () => void) => { if (rm) fn(); else this.timers.push(window.setTimeout(fn, ms)); };
    if (ups > 0) {
      later(500, () => { fill.style.width = '100%'; });
      later(1300, () => { fill.style.transition = 'none'; fill.style.width = '0%'; lvA.textContent = 'LVL ' + rw.levelAfter; lvB.textContent = 'LVL ' + (rw.levelAfter + 1); this.host.sound('level'); void fill.offsetWidth; fill.style.transition = ''; fill.style.width = (toP * 100) + '%'; });
    } else later(500, () => { fill.style.width = (toP * 100) + '%'; });
    if (rw.newUnlocks.length) {
      rule(); div('p-h', paper, 'NEW IN YOUR LOCKER');
      for (const id of rw.newUnlocks) { const u = UNLOCKS.find(x => x.id === id); if (u) line(u.name.toUpperCase(), u.kind === 'outfit' ? 'OUTFIT' : 'CART FLAG'); }
    }
    rule();
    div('p-c p-end', paper, practice ? 'PRACTICE AISLE · NO PURCHASE NECESSARY' : 'ALL TOTALS FINAL AT THE BUZZER');
    div('p-c p-end', paper, 'THANK YOU FOR SHOPPING THE BIG BOX');
    const bc = div('p-barcode', paper);
    let seed = (w.opts.seed * 2654435761) >>> 0;
    for (let i = 0; i < 46; i++) { seed = (seed * 1664525 + 1013904223) >>> 0; const b = span('', bc); b.style.width = (1 + (seed >>> 29)) * 0.08 + 'em'; b.style.marginRight = (1 + ((seed >>> 26) & 3)) * 0.07 + 'em'; }
    // stamps thump on after the points settle
    if (rw.newStamps.length) {
      const layer = div('p-stamps', head);
      rw.newStamps.slice(0, 3).forEach((id, i) => {
        const sdef = STAMPS.find(x => x.id === id); if (!sdef) return;
        const s = div('inkstamp off', layer);
        s.style.setProperty('--rot', ([-4, 3, -2, 4][i % 4]) + 'deg');
        
        span('inkstamp-k', s, 'STAMP EARNED'); span('inkstamp-n', s, sdef.name.toUpperCase());
        later(1500 + i * 420, () => {
          s.classList.remove('off'); this.host.sound('stamp');
          if (!rm) s.animate([{ transform: 'rotate(var(--rot)) scale(2.4)', opacity: 0 }, { transform: 'rotate(var(--rot)) scale(0.94)', opacity: 1, offset: 0.6 }, { transform: 'rotate(var(--rot)) scale(1)', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.3,1.4,.5,1)' });
        });
      });
    }
    // long receipts tighten up before they shrink, so the barcode always lands on the paper
    const room = paperWrap.clientHeight;
    if (room > 0 && paper.offsetHeight > room) {
      paper.classList.add('tight');
      if (paper.offsetHeight > room) paper.style.fontSize = (0.84 * Math.max(0.84, room / paper.offsetHeight)).toFixed(3) + 'em';
    }

    // ---- standings ----
    const side = div('res-side', body);
    const tbl = div('ftable' + (lss ? ' lss' : ''), side);
    const hd = div('frow fhead', tbl);
    if (lss) hd.innerHTML = '<span class="fc r">PLACE</span><span class="fc n">SHOPPER</span><span class="fc w">WENT OUT TO</span><span class="fc">KO</span><span class="fc t">BOXES</span>';
    else hd.innerHTML = '<span class="fc r">#</span><span class="fc n">SHOPPER</span><span class="fc">TOTE</span><span class="fc">CART</span><span class="fc">BIN</span><span class="fc t">TOTAL</span>';
    const ord: Shopper[] = w.shoppers.slice();
    if (lss) ord.sort((a, b) => (a.place || 99) - (b.place || 99) || a.id - b.id); else ord.sort((a, b) => b.score - a.score || a.id - b.id);
    const rowsEl = div('frows', tbl);
    let html = '';
    for (const s of ord) {
      const win = winners.includes(s.id);
      const cls = 'frow' + (s.id === meId ? ' is-me' : '') + (win ? ' is-win' : '');
      const nm = `<i class="chip" style="background:${chipCss(s.id)}"></i><b>${esc(s.id === meId ? 'YOU' : s.name.toUpperCase())}</b>${win ? '<em class="wintag">WINNER</em>' : ''}`;
      const place = s.place || (lss ? 1 : 0);
      if (lss) html += `<div class="${cls}"><span class="fc r">${place ? ordinal(place).toUpperCase() : '—'}</span><span class="fc n">${nm}</span><span class="fc w">${win ? 'STILL STANDING' : esc(CAUSE[s.cause] ?? s.cause.toUpperCase())}</span><span class="fc">${s.stat.kos}</span><span class="fc t">${s.score}</span></div>`;
      else html += `<div class="${cls}"><span class="fc r">${place || '—'}</span><span class="fc n">${nm}</span><span class="fc">${s.sTote}</span><span class="fc">${s.sCart}</span><span class="fc">${s.sBin}</span><span class="fc t">${s.score}</span></div>`;
    }
    rowsEl.innerHTML = html;

    // ---- actions ----
    const foot = div('res-foot', side);
    this.btns.length = 0;
    const mk = (cls: string, label: string, act: () => void) => {
      const b = div('btn btn-big ' + cls, foot); span('btn-l', b, label);
      const i = this.btns.length;
      b.addEventListener('pointerenter', () => { if (this.focus !== i) { this.setFocus(i); this.host.sound('hover'); } });
      b.addEventListener('click', () => { this.host.sound('click'); act(); });
      (b as any)._act = act;
      this.btns.push(b);
    };
    mk('btn-primary', practice ? 'PRACTICE AGAIN' : 'PLAY AGAIN', () => this.host.restart());
    mk('', 'MAIN MENU', () => this.host.quitToMenu());
    this.focus = -1; this.setFocus(practice ? 1 : 0);
    const mine = rowsEl.querySelector('.is-me'); if (mine) (mine as HTMLElement).scrollIntoView({ block: 'nearest' });
  }
  private setFocus(i: number) { this.focus = i; this.btns.forEach((b, k) => b.classList.toggle('is-focus', k === i)); }
  nav(k: NavKey) {
    if (!this.open) return;
    if (k === 'left' || k === 'up') { this.setFocus(Math.max(0, this.focus - 1)); this.host.sound('hover'); }
    else if (k === 'right' || k === 'down') { this.setFocus(Math.min(this.btns.length - 1, this.focus + 1)); this.host.sound('hover'); }
    else if (k === 'accept') { const b = this.btns[this.focus]; if (b) { this.host.sound('click'); (b as any)._act(); } }
    else if (k === 'back') { this.host.sound('back'); this.setFocus(1); }
  }
}

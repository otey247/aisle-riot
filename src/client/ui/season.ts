// The season on one screen: the next episode and what is different about it, who has something against you, and the table.
// Straight from an episode the table is the one from before it: the points go on, and the rows change places.
import { CONTESTANTS } from '../../sim/defs';
import type { NavKey, UiHost } from '../api';
import { say as grievance, nameOf } from '../rivals';
import { EPISODES, HEAD, LAST, POINTS, canRerun, newSeason, next, over, table, type Season } from '../season';
import { ordinal } from '../settings';
import { PAPER, cameLast, hatOn, yours } from '../looks';
import { Focus } from './focus';
import { div, mmss, span } from './dom';
import { chipCss } from './hud';

const DIFF = ['ROOKIE', 'REGULAR', 'RUTHLESS'];
const SHOW = { toyrun: 'Toy Run', lss: 'Last Shopper Standing' };
const who = (id: number) => (id === 0 ? 'YOU' : CONTESTANTS[id].name.toUpperCase());

export class SeasonUi extends Focus {
  readonly root: HTMLElement;
  open = false;
  onBack: () => void = () => {};
  onLocker: () => void = () => {};
  private skill: 0 | 1 | 2 = 1; private minutes: 5 | 10 = 10;
  private setUp = false; // choosing the next season
  private timers: number[] = [];
  device: 'kbm' | 'pad' = 'kbm';
  constructor(parent: HTMLElement, private host: UiHost) { super(id => host.sound(id)); this.root = div('season off', parent); }
  protected scope() { return this.root; }

  show(fresh: boolean) {
    const { settings } = this.host; this.open = true; this.setUp = false; const was = this.host.season.now; this.skill = was && over(was) ? Math.min(2, was.skill + +(was.champion === 0)) as 0 | 1 | 2 : settings.difficulty; // (whoever has won one is offered a harder one)
    this.minutes = settings.minutes === 5 ? 5 : 10;
    this.root.classList.remove('off'); this.build(fresh);
  }
  hide() { this.open = false; this.root.classList.add('off'); for (const t of this.timers) clearTimeout(t); this.timers.length = 0; this.root.textContent = ''; }

  nav(k: NavKey) {
    if (!this.open) return;
    if (k === 'back') { this.host.sound('back'); if (this.setUp && this.host.season.now) { this.setUp = false; this.build(false); } else this.onBack(); return; }
    this.go(k);
  }

  private build(fresh: boolean) {
    for (const t of this.timers) clearTimeout(t); this.timers.length = 0;
    const r = this.root, h = this.host.season, s = h.now; r.textContent = '';
    div('season-scrim', r);
    const page = div('sn', r), head = div('sn-head', page), starting = !s || this.setUp;
    div('sn-no', head, `SEASON ${starting ? (s ? s.n + 1 : 1) : s.n}`);
    const back = this.button(head, 'btn btn-ghost', 'BACK', () => this.nav('back')); span('key sm', back, 'ESC');
    const body = div('sn-body', page), left = div('sn-l', body), right = div('sn-r', body);
    if (starting) this.start(left, right, s); else if (over(s)) this.done(left, right, s); else this.episode(left, right, s, fresh);
    this.run(page, starting ? null : s);
    this.focusFirst('.start');
  }

  /** how it goes, and the two things that are picked for all of it */
  private start(l: HTMLElement, r: HTMLElement, s: Season | null) {
    div('sn-kick', l, 'EIGHT EPISODES');
    div('sn-t', l, 'SAME FIFTEEN KIDS');
    div('sn-say', l, 'They remember what you did to them. Seven episodes are for points, and the points buy a head start in the finale. Whoever wins the finale is the champion.');
    const o = div('sn-opts', l);
    const a = div('opt', o); div('opt-l', a, 'RIVALS'); this.seg<number>(a, [[0, DIFF[0]], [1, DIFF[1]], [2, DIFF[2]]], () => this.skill, v => { this.skill = v as 0 | 1 | 2; });
    const b = div('opt', o); div('opt-l', b, 'TOY RUNS'); this.seg<number>(b, [[5, '5 MIN'], [10, '10 MIN']], () => this.minutes, v => { this.minutes = v as 5 | 10; });
    this.main(l, `START SEASON ${s ? s.n + 1 : 1}`, () => { this.host.season.begin(this.skill, this.minutes); this.setUp = false; this.build(false); });
    this.points(r);
  }
  /** what a place is worth */
  private points(r: HTMLElement) {
    div('lab', r, 'WHAT A PLACE IS WORTH');
    const g = div('sn-pts', r);
    POINTS.forEach((p, i) => { const c = div('sn-pt', g); div('sn-pt-n', c, ordinal(i + 1).toUpperCase()); div('sn-pt-v', c, String(p)); });
    div('sn-note', r, `The first ${HEAD.length} in the table start the finale with ${HEAD.join(', ')} boxes.`);
  }

  private episode(l: HTMLElement, r: HTMLElement, s: Season, fresh: boolean) {
    const h = this.host.season, e = next(s)!, at = s.past.length, taping = h.taping, last = at === LAST;
    div('sn-kick', l, `EPISODE ${at + 1} OF ${s.order.length}`);
    div('sn-t', l, e.name.toUpperCase());
    div('sn-say', l, `${SHOW[e.mode]}${e.mode === 'toyrun' ? `, ${s.minutes} minutes` : ''}. ${e.say}`.trim());
    const m = h.memory, over = m.all[m.rival]?.over;
    // (who comes in a paper crown, and why)
    const lost = m.paper > 0, crowned = cameLast(s) && hatOn(this.host.profile, m, s) === PAPER;
    if (lost || crowned) div('sn-rv-s sn-hat', l, `${lost ? `${yours(m.paper).replace(/^t/, 'T')}, and ${nameOf(m.paper)} comes in a paper crown. ` : ''}${crowned ? (lost ? 'So do you, for coming last.' : 'You come in the paper crown tonight, for coming last.') : ''}`);
    if (m.rival > 0) {
      const v = div('sn-rv', l); div('lab', v, 'YOUR RIVAL');
      const n = div('sn-rv-n', v); const c = span('chip', n); c.style.background = chipCss(m.rival); span('', n, nameOf(m.rival).toUpperCase());
      div('sn-rv-s', v, `${over ? grievance(over) + ' ' : ''}Finish above them in an episode where you put them on the floor, and ${m.settled.includes(m.rival) ? 'it is settled again' : yours(m.rival)}.`);
    }
    this.main(l, taping ? 'BACK TO THE TAPING' : 'ROLL TAPE', () => h.roll(), taping ? `LEFT AT ${mmss(taping.time)}` : '');
    const row = div('sn-row', l);
    this.button(row, 'btn', 'LOCKER', () => this.onLocker());
    if (canRerun(s) && !taping) this.button(row, 'btn', `TAPE EPISODE ${at} AGAIN`, () => { h.rerun(); this.build(false); });
    if (canRerun(s) && !taping) div('sn-row-n', row, `One rerun a season. You were ${ordinal(s.past[at - 1].places[0])}.`);
    this.table(r, s, fresh, last);
  }

  private done(l: HTMLElement, r: HTMLElement, s: Season) {
    const c = s.champion, mine = c === 0, fin = s.past[LAST].places[0];
    div('sn-kick', l, 'THAT IS A WRAP');
    div('sn-t' + (mine ? ' won' : ''), l, mine ? 'YOU ARE THE CHAMPION' : `${who(c)} IS THE CHAMPION`);
    div('sn-say', l, mine ? 'Eight episodes, fifteen rivals, and your name on the trophy. It stays on the title screen until somebody takes it off you.'
      : `You finished the finale ${ordinal(fin)}. ${CONTESTANTS[c].name} takes the trophy home, and will be back to defend it.`);
    this.main(l, `ON TO SEASON ${s.n + 1}`, () => { this.setUp = true; this.build(false); });
    if (canRerun(s)) { const row = div('sn-row', l); this.button(row, 'btn', 'TAPE THE FINALE AGAIN', () => { this.host.season.rerun(); this.build(false); }); div('sn-row-n', row, 'You still have the one rerun.'); }
    this.table(r, s, false, true);
  }

  private main(l: HTMLElement, label: string, act: () => void, note = '') {
    const b = this.reg(div('start', l), { act: () => { this.host.sound('start'); act(); } });
    span('start-l', b, label); if (note) span('start-n', b, note); span('key', b, this.device === 'pad' ? 'A' : 'ENTER');
  }

  private table(r: HTMLElement, s: Season, fresh: boolean, heads: boolean) {
    const n = s.past.length, now = table(s), was = fresh && n > 0 && n <= LAST ? table(s, n - 1) : now, still = this.host.settings.reduceMotion || was === now;
    const top = div('sn-th', r); div('lab', top, n ? (n > LAST ? 'THE TABLE BEFORE THE FINALE' : `THE TABLE AFTER ${n}`) : 'THE TABLE'); div('lab', top, 'FINALE HEAD START');
    const t = div('sn-tb', r), rows = new Map<number, { e: HTMLElement; no: HTMLElement; pts: HTMLElement; up: HTMLElement; head: HTMLElement }>();
    const place = (lines: typeof now) => { for (const l of lines) { const o = rows.get(l.id)!; o.e.style.setProperty('--at', String(l.rank - 1)); o.no.textContent = String(l.rank); o.head.textContent = HEAD[l.rank - 1] ? `+${HEAD[l.rank - 1]}` : ''; } };
    for (const l of was) {
      const e = div('sn-tr' + (l.id === 0 ? ' is-me' : '') + (l.id === this.host.season.memory.rival ? ' is-rival' : ''), t);
      const no = span('sn-tr-n', e), chip = span('chip', e); chip.style.background = chipCss(l.id); span('sn-tr-w', e, who(l.id));
      const up = span('sn-tr-u', e), pts = span('sn-tr-p', e, String(l.points)), hd = span('sn-tr-h', e);
      rows.set(l.id, { e, no, pts, up, head: hd });
    }
    t.classList.toggle('is-heads', heads); place(was);
    if (!fresh || !n || n > LAST) return;
    const gain = (id: number) => POINTS[s.past[n - 1].places[id] - 1] ?? 0, put = () => { for (const l of now) rows.get(l.id)!.pts.textContent = String(l.points); place(now); };
    for (const l of now) rows.get(l.id)!.up.textContent = gain(l.id) ? `+${gain(l.id)}` : '';
    if (still) { put(); return; }
    this.timers.push(window.setTimeout(() => { this.host.sound('stamp'); put(); }, 1100), window.setTimeout(() => { for (const o of rows.values()) o.up.textContent = ''; }, 3200));
  }

  /** the season at a glance: every episode, and how each went */
  private run(page: HTMLElement, s: Season | null) {
    const f = div('sn-run', page), order = (s ?? newSeason(1, 0, 1, 10)).order, at = s ? s.past.length : -1;
    order.forEach((id, i) => {
      const c = div('sn-ep' + (i === at ? ' is-now' : i < at ? ' is-done' : ''), f), p = s?.past[i]?.places[0];
      const t = div('sn-ep-t', c); span('sn-ep-n', t, String(i + 1)); if (p) span('sn-ep-p', t, ordinal(p).toUpperCase());
      div('sn-ep-l', c, EPISODES[id].name);
    });
  }
}

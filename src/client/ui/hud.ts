// In-match HUD: a broadcast package over the 3D floor. Every write to the DOM is diffed.
import type { World } from '../../sim/world';
import type { SimEvent, Shopper } from '../../sim/state';
import { T, ITEMS, PIECES, CONTESTANTS, DEPT_SHORT, ItemKind } from '../../sim/defs';
import { deptAt } from '../../sim/map';
import { PRACTICE_STEPS } from '../../sim/modes';
import type { FrameInfo, UiHost } from '../api';
import { MODE_INFO } from '../api';
import { ordinal } from '../settings';
import { div, span, el, Txt, Flag, Sty, Vis, clamp, mmss, mmssFloor } from './dom';
import { ico, setIco } from './icons';
import { StoreMapView } from './minimap';

export const chipCss = (id: number) => { const c = CONTESTANTS[id % CONTESTANTS.length]; return `hsl(${c.hue} ${c.sat}% ${c.lit}%)`; };
const up = (s: string) => s.toUpperCase();
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const ACT_LABEL: Record<string, string> = {
  sweep: 'SWEEPING', retag: 'RETAGGING', snatch: 'SNATCHING', load: 'LOADING CART', binload: 'STOCKING BIN', bintake: 'TAKING',
  rack: 'PULLING A CART', open: 'OPENING', build: 'BUILDING', dismantle: 'DISMANTLING',
};
const GADGET_NAME: Record<string, string> = { bat: 'FOAM BAT', blaster: 'FOAM BLASTER', balls: 'DODGEBALLS' };
const CAUSE: Record<string, string> = { shove: 'SHOVE', bat: 'FOAM BAT', dart: 'FOAM DART', ball: 'DODGEBALL', cart: 'CART', ride: 'RIDE-ON', 'closing time': 'CLOSING TIME', impact: 'CART' };

interface Alert { key: string; text: string; tone: number; icon: string; val: string; meter: number; until: number; pri: number; }
interface AlertEl { root: HTMLElement; vis: Vis; tone: Sty; ic: HTMLElement; icName: string; text: Txt; val: Txt; valVis: Vis; meter: Vis; segs: Flag[]; }
interface Row { root: HTMLElement; vis: Vis; rank: Txt; chip: Sty; name: Txt; total: Txt; split: Txt; me: Flag; out: Flag; }
interface FeedItem { html: string; until: number; }
interface Marker { root: HTMLElement; vis: Vis; pos: Sty; arrow: HTMLElement; arrowVis: Vis; arrowRot: Sty; label: Txt; }
interface Cell { root: HTMLElement; vis: Vis; ic: HTMLElement; kind: string; grow: Sty; }

export class Hud {
  root: HTMLElement;
  private rootVis: Vis; private scale: Sty; private paused: Flag;
  private now = 0;
  private w: World | null = null;
  private me = 0;

  // top-left totals
  private totLab: Txt; private totNum: Txt; private totNumEl: HTMLElement; private fly: HTMLElement;
  private placeNum: Txt; private placeOf: Txt; private gap: Txt;
  private sTote: Txt; private sCart: Txt; private sBin: Txt;
  private shown = -1; private target = 0; private stepAcc = 0;
  // clock
  private clockEl: HTMLElement; private clockMode: Txt; private clockTime: Txt; private clockSub: Txt; private clockSubVis: Vis;
  private clockUrg: Sty;
  // standings
  private rows: Row[] = []; private standHead: Txt; private standAcc = 1;
  private feedEls: { root: HTMLElement; vis: Vis; html: string }[] = []; private feed: FeedItem[] = []; private feedDirty = true;
  // alerts
  private alertEls: AlertEl[] = []; private timed: Alert[] = []; private alertAcc = 1; private alertList: Alert[] = [];
  // centre
  private centre: Vis; private ret: Sty; private ring: SVGCircleElement; private ringVis: Vis; private ringLast = -1;
  private prompt: Vis; private pKey: Txt; private pKeyVis: Vis; private pLabel: Txt; private pName: Txt; private pNameVis: Vis; private pBlock: Txt; private pBlockVis: Vis; private pAlt: Txt; private pAltVis: Vis;
  private pv: Vis; private pvIc: HTMLElement; private pvIcName = ''; private pvName: Txt; private pvState: Txt; private pvBad: Flag; private pvHint: Txt;
  private hitmark: HTMLElement;
  private hits: { el: HTMLElement; from: number; t: number }[] = [];
  // big numerals / banners
  private big: HTMLElement; private bigTxt: Txt; private bigSub: Txt;
  private ko: Vis; private koTitle: Txt; private koSub: Txt;
  private spec: Vis; private specName: Txt; private specChip: Sty;
  // bottom-left
  private compNum: Txt; private compFill: Sty; private compLow: Flag; private compState: Txt; private compStateVis: Vis;
  private gadIc: HTMLElement; private gadIcName = ''; private gadName: Txt; private gadSub: Txt; private gadStow: Flag;
  private pips: { vis: Vis; on: Flag }[] = []; private reload: Vis; private reloadFill: Sty;
  private cdDodge: Sty; private cdShove: Sty; private cdDodgeReady: Flag; private cdShoveReady: Flag; private cdDodgeKey: Txt; private cdShoveKey: Txt;
  private mini: StoreMapView; private miniWrap: Vis; private miniAcc = 1;
  // bottom-right
  private toteCells: Cell[] = []; private toteCount: Txt; private toteFull: Flag;
  private cartCells: Flag[] = []; private cartCount: Txt; private cartStatus: Txt; private cartBad: Flag;
  private binWrap: Vis; private binCells: Flag[] = []; private binCount: Txt;
  private pieceWrap: Vis; private piecePips: Flag[] = [];
  private stolenBy = -1; private stolenAt = -99; private elimAt = -99;
  // markers
  private mCart: Marker; private mBin: Marker; private mThief: Marker;
  private prj = { x: 0, y: 0 };
  // practice
  private tut: Vis; private tutStep: Txt; private tutTitle: Txt; private tutBody: HTMLElement; private tutKey = '';
  // overlays
  private scores: Vis; private scoreBody: HTMLElement; private scoresOpen = false; private scoreAcc = 1; private scoreHead: HTMLElement;
  private mapWrap: Vis; private bigMap: StoreMapView; private mapOpen = false;
  private device: 'kbm' | 'pad' = 'kbm';
  private glyph: (a: any) => string = () => '';

  constructor(parent: HTMLElement, private host: UiHost) {
    const r = this.root = div('hud off', parent);
    this.rootVis = new Vis(r); this.rootVis.set(false);
    this.scale = new Sty(r, 'font-size'); this.paused = new Flag(r, 'is-paused');

    // ---- totals ----
    const tot = div('tot', r);
    const tm = div('tot-main plate', tot);
    this.totLab = new Txt(div('lab', tm, 'YOUR TOTAL'));
    this.totNumEl = div('tot-num', tm, '0'); this.totNum = new Txt(this.totNumEl);
    this.fly = div('tot-fly', tm);
    const side = div('tot-side', tot);
    const pl = div('tot-place plate', side);
    this.placeNum = new Txt(span('tot-place-n', pl, '1ST')); this.placeOf = new Txt(span('tot-place-of', pl, 'OF 16'));
    this.gap = new Txt(div('tot-gap plate', side, ''));
    const sp = div('tot-split plate', side);
    const mk = (icon: string, lab: string) => { const c = span('tot-sp', sp); ico(icon, '', c); span('tot-sp-l', c, lab); return new Txt(span('tot-sp-n', c, '0')); };
    this.sTote = mk('tote', 'TOTE'); this.sCart = mk('cart', 'CART'); this.sBin = mk('bin', 'BIN');

    // ---- clock ----
    const ck = this.clockEl = div('clock', r);
    this.clockUrg = new Sty(ck, '--u');
    this.clockMode = new Txt(div('clock-mode', ck, 'TOY RUN'));
    this.clockTime = new Txt(div('clock-time', ck, '10:00'));
    const cs = div('clock-sub', ck); this.clockSubVis = new Vis(cs); this.clockSub = new Txt(cs);

    // ---- alerts ----
    const al = div('alerts', r);
    for (let i = 0; i < 4; i++) {
      const a = div('alert off', al);
      const ic = ico('cart', 'alert-ic', a);
      const text = span('alert-t', a);
      const meter = span('alert-m off', a); const segs: Flag[] = [];
      for (let k = 0; k < 8; k++) segs.push(new Flag(span('alert-seg', meter), 'on'));
      const val = span('alert-v off', a);
      this.alertEls.push({ root: a, vis: new Vis(a), tone: new Sty(a, '--tone'), ic, icName: '', text: new Txt(text), val: new Txt(val), valVis: new Vis(val), meter: new Vis(meter), segs });
    }

    // ---- standings + feed ----
    const st = div('stand', r);
    this.standHead = new Txt(div('stand-head lab', st, 'STANDINGS'));
    for (let i = 0; i < 6; i++) {
      const row = div('srow off', st);
      const rank = span('srow-r', row); const chip = span('chip', row); const name = span('srow-n', row); const split = span('srow-s', row); const total = span('srow-t', row);
      this.rows.push({ root: row, vis: new Vis(row), rank: new Txt(rank), chip: new Sty(chip, 'background'), name: new Txt(name), total: new Txt(total), split: new Txt(split), me: new Flag(row, 'is-me'), out: new Flag(row, 'is-out') });
    }
    const feed = div('feed', st);
    for (let i = 0; i < 5; i++) { const f = div('feed-row off', feed); this.feedEls.push({ root: f, vis: new Vis(f), html: '' }); }

    // ---- centre ----
    const c = div('centre', r); this.centre = new Vis(c);
    const ret = div('ret', c); this.ret = new Sty(ret, '--mode'); ret.dataset.mode = 'foot';
    div('ret-dot', ret); div('ret-t ret-t1', ret); div('ret-t ret-t2', ret); div('ret-t ret-t3', ret); div('ret-t ret-t4', ret); div('ret-ring', ret);
    this.hitmark = div('hitmark', c);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 100 100'); svg.setAttribute('class', 'hold off');
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'circle'); bg.setAttribute('cx', '50'); bg.setAttribute('cy', '50'); bg.setAttribute('r', '42'); bg.setAttribute('class', 'hold-bg');
    const fg = document.createElementNS('http://www.w3.org/2000/svg', 'circle'); fg.setAttribute('cx', '50'); fg.setAttribute('cy', '50'); fg.setAttribute('r', '42'); fg.setAttribute('class', 'hold-fg');
    fg.setAttribute('stroke-dasharray', '263.9'); fg.setAttribute('stroke-dashoffset', '263.9'); fg.setAttribute('transform', 'rotate(-90 50 50)');
    svg.appendChild(bg); svg.appendChild(fg); c.appendChild(svg);
    this.ring = fg; this.ringVis = new Vis(svg as unknown as HTMLElement);
    for (let i = 0; i < 4; i++) { const h = div('hit', c); div('hit-arc', h); this.hits.push({ el: h, from: -1, t: -9 }); }

    const p = div('prompt off', c); this.prompt = new Vis(p);
    const pr = div('prompt-row plate', p);
    const key = span('key', pr); this.pKey = new Txt(key); this.pKeyVis = new Vis(key);
    this.pLabel = new Txt(span('prompt-l', pr));
    const pb = div('prompt-block plate off', p); this.pBlockVis = new Vis(pb); ico('cross', '', pb); this.pBlock = new Txt(span('', pb));
    const pn = div('prompt-name plate off', p); this.pNameVis = new Vis(pn); this.pName = new Txt(pn);
    const pa = div('prompt-alt plate off', p); this.pAltVis = new Vis(pa); this.pAlt = new Txt(pa);

    const pv = div('preview off', c); this.pv = new Vis(pv);
    const pvTop = div('preview-top plate', pv);
    this.pvIc = ico('wall', '', pvTop); this.pvName = new Txt(span('preview-n', pvTop));
    const pvs = span('preview-s', pvTop); this.pvState = new Txt(pvs); this.pvBad = new Flag(pvs, 'bad');
    this.pvHint = new Txt(div('preview-h plate', pv));

    // ---- big numerals, KO, spectate ----
    this.big = div('big', r); this.bigTxt = new Txt(div('big-n', this.big)); this.bigSub = new Txt(div('big-s', this.big));
    const ko = div('ko off', r); this.ko = new Vis(ko);
    this.koTitle = new Txt(div('ko-t', ko)); this.koSub = new Txt(div('ko-s plate', ko));
    const sp2 = div('spec plate off', r); this.spec = new Vis(sp2);
    ico('eye', '', sp2); span('lab', sp2, 'SPECTATING'); const sc = span('chip', sp2); this.specChip = new Sty(sc, 'background'); this.specName = new Txt(span('spec-n', sp2));

    // ---- bottom-left: minimap, composure, gadget ----
    const bl = div('bl', r);
    const mw = div('mini plate', bl); this.miniWrap = new Vis(mw); this.mini = new StoreMapView(mw, false);
    const vit = div('vit', bl);
    const gad = div('gad', vit);
    const gt = div('gad-tile', gad); this.gadIc = ico('hands', '', gt); this.gadStow = new Flag(gad, 'stowed');
    const gi = div('gad-info plate', gad);
    this.gadName = new Txt(div('gad-n', gi));
    const gs = div('gad-sub', gi);
    const pp = span('pips', gs); for (let i = 0; i < 6; i++) { const e = span('pip off', pp); this.pips.push({ vis: new Vis(e), on: new Flag(e, 'on') }); }
    const rl = span('reload off', gs); this.reload = new Vis(rl); this.reloadFill = new Sty(span('reload-f', rl), 'width');
    this.gadSub = new Txt(span('gad-s', gs));
    const cds = div('cds', vit);
    const cd = (lab: string) => { const e = div('cd plate', cds); const k = span('key sm', e); span('cd-l', e, lab); const bar = span('cd-bar', e); const f = span('cd-f', bar); return { key: new Txt(k), fill: new Sty(f, 'width'), ready: new Flag(e, 'ready') }; };
    const d1 = cd('DODGE'), d2 = cd('SHOVE');
    this.cdDodge = d1.fill; this.cdDodgeReady = d1.ready; this.cdDodgeKey = d1.key; this.cdShove = d2.fill; this.cdShoveReady = d2.ready; this.cdShoveKey = d2.key;
    const comp = div('comp plate', vit);
    const cn = div('comp-head', comp);
    this.compNum = new Txt(span('comp-n', cn, '100')); span('lab', cn, 'COMPOSURE');
    const cst = span('comp-state off', cn); this.compStateVis = new Vis(cst); this.compState = new Txt(cst);
    const bar = div('comp-bar', comp); const fill = div('comp-fill', bar); div('comp-seg', bar); div('comp-cap', bar);
    this.compFill = new Sty(fill, 'width'); this.compLow = new Flag(comp, 'low');

    // ---- bottom-right: tote, cart, bin, pieces ----
    const br = div('br', r);
    const pw = div('meter plate off', br); this.pieceWrap = new Vis(pw);
    const pwh = div('meter-h', pw); ico('wall', '', pwh); span('lab', pwh, 'BUILT');
    const ppw = div('piece-pips', pw); for (let i = 0; i < T.maxPieces; i++) this.piecePips.push(new Flag(span('ppip', ppw), 'on'));
    const bw = div('meter plate off', br); this.binWrap = new Vis(bw);
    const bh = div('meter-h', bw); ico('bin', '', bh); span('lab', bh, 'BIN'); this.binCount = new Txt(span('meter-c', bh, '0/8'));
    const bc = div('cells c8', bw); for (let i = 0; i < T.binCap; i++) this.binCells.push(new Flag(span('cellb', bc), 'on'));
    const cw = div('meter plate', br);
    const ch = div('meter-h', cw); ico('cart', '', ch); span('lab', ch, 'CART'); this.cartCount = new Txt(span('meter-c', ch, '0/16'));
    const cc = div('cells c16', cw); for (let i = 0; i < T.cartCap; i++) this.cartCells.push(new Flag(span('cellb', cc), 'on'));
    const cst2 = div('meter-s', cw); this.cartStatus = new Txt(cst2); this.cartBad = new Flag(cst2, 'bad');
    const tw = div('meter plate tote', br);
    const th = div('meter-h', tw); ico('tote', '', th); span('lab', th, 'TOTE'); const tcn = span('meter-c', th, '0/4'); this.toteCount = new Txt(tcn); this.toteFull = new Flag(tw, 'full');
    const tc = div('tote-cells', tw);
    for (let i = 0; i < T.toteCap; i++) { const e = span('tcell off', tc); const ic = ico('game', '', e); this.toteCells.push({ root: e, vis: new Vis(e), ic, kind: '', grow: new Sty(e, '--b') }); }

    // ---- world markers ----
    const mkr = (cls: string, icon: string): Marker => {
      const m = div('marker off ' + cls, r); const arrow = ico('arrow', 'marker-a off', m);
      const body = div('marker-b', m); ico(icon, '', body); const lab = span('marker-l', body);
      return { root: m, vis: new Vis(m), pos: new Sty(m, 'transform'), arrow, arrowVis: new Vis(arrow), arrowRot: new Sty(arrow, 'transform'), label: new Txt(lab) };
    };
    this.mCart = mkr('m-cart', 'cart'); this.mBin = mkr('m-bin', 'bin'); this.mThief = mkr('m-thief', 'hands');

    // ---- practice card ----
    const tu = div('tut off', r); this.tut = new Vis(tu);
    const tuh = div('tut-h', tu); span('lab', tuh, 'PRACTICE AISLE'); this.tutStep = new Txt(span('tut-step', tuh));
    this.tutTitle = new Txt(div('tut-t', tu)); this.tutBody = div('tut-b', tu);

    // ---- overlays ----
    const so = div('scores off', r); this.scores = new Vis(so);
    div('scores-title', so, 'ALL TOTALS'); this.scoreHead = div('scores-head', so); this.scoreBody = div('scores-body', so);
    const mo = div('mapov off', r); this.mapWrap = new Vis(mo);
    const moh = div('mapov-h', mo); div('mapov-t', moh, 'THE BIG BOX'); div('lab', moh, 'MAP 01 · ONE FLOOR · NINE ROOMS');
    this.bigMap = new StoreMapView(mo, true);
    const leg = div('mapov-leg', mo);
    const lg = (cls: string, t: string) => { const e = span('leg', leg); span('leg-k ' + cls, e); span('', e, t); };
    lg('k-you', 'YOU'); lg('k-cart', 'YOUR CART'); lg('k-bin', 'YOUR BIN'); lg('k-closed', 'CLOSED'); lg('k-restock', 'RESTOCK');
  }

  // ---------- lifecycle ----------
  reset(w: World, me: number) {
    this.w = w; this.me = me; this.now = 0;
    this.shown = -1; this.target = 0; this.timed.length = 0; this.feed.length = 0; this.feedDirty = true;
    this.stolenBy = -1; this.stolenAt = -99; this.elimAt = -99; this.tutKey = ''; this.standAcc = this.alertAcc = this.miniAcc = this.scoreAcc = 1;
    this.bigTxt.set(''); this.bigSub.set('');
    this.setScores(false); this.setMap(false);
    this.clockMode.set(up(MODE_INFO[w.mode].name));
  }
  show(on: boolean) { this.rootVis.set(on); }
  // an open panel owns the middle of the screen, so the alert stack steps aside to the right column
  setScores(open: boolean) { this.scoresOpen = open; this.scores.set(open); this.scoreAcc = 1; this.root.classList.toggle('panel-up', open || this.mapOpen); }
  setMap(open: boolean) { this.mapOpen = open; this.mapWrap.set(open); this.root.classList.toggle('panel-up', open || this.scoresOpen); }

  private name(id: number): string { const s = this.w!.shoppers[id]; return id === this.me ? 'YOU' : s ? up(s.name) : 'RIVAL'; }
  private chip(id: number): string { return `<i class="chip" style="background:${chipCss(id)}"></i>`; }
  private who(id: number, poss = false): string { return this.chip(id) + '<b>' + esc(this.name(id)) + (poss ? (id === this.me ? 'R' : "'S") : '') + '</b>'; }

  private pushAlert(key: string, text: string, tone: number, icon: string, secs: number, pri = 5) {
    const i = this.timed.findIndex(a => a.key === key);
    const a: Alert = { key, text, tone, icon, val: '', meter: -1, until: this.now + secs, pri };
    if (i >= 0) this.timed[i] = a; else this.timed.push(a);
    this.alertAcc = 1;
  }
  private pushFeed(html: string) {
    this.feed.unshift({ html, until: this.now + 5.5 });
    if (this.feed.length > 5) this.feed.length = 5;
    this.feedDirty = true;
  }
  private bigShow(n: string, sub = '', cls = '') {
    this.bigTxt.set(n); this.bigSub.set(sub);
    this.big.className = 'big ' + cls;
    if (!this.host.settings.reduceMotion) this.big.animate([{ opacity: 0, transform: 'translate(-50%,-50%) scale(1.5)' }, { opacity: 1, transform: 'translate(-50%,-50%) scale(1)', offset: 0.18 }, { opacity: 1, transform: 'translate(-50%,-50%) scale(1)', offset: 0.7 }, { opacity: 0, transform: 'translate(-50%,-50%) scale(0.96)' }], { duration: 950, fill: 'forwards', easing: 'cubic-bezier(.2,.9,.2,1)' });
    else this.big.animate([{ opacity: 1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], { duration: 950, fill: 'forwards' });
  }

  // ---------- events ----------
  event(ev: SimEvent, f: FrameInfo) {
    const w = f.w, me = f.me;
    if (w !== this.w) return;
    switch (ev.type) {
      case 'count':
        if (ev.k === 'start') this.bigShow(String(ev.n), 'GET READY', 'count');
        else this.bigShow(String(ev.n), '', 'count end');
        break;
      case 'horn': this.bigShow('GO!', w.mode === 'lss' ? 'ONE LIFE. LAST SHOPPER STANDING.' : w.mode === 'practice' ? 'PRACTICE AISLE' : 'MOST BOXES AT THE BUZZER', 'go'); break;
      case 'buzzer': this.bigShow('BUZZER!', '', 'go'); break;
      case 'end': if (w.mode === 'lss') this.bigShow(w.ms.winners.includes(me) ? 'LAST ONE STANDING' : 'CLOSING TIME', '', 'go sm'); break;
      case 'score':
        if (ev.a === me && ev.b) this.flyout(ev.b);
        break;
      case 'retagDone': {
        const prev = Number(ev.k);
        if (prev === me) {
          this.stolenBy = ev.a!; this.stolenAt = this.now;
          this.pushAlert('stolen', `${this.name(ev.a!)} STOLE YOUR CART${ev.n ? ` · ${ev.n} ${ev.n === 1 ? 'BOX' : 'BOXES'} GONE` : ''}`, 2, 'cart', 6, 1);
        }
        if (prev >= 0 && (ev.n! > 0 || prev === me || ev.a === me)) this.pushFeed(`${this.who(ev.a!)}<span>TOOK</span>${this.who(prev, true)}<span>CART${ev.n ? ' · ' + ev.n : ''}</span>`);
        break;
      }
      case 'snatch': {
        const own = Number(ev.k);
        if (own === me && ev.a !== me) this.pushAlert('snatch', `${this.name(ev.a!)} SNATCHED A ${up(ITEMS[w.items[ev.n!].kind].name)} FROM YOUR CART`, 2, 'hands', 4, 3);
        break;
      }
      case 'binTake': {
        const own = Number(ev.k);
        if (own === me && ev.a !== me) this.pushAlert('raid', `${this.name(ev.a!)} IS RAIDING YOUR BIN`, 2, 'bin', 4, 3);
        break;
      }
      case 'spill':
        if (ev.a !== undefined && w.carts[ev.a] && w.carts[ev.a].owner === me && ev.n) this.pushAlert('spill', `YOUR CART SPILLED ${ev.n} ${ev.n === 1 ? 'BOX' : 'BOXES'}`, 2, 'cart', 4, 3);
        break;
      case 'release':
        if (ev.a === me && ev.n) this.pushAlert('shaken', 'KNOCKED OFF THE HANDLE', 0, 'hands', 2.2, 6);
        break;
      case 'ko': {
        const by = ev.a ?? -1, v = ev.b!;
        const cause = CAUSE[ev.k ?? ''] ?? up(ev.k ?? '');
        if (w.mode !== 'lss') this.pushFeed(by >= 0 && by !== v ? `${this.who(by)}<span>KO'D</span>${this.who(v)}<span>${esc(cause)}</span>` : `${this.who(v)}<span>WENT DOWN · ${esc(cause)}</span>`);
        break;
      }
      case 'eliminated': {
        const v = ev.b!, by = ev.a ?? -1;
        if (v === me) this.elimAt = this.now;
        const cause = CAUSE[ev.k ?? ''] ?? up(ev.k ?? '');
        this.pushFeed(by >= 0 && by !== v && ev.k !== 'closing time' ? `${this.who(by)}<span>OUT</span>${this.who(v)}<span>${ordinal(ev.n!).toUpperCase()}</span>` : `${this.who(v)}<span>OUT · ${esc(cause)} · ${ordinal(ev.n!).toUpperCase()}</span>`);
        break;
      }
      case 'buildDone':
        if (ev.a === me || ev.k === 'bin' || ev.k === 'screen') this.pushFeed(`${this.who(ev.a!)}<span>BUILT A ${up(PIECES[ev.k as keyof typeof PIECES].name)}</span>`);
        break;
      case 'pieceBreak':
        if (ev.a === me && ev.s !== 'dismantle') this.pushAlert('broke' + ev.b, ev.s === 'closed' ? `YOUR ${up(PIECES[ev.k as keyof typeof PIECES].name)} WAS CLEARED AT CLOSING` : `YOUR ${up(PIECES[ev.k as keyof typeof PIECES].name)} WAS SMASHED`, 2, ev.k === 'bin' ? 'bin' : 'wall', 4, 3);
        break;
      case 'restock': this.pushAlert('restock', `RESTOCK IS DOWN · ${ev.n ?? 12} BOXES ON THE DEMO COURT`, 1, 'rocket', 6, 2); break;
      case 'close': this.pushAlert('closed', `${up(DEPT_SHORT[ev.a!])}${ev.b !== ev.a ? ' + ' + up(DEPT_SHORT[ev.b!]) : ''} CLOSED`, 2, 'lock', 5, 2); break;
      case 'leader': this.pushAlert('leader', ev.a === me ? `ONE MINUTE LEFT · YOU LEAD WITH ${ev.n}` : `ONE MINUTE LEFT · ${this.name(ev.a!)} LEADS WITH ${ev.n}`, 1, 'crown', 6, 2); break;
      case 'hurt':
        if (ev.b === me) this.hitFrom(ev, f);
        else if (ev.a === me && !this.host.settings.reduceMotion) this.hitmark.animate([{ opacity: 1, transform: 'translate(-50%,-50%) rotate(45deg) scale(1.3)' }, { opacity: 0, transform: 'translate(-50%,-50%) rotate(45deg) scale(0.9)' }], { duration: 260 });
        else if (ev.a === me) this.hitmark.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260 });
        break;
      case 'braceBlock':
        if (ev.b === me) this.pushAlert('block', 'BLOCKED', 0, 'shield', 1.2, 7);
        break;
      case 'respawn':
        if (ev.a === me) this.pushAlert('back', 'BACK ON THE FLOOR · PROTECTED FOR 3 SECONDS', 0, 'shield', 3, 4);
        break;
    }
  }

  private flyout(d: number) {
    const fl = this.fly;
    fl.textContent = (d > 0 ? '+' : '−') + Math.abs(d);
    fl.classList.toggle('neg', d < 0);
    const rm = this.host.settings.reduceMotion;
    fl.animate(rm ? [{ opacity: 1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }] : [{ opacity: 0, transform: 'translateY(0.6em)' }, { opacity: 1, transform: 'translateY(0)', offset: 0.15 }, { opacity: 1, transform: 'translateY(0)', offset: 0.75 }, { opacity: 0, transform: 'translateY(-0.5em)' }], { duration: 1300, fill: 'forwards' });
    if (!rm) this.totNumEl.animate([{ transform: 'scale(1.18)' }, { transform: 'scale(1)' }], { duration: 240, easing: 'ease-out' });
  }
  private hitFrom(ev: SimEvent, f: FrameInfo) {
    const w = f.w, me = w.shoppers[f.me];
    let ang: number;
    const by = ev.a ?? -1;
    if (by >= 0 && by !== f.me) { const a = w.shoppers[by]; ang = Math.atan2(a.y - me.y, a.x - me.x); }
    else if (ev.x || ev.y) ang = Math.atan2(-(ev.y ?? 0), -(ev.x ?? 0));
    else return;
    let slot = this.hits[0];
    for (const h of this.hits) if (h.t < slot.t) slot = h;
    slot.t = this.now; slot.from = ang;
    slot.el.style.setProperty('--a', (ang - f.view.camYaw) + 'rad');
    slot.el.animate([{ opacity: 1 }, { opacity: 1, offset: 0.5 }, { opacity: 0 }], { duration: 1100, fill: 'forwards' });
  }

  // ---------- frame ----------
  frame(f: FrameInfo) {
    const w = f.w;
    if (w !== this.w) return;
    const set = this.host.settings;
    this.now += f.dt;
    const now = this.now;
    this.device = f.device; this.glyph = f.glyph;
    this.scale.set(set.hudScale + 'em');
    this.paused.set(f.paused);
    const me = w.shoppers[f.me], sub = w.shoppers[f.watch] ?? me, ms = w.ms;
    const spectating = f.watch !== f.me;
    const live = ms.phase === 'play';
    const lss = w.mode === 'lss';

    // ---- clock ----
    let urgency = 0;
    if (ms.phase === 'intro' || ms.phase === 'countdown') { this.clockTime.set(w.mode === 'toyrun' ? mmss(ms.duration) : '0:00'); this.clockSubVis.set(false); }
    else if (w.mode === 'toyrun') {
      const left = ms.duration - w.time;
      this.clockTime.set(mmss(left));
      urgency = left <= 10 ? 2 : left <= 60 ? 1 : 0;
      if (ms.restockIn >= 0) { this.clockSub.set('RESTOCK ' + mmss(ms.restockIn)); this.clockSubVis.set(true); }
      else this.clockSubVis.set(false);
    } else if (lss) {
      this.clockTime.set(mmssFloor(w.time));
      const alive = w.aliveCount();
      if (ms.carpetOn) { this.clockSub.set(`${alive} LEFT · RED CARPET ONLY`); urgency = 2; }
      else if (ms.nextClose >= 0) { this.clockSub.set(`${alive} LEFT · NEXT CLOSE ${mmss(ms.nextClose)}`); urgency = ms.nextClose <= 30 ? 1 : 0; }
      else this.clockSub.set(`${alive} LEFT`);
      this.clockSubVis.set(true);
    } else {
      this.clockTime.set(mmssFloor(w.time));
      this.clockSubVis.set(false);
    }
    this.clockUrg.set(urgency);
    this.clockEl.dataset.u !== String(urgency) && (this.clockEl.dataset.u = String(urgency));

    // ---- totals ----
    if (lss) {
      this.totLab.set('SHOPPERS LEFT'); this.target = w.aliveCount();
    } else { this.totLab.set(spectating ? up(sub.name) + ' TOTAL' : 'YOUR TOTAL'); this.target = me.score; }
    if (this.shown < 0) this.shown = this.target;
    if (this.shown !== this.target) {
      this.stepAcc += f.dt;
      if (this.stepAcc > 0.05) { this.stepAcc = 0; this.shown += Math.sign(this.target - this.shown); }
    }
    this.totNum.set(this.shown);
    this.sTote.set(me.sTote); this.sCart.set(me.sCart); this.sBin.set(me.sBin);

    // ---- standings (5 Hz) ----
    this.standAcc += f.dt;
    if (this.standAcc >= 0.2) { this.standAcc = 0; this.updateStandings(w, f.me); }
    if (this.feedDirty || (this.feed.length && this.feed[this.feed.length - 1].until < now)) this.updateFeed(now);

    // ---- alerts (10 Hz) ----
    this.alertAcc += f.dt;
    if (this.alertAcc >= 0.1) { this.alertAcc = 0; this.updateAlerts(w, f, me, now); }

    // ---- centre ----
    const active = live && sub.state !== 'ko' && sub.state !== 'out';
    this.centre.set(active && !this.mapOpen);
    if (active) this.updateCentre(w, sub, f);

    // ---- KO / spectate ----
    if (me.state === 'ko') {
      this.ko.set(true); this.koTitle.set('KNOCKED OUT');
      this.koSub.set(`BACK ON THE FLOOR IN ${Math.max(0, me.koT).toFixed(1)} · YOUR CART STAYS TAGGED`);
    } else if (me.state === 'out' && ms.phase !== 'ended') {
      this.ko.set(!spectating || now - this.elimAt < 4.5);
      this.koTitle.set('ELIMINATED');
      this.koSub.set(`${ordinal(me.place || w.aliveCount() + 1).toUpperCase()} OF ${w.shoppers.length}${me.cause ? ' · ' + (CAUSE[me.cause] ?? up(me.cause)) : ''}`);
    } else this.ko.set(false);
    this.spec.set(spectating && ms.phase !== 'ended');
    if (spectating) { this.specName.set(up(sub.name)); this.specChip.set(chipCss(sub.id)); }

    // ---- vitals ----
    const comp = Math.max(0, sub.comp);
    this.compNum.set(Math.ceil(comp));
    this.compFill.set((Math.round(comp * 2) / 2) + '%');
    this.compLow.set(comp <= 30);
    let state = '';
    if (sub.state === 'ko') state = 'DOWN';
    else if (sub.protect > 0) state = 'PROTECTED ' + sub.protect.toFixed(1);
    else if (sub.stun > 0.05) state = 'STAGGERED';
    else if (sub.brace) state = 'BRACED';
    else if (live && w.time - sub.lastHurt > T.regenDelay && comp < T.regenCap) state = 'RECOVERING';
    this.compStateVis.set(state !== ''); if (state) this.compState.set(state);

    const g = sub.gadget;
    const gIcon = g ? (g.kind === 'balls' ? 'balls' : g.kind) : 'hands';
    if (gIcon !== this.gadIcName) { this.gadIcName = gIcon; setIco(this.gadIc, gIcon); }
    this.gadStow.set(!!g && sub.hands);
    let pipN = 0, pipOn = 0, sub2 = '';
    if (!g) { this.gadName.set('BARE HANDS'); sub2 = 'SHOVE · 5'; this.reload.set(false); }
    else {
      this.gadName.set(sub.hands ? GADGET_NAME[g.kind] + ' · STOWED' : GADGET_NAME[g.kind]);
      if (g.kind === 'blaster') {
        if (g.reload > 0) { this.reload.set(true); this.reloadFill.set(Math.round((1 - g.reload / T.dartReload) * 100) + '%'); sub2 = 'RELOADING'; }
        else { this.reload.set(false); pipN = T.dartClip; pipOn = g.ammo; }
      } else if (g.kind === 'balls') { this.reload.set(false); pipN = T.ballCount; pipOn = g.ammo; }
      else { this.reload.set(false); sub2 = 'SWING · 25'; }
    }
    for (let i = 0; i < this.pips.length; i++) { this.pips[i].vis.set(i < pipN); this.pips[i].on.set(i < pipOn); }
    this.gadSub.set(sub2);
    this.cdDodge.set(Math.round((1 - clamp(sub.dodgeCd / T.dodgeCd, 0, 1)) * 20) * 5 + '%'); this.cdDodgeReady.set(sub.dodgeCd <= 0);
    this.cdShove.set(Math.round((1 - clamp(sub.shoveCd / T.shoveCd, 0, 1)) * 20) * 5 + '%'); this.cdShoveReady.set(sub.shoveCd <= 0);
    this.cdDodgeKey.set(f.glyph('dodge')); this.cdShoveKey.set(f.glyph('attack'));

    // ---- meters ----
    this.updateMeters(w, sub, f.me === sub.id);

    // ---- minimap (15 Hz) ----
    this.miniWrap.set(set.minimap && !this.mapOpen);
    this.miniAcc += f.dt;
    if (set.minimap && !this.mapOpen && this.miniAcc >= 0.066) { this.miniAcc = 0; this.mini.draw(w, f.me, f.watch, f.view.camYaw, now); }
    if (this.mapOpen) this.bigMap.draw(w, f.me, f.watch, f.view.camYaw, now);

    // ---- markers ----
    this.updateMarkers(w, me, f, live && !spectating);

    // ---- practice ----
    const tut = ms.tut;
    if (tut && ms.phase !== 'intro') {
      this.tut.set(true);
      const key = tut.step + f.device;
      if (key !== this.tutKey) {
        this.tutKey = key;
        const st = PRACTICE_STEPS[Math.min(tut.step, PRACTICE_STEPS.length - 1)];
        this.tutStep.set(`STEP ${Math.min(tut.step + 1, PRACTICE_STEPS.length)} / ${PRACTICE_STEPS.length}`);
        this.tutTitle.set(up(st.title));
        const tok: Record<string, string> = { E: f.glyph('interact'), Q: f.glyph('gear'), LMB: f.glyph('attack'), R: f.glyph('rotate') };
        this.tutBody.innerHTML = esc(st.body).replace(/\[(E|Q|LMB|R)\]/g, (_m, k) => `<span class="key sm">${esc(tok[k])}</span>`);
      }
    } else this.tut.set(false);

    // ---- full table ----
    if (this.scoresOpen) { this.scoreAcc += f.dt; if (this.scoreAcc >= 0.25) { this.scoreAcc = 0; this.updateScores(w, f.me); } }
  }

  private order: Shopper[] = [];
  private updateStandings(w: World, meId: number) {
    const lss = w.mode === 'lss';
    const n = w.shoppers.length, me = w.shoppers[meId];
    const ord = this.order; ord.length = 0;
    for (const s of w.shoppers) ord.push(s);
    if (lss) {
      // most recent eliminations first, then the local player
      ord.sort((a, b) => (b.outAt - a.outAt) || a.id - b.id);
      const alive = w.aliveCount();
      this.standHead.set(`${alive} OF ${n} STANDING`);
      let k = 0;
      for (const s of ord) {
        if (s.state !== 'out' || k >= 5) continue;
        const r = this.rows[k++];
        r.vis.set(true); r.rank.set(ordinal(s.place || alive + 1).toUpperCase()); r.chip.set(chipCss(s.id)); r.name.set(s.id === meId ? 'YOU' : up(s.name));
        r.split.set(CAUSE[s.cause] ?? up(s.cause)); r.total.set('OUT'); r.me.set(s.id === meId); r.out.set(true);
      }
      if (me.state !== 'out') {
        const r = this.rows[k++];
        r.vis.set(true); r.rank.set('—'); r.chip.set(chipCss(meId)); r.name.set('YOU'); r.split.set(`${me.stat.kos} KO`); r.total.set('IN'); r.me.set(true); r.out.set(false);
      }
      for (; k < this.rows.length; k++) this.rows[k].vis.set(false);
      this.placeNum.set(me.state === 'out' ? ordinal(me.place || alive + 1).toUpperCase() : 'ALIVE'); this.placeOf.set(me.state === 'out' ? `OF ${n}` : `${me.stat.kos} KO`);
      this.gap.set(`${me.score} ${me.score === 1 ? 'BOX' : 'BOXES'} HELD`);
      return;
    }
    ord.sort((a, b) => b.score - a.score || a.id - b.id);
    this.standHead.set('STANDINGS');
    let myIdx = 0;
    for (let i = 0; i < n; i++) if (ord[i].id === meId) myIdx = i;
    let higher = 0; for (const s of ord) if (s.score > me.score) higher++;
    const place = higher + 1;
    this.placeNum.set(ordinal(place).toUpperCase()); this.placeOf.set(`OF ${n}`);
    if (n < 2) this.gap.set('SOLO FLOOR');
    else if (place === 1) {
      const second = ord[0].id === meId ? ord[1] : ord[0];
      const d = me.score - second.score;
      this.gap.set(d === 0 ? `LEVEL WITH ${up(second.name)}` : `+${d} OVER ${up(second.name)}`);
    } else this.gap.set(`−${ord[0].score - me.score} TO ${up(ord[0].name)}`);
    const top = Math.min(n, myIdx < 5 ? 5 : 5);
    let k = 0;
    const put = (s: Shopper, idx: number) => {
      const r = this.rows[k++];
      let rank = 1; for (const o of ord) if (o.score > s.score) rank++;
      r.vis.set(true); r.rank.set(rank); r.chip.set(chipCss(s.id)); r.name.set(s.id === meId ? 'YOU' : up(s.name));
      r.total.set(s.score); r.split.set(s.id === meId ? `${s.sTote}·${s.sCart}·${s.sBin}` : ''); r.me.set(s.id === meId); r.out.set(false);
      void idx;
    };
    for (let i = 0; i < top; i++) put(ord[i], i);
    if (myIdx >= 5) put(ord[myIdx], myIdx);
    for (; k < this.rows.length; k++) this.rows[k].vis.set(false);
  }

  private updateFeed(now: number) {
    this.feedDirty = false;
    while (this.feed.length && this.feed[this.feed.length - 1].until < now) this.feed.pop();
    for (let i = 0; i < this.feedEls.length; i++) {
      const e = this.feedEls[i], it = this.feed[i];
      e.vis.set(!!it);
      if (it && e.html !== it.html) { e.html = it.html; e.root.innerHTML = it.html; }
    }
  }

  private updateAlerts(w: World, f: FrameInfo, me: Shopper, now: number) {
    const list = this.alertList; list.length = 0;
    const ms = w.ms, live = ms.phase === 'play';
    for (let i = this.timed.length - 1; i >= 0; i--) if (this.timed[i].until < now) this.timed.splice(i, 1);
    if (live && me.state !== 'out') {
      // theft in progress on the tagged cart
      if (me.cartId >= 0) {
        const c = w.carts[me.cartId];
        if (c.thief >= 0 && c.thief !== me.id) {
          const th = w.shoppers[c.thief];
          const pr = th.act && th.act.kind === 'retag' ? th.act.t / th.act.dur : 0;
          list.push({ key: 'thief', text: `${this.name(th.id)} IS RETAGGING YOUR CART`, tone: 2, icon: 'cart', val: '', meter: pr, until: 0, pri: 0 });
        }
      }
      const d = deptAt(me.x, me.y);
      if (w.closed[d]) list.push({ key: 'leave', text: 'LEAVE NOW · THIS FLOOR IS CLOSED', tone: 2, icon: 'door', val: '−10/S', meter: -1, until: 0, pri: 0 });
      else if (w.warn[d] > 0) list.push({ key: 'closing-here', text: `${up(DEPT_SHORT[d])} IS CLOSING · FOLLOW THE ARROWS`, tone: 2, icon: 'door', val: mmss(w.warn[d]), meter: -1, until: 0, pri: 0 });
      if (ms.carpetOn) {
        const out = w.carpetR !== Infinity && Math.hypot(me.x - 42, me.y - 42) > w.carpetR;
        list.push(out ? { key: 'carpet', text: 'GET ON THE RED CARPET', tone: 2, icon: 'rocket', val: '−10/S', meter: -1, until: 0, pri: 0 }
          : { key: 'carpet', text: 'RED CARPET IS SHRINKING', tone: 0, icon: 'rocket', val: w.carpetR > 0 ? w.carpetR.toFixed(1) + ' M' : '0 M', meter: -1, until: 0, pri: 3 });
      }
      // other departments on warning
      let a = -1, b = -1, t = 0;
      for (let i = 0; i < 9; i++) if (w.warn[i] > 0 && i !== d) { if (a < 0) a = i; else if (b < 0) b = i; t = w.warn[i]; }
      if (a >= 0 && !(w.warn[d] > 0)) list.push({ key: 'closing', text: `${up(DEPT_SHORT[a])}${b >= 0 ? ' + ' + up(DEPT_SHORT[b]) : ''} CLOSING`, tone: 0, icon: 'lock', val: mmss(t), meter: -1, until: 0, pri: 4 });
      if (ms.restockIn >= 0) list.push({ key: 'restock-in', text: 'RESTOCK INCOMING · DEMO COURT', tone: 1, icon: 'rocket', val: mmss(ms.restockIn), meter: -1, until: 0, pri: 3 });
      if (me.cartId < 0 && me.state === 'foot' && now - this.stolenAt > 6) list.push({ key: 'nocart', text: 'NO CART · PULL ONE FROM ANY RETURN RACK', tone: 0, icon: 'cart', val: '', meter: -1, until: 0, pri: 8 });
    }
    for (const a of this.timed) list.push(a);
    list.sort((x, y) => x.pri - y.pri);
    for (let i = 0; i < this.alertEls.length; i++) {
      const e = this.alertEls[i], a = list[i];
      e.vis.set(!!a);
      if (!a) continue;
      e.tone.set(a.tone); if (e.root.dataset.tone !== String(a.tone)) e.root.dataset.tone = String(a.tone);
      if (e.icName !== a.icon) { e.icName = a.icon; setIco(e.ic, a.icon); }
      e.text.set(a.text);
      e.valVis.set(a.val !== ''); if (a.val) e.val.set(a.val);
      e.meter.set(a.meter >= 0);
      if (a.meter >= 0) { const n = Math.round(a.meter * e.segs.length); for (let k = 0; k < e.segs.length; k++) e.segs[k].set(k < n); }
    }
    void f;
  }

  private updateCentre(w: World, s: Shopper, f: FrameInfo) {
    const mode = s.preview ? 'build' : s.state === 'cart' || s.state === 'ride' ? 'drive' : s.aiming ? 'aim' : s.brace ? 'brace' : 'foot';
    this.ret.set(mode); if (this.ret.el.dataset.mode !== mode) this.ret.el.dataset.mode = mode;
    const act = s.act;
    // hold ring
    if (act && act.dur > 0) {
      this.ringVis.set(true);
      const q = Math.round(clamp(act.t / act.dur, 0, 1) * 60);
      if (q !== this.ringLast) { this.ringLast = q; this.ring.setAttribute('stroke-dashoffset', (263.9 * (1 - q / 60)).toFixed(1)); }
    } else { this.ringVis.set(false); this.ringLast = -1; }

    const pv = s.preview;
    if (pv) {
      this.prompt.set(false); this.pv.set(true);
      const kind = ITEMS[w.items[pv.item].kind].build!;
      if (this.pvIcName !== kind) { this.pvIcName = kind; setIco(this.pvIc, kind); }
      this.pvName.set(up(PIECES[kind].name));
      const building = !!act && act.kind === 'build';
      this.pvBad.set(!pv.ok && !building);
      this.pvState.set(building ? 'BUILDING — HOLD STILL' : pv.ok ? 'CLEAR TO BUILD' : up(pv.reason || 'BLOCKED'));
      this.pvHint.set(building ? `${f.glyph('gear')}  CANCEL` : `${f.glyph('interact')}  BUILD     ${f.glyph('rotate')}  ROTATE     ${f.glyph('gear')}  CANCEL`);
      return;
    }
    this.pv.set(false);
    const v = s.verb;
    if (act && act.kind !== 'build') {
      this.prompt.set(true); this.pKeyVis.set(false);
      let lab = ACT_LABEL[act.kind] ?? up(act.kind);
      if (act.kind === 'retag' && w.carts[act.a] && w.carts[act.a].owner < 0) lab = 'TAGGING';
      this.pLabel.set(lab);
      this.pBlockVis.set(false); this.pAltVis.set(false);
      this.pNameVis.set(!!v && !!v.name); if (v && v.name) this.pName.set(up(v.name));
      return;
    }
    if (s.state === 'ride') {
      this.prompt.set(true); this.pKeyVis.set(true); this.pKey.set(f.glyph('release')); this.pLabel.set('CLIMB OUT');
      this.pBlockVis.set(false); this.pAltVis.set(false); this.pNameVis.set(false);
      return;
    }
    if (!v) { this.prompt.set(false); return; }
    this.prompt.set(true);
    const hasLabel = !!v.label && !v.blocked;
    (this.pKey.el.parentElement as HTMLElement).classList.toggle('off', !hasLabel);
    if (hasLabel) { this.pKeyVis.set(true); this.pKey.set(f.glyph('interact')); this.pLabel.set(up(v.label)); }
    this.pBlockVis.set(!!v.blocked); if (v.blocked) this.pBlock.set(up(v.blocked));
    this.pNameVis.set(!!v.name); if (v.name) this.pName.set(up(v.name));
    let alt = v.alt ?? '';
    if (alt) alt = alt.replace(/^Q\b/, f.glyph('gear')).replace(/Hold X/, 'Hold ' + f.glyph('dismantle'));
    this.pAltVis.set(!!alt); if (alt) this.pAlt.set(up(alt));
  }

  private updateMeters(w: World, s: Shopper, own: boolean) {
    // tote: each box takes as many of the four slots as its bulk
    let used = 0;
    for (let i = 0; i < this.toteCells.length; i++) {
      const c = this.toteCells[i], id = s.tote[i];
      if (id === undefined) { c.vis.set(false); continue; }
      const kind: ItemKind = w.items[id].kind, bulk = ITEMS[kind].bulk;
      used += bulk;
      c.vis.set(true); c.grow.set(bulk);
      if (c.kind !== kind) { c.kind = kind; setIco(c.ic, kind); }
    }
    this.toteCount.set(`${used}/${T.toteCap}`); this.toteFull.set(used >= T.toteCap);
    // cart
    const c = s.cartId >= 0 ? w.carts[s.cartId] : null;
    const cb = c ? w.bulkOf(c.items) : 0;
    for (let i = 0; i < this.cartCells.length; i++) this.cartCells[i].set(i < cb);
    this.cartCount.set(c ? `${cb}/${T.cartCap}` : '—');
    let status: string, bad = false;
    if (!c) {
      bad = true;
      status = own && this.stolenBy >= 0 && this.now - this.stolenAt < 20 ? `STOLEN BY ${this.name(this.stolenBy)}` : 'NO CART';
    } else if (s.state === 'cart') status = cb >= T.cartCap ? 'IN HAND · FULL' : 'IN HAND';
    else if (c.thief >= 0) { status = 'BEING RETAGGED'; bad = true; }
    else status = `PARKED · ${Math.round(Math.hypot(c.x - s.x, c.y - s.y))} M`;
    this.cartStatus.set(status); this.cartBad.set(bad);
    // bin
    const bin = w.binOf(s.id);
    this.binWrap.set(!!bin);
    if (bin) { const bb = w.bulkOf(bin.items); for (let i = 0; i < this.binCells.length; i++) this.binCells[i].set(i < bb); this.binCount.set(`${bb}/${T.binCap}`); }
    const pc = w.pieceCount(s.id);
    this.pieceWrap.set(pc > 0);
    for (let i = 0; i < this.piecePips.length; i++) this.piecePips[i].set(i < pc);
  }

  // markers that land on the same patch of screen stack downward instead of sitting on each other
  private placed: number[] = [];
  private settle(m: Marker, f: FrameInfo, px: number, py: number) {
    const em = 16 * clamp(Math.min(f.view.width / 1600, f.view.height / 900), 0.58, 1.7) * this.host.settings.hudScale;
    const pl = this.placed;
    for (let pass = 0; pass < 3; pass++) {
      let hit = false;
      for (let i = 0; i < pl.length; i += 2) if (Math.abs(pl[i] - px) < em * 6.5 && Math.abs(pl[i + 1] - py) < em * 2.1) { py = pl[i + 1] + em * 2.2; hit = true; }
      if (!hit) break;
    }
    pl.push(px, py);
    m.pos.set(`translate(${px.toFixed(0)}px,${py.toFixed(0)}px)`);
  }
  private place(m: Marker, f: FrameInfo, x: number, y: number, z: number): boolean {
    const v = f.view, p = this.prj;
    const front = v.project(x, y, z, p);
    const W = v.width, H = v.height, mx = W * 0.07, my = H * 0.12;
    let px = p.x, py = p.y;
    if (front && px > mx && px < W - mx && py > my && py < H - my) { m.arrowVis.set(false); this.settle(m, f, px, py); return true; }
    // clamp to a screen-edge ellipse along the direction of the target
    let dx = px - W / 2, dy = py - H / 2;
    if (!front) { dx = -dx; dy = -dy; if (Math.abs(dx) < 1 && Math.abs(dy) < 1) dy = 1; }
    const ang = Math.atan2(dy, dx);
    const rx = W / 2 - mx, ry = H / 2 - my;
    // an ellipse, not a box: edge markers stay out of the corner panels
    const k = 1 / Math.hypot(Math.cos(ang) / rx, Math.sin(ang) / (ry * 0.9));
    px = W / 2 + Math.cos(ang) * k; py = H / 2 + Math.sin(ang) * k;
    m.arrowVis.set(true);
    m.arrowRot.set(`rotate(${(ang + Math.PI / 2).toFixed(2)}rad) translateY(-2.1em)`);
    this.settle(m, f, px, py);
    return false;
  }
  private updateMarkers(w: World, me: Shopper, f: FrameInfo, on: boolean) {
    this.placed.length = 0;
    const c = me.cartId >= 0 ? w.carts[me.cartId] : null;
    if (on && c && me.state !== 'cart' && me.state !== 'ko') {
      const d = Math.hypot(c.x - me.x, c.y - me.y);
      const far = d > 6;
      this.mCart.vis.set(true);
      const inside = this.place(this.mCart, f, c.x, c.y, c.z + 1.55);
      this.mCart.label.set(far || !inside ? Math.round(d) + ' M' : 'YOURS');
      // thief marker
      if (c.thief >= 0 && c.thief !== me.id) { const th = w.shoppers[c.thief]; this.mThief.vis.set(true); this.place(this.mThief, f, th.x, th.y, th.z + 2.25); this.mThief.label.set('THIEF'); }
      else this.mThief.vis.set(false);
    } else { this.mCart.vis.set(false); this.mThief.vis.set(false); }
    const bin = on ? w.binOf(me.id) : null;
    if (bin && Math.hypot(bin.x - me.x, bin.y - me.y) > 8) {
      this.mBin.vis.set(true); this.place(this.mBin, f, bin.x, bin.y, 1.6);
      this.mBin.label.set(Math.round(Math.hypot(bin.x - me.x, bin.y - me.y)) + ' M');
    } else this.mBin.vis.set(false);
  }

  private scoreSig = '';
  private updateScores(w: World, meId: number) {
    const lss = w.mode === 'lss';
    const ord = w.shoppers.slice();
    if (lss) ord.sort((a, b) => (a.state === 'out' ? a.place || 99 : 0) - (b.state === 'out' ? b.place || 99 : 0) || b.stat.kos - a.stat.kos || a.id - b.id);
    else ord.sort((a, b) => b.score - a.score || a.id - b.id);
    let html = '';
    ord.forEach((s, i) => {
      let rank = 1; if (!lss) for (const o of ord) if (o.score > s.score) rank++;
      const meCls = s.id === meId ? ' is-me' : '';
      if (lss) html += `<div class="trow${meCls}${s.state === 'out' ? ' is-out' : ''}"><span class="tc r">${s.state === 'out' ? ordinal(s.place || 0).toUpperCase() : '—'}</span><span class="tc n"><i class="chip" style="background:${chipCss(s.id)}"></i>${esc(s.id === meId ? 'YOU' : up(s.name))}</span><span class="tc w">${s.state === 'out' ? esc(CAUSE[s.cause] ?? up(s.cause)) : 'STANDING'}</span><span class="tc">${s.stat.kos}</span><span class="tc t">${s.score}</span></div>`;
      else html += `<div class="trow${meCls}"><span class="tc r">${rank}</span><span class="tc n"><i class="chip" style="background:${chipCss(s.id)}"></i>${esc(s.id === meId ? 'YOU' : up(s.name))}</span><span class="tc">${s.sTote}</span><span class="tc">${s.sCart}</span><span class="tc">${s.sBin}</span><span class="tc t">${s.score}</span></div>`;
      void i;
    });
    if (html !== this.scoreSig) {
      this.scoreSig = html; this.scoreBody.innerHTML = html;
      this.scoreHead.innerHTML = lss
        ? '<span class="tc r">PLACE</span><span class="tc n">SHOPPER</span><span class="tc w">STATUS</span><span class="tc">KO</span><span class="tc t">BOXES</span>'
        : '<span class="tc r">#</span><span class="tc n">SHOPPER</span><span class="tc">TOTE</span><span class="tc">CART</span><span class="tc">BIN</span><span class="tc t">TOTAL</span>';
      this.scoreHead.classList.toggle('lss', lss); this.scoreBody.classList.toggle('lss', lss);
    }
  }
}

// ---------- PA captions + toasts (live on every screen) ----------
export class Captions {
  private wrap: HTMLElement; private box: HTMLElement; private who: Txt; private text: Txt; private vis: Vis;
  private queue: { text: string; kind: string }[] = [];
  private until = 0; private now = 0;
  private toastEl: HTMLElement; private toastVis: Vis; private toastTxt: Txt; private toastUntil = 0;
  constructor(parent: HTMLElement, private host: UiHost) {
    this.wrap = div('caps', parent);
    this.box = div('cap off', this.wrap); this.vis = new Vis(this.box);
    const w = span('cap-who', this.box); ico('speaker', '', w); this.who = new Txt(span('', w, 'PA'));
    this.text = new Txt(span('cap-text', this.box));
    this.toastEl = div('toast off', this.wrap); this.toastVis = new Vis(this.toastEl); this.toastTxt = new Txt(this.toastEl);
  }
  push(text: string, kind: string) { if (!text) return; if (this.queue.length > 3) this.queue.shift(); this.queue.push({ text, kind }); }
  toast(text: string) { this.toastTxt.set(text); this.toastVis.set(true); this.toastUntil = this.now + 3.2; }
  clear() { this.queue.length = 0; this.until = 0; this.vis.set(false); }
  tick(dt: number) {
    this.now += dt;
    const set = this.host.settings;
    if (this.box.dataset.size !== String(set.captionSize)) this.box.dataset.size = String(set.captionSize);
    if (this.now >= this.until) {
      const n = this.queue.shift();
      if (n && set.captions) {
        this.who.set(n.kind === 'tutorial' ? 'COACH' : n.kind === 'closure' ? 'PA · CLOSING' : n.kind === 'alert' ? 'PA · FLOOR' : 'PA');
        if (this.box.dataset.kind !== n.kind) this.box.dataset.kind = n.kind;
        this.text.set(n.text);
        const dur = clamp(1.6 + n.text.length * 0.055, 2.4, 6.5);
        this.until = this.now + (this.queue.length ? Math.min(dur, 3) : dur);
        this.vis.set(true);
      } else if (this.vis.on) this.vis.set(false);
    }
    if (this.toastVis.on && this.now > this.toastUntil) this.toastVis.set(false);
  }
}
void el;

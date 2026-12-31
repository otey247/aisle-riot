// In-match HUD: type and pictograms laid straight over the floor, anchored to the four corners, with a compass
// strip up top. Nothing here owns a slab of the screen. Every write to the DOM is diffed.
import type { World } from '../../sim/world';
import type { SimEvent, Shopper, Cart, Piece, WheelAction, Focus, SegKind } from '../../sim/state';
import { Loc } from '../../sim/state';
import { T, ITEMS, PIECES, CONTESTANTS, D, ItemKind } from '../../sim/defs';
import { deptAt } from '../../sim/map';
import { roomShort } from '../../sim/floor';
import { usableItems, handlePos } from '../../sim/interact';
import { launchVz, newArc, trace } from '../../sim/ramps';
import { PRACTICE_STEPS, counted } from '../../sim/modes';
import { FOOT, LIP, RUN, alongOf, course, sideOf } from '../../sim/bigjump';
import { frontRunner, segName, roomName } from '../../sim/segments';
import { temper } from '../../sim/temper';
import type { FrameInfo, UiHost } from '../api';
import { MODE_INFO } from '../api';
import { ordinal } from '../settings';
import { div, span, el, Txt, Flag, Sty, Vis, clamp, mmss, mmssFloor } from './dom';
import { ico, setIco } from './icons';
import { StoreMapView } from './minimap';
import { capBus, type VoCaption } from '../vo/captions';
import { Coach } from './coach';
import { notices, turns, type Turns } from './notices';
import { Tells } from './tells';
import { skipAhead, SKIP_ARM } from './skip';

export const chipCss = (id: number) => { const c = CONTESTANTS[id % CONTESTANTS.length]; return `hsl(${c.hue} ${c.sat}% ${c.lit}%)`; };
const up = (s: string) => s.toUpperCase();
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const ACT_LABEL: Record<string, string> = {
  sweep: 'SWEEPING', retag: 'RETAGGING', snatch: 'SNATCHING', load: 'LOADING CART', binload: 'STOCKING BIN', bintake: 'TAKING',
  rack: 'PULLING A CART', open: 'OPENING', build: 'BUILDING', dismantle: 'DISMANTLING', cord: 'PULLING',
};
const GADGET_NAME: Record<string, string> = { bat: 'FOAM BAT', blaster: 'FOAM BLASTER', balls: 'DODGEBALLS', noodle: 'MEGA NOODLE', gunk: 'GUNK BALLOONS', marbles: 'BAG OF MARBLES' };
const CAUSE: Record<string, string> = {
  shove: 'SHOVE', bat: 'FOAM BAT', dart: 'FOAM DART', blaster: 'FOAM DART', ball: 'DODGEBALL', balls: 'DODGEBALL', dodgeball: 'DODGEBALL', cart: 'CART', ride: 'RIDE-ON', 'ride-on': 'RIDE-ON', 'closing time': 'CLOSING TIME', impact: 'CART',
  jab: 'PUNCHES', haymaker: 'HAYMAKER', charge: 'CHARGE', tackle: 'FLYING TACKLE', homer: 'HOME RUN', noodle: 'MEGA NOODLE', gunk: 'GUNK', marbles: 'MARBLES', ram: 'CART RAM', slip: 'SLIPPED', bowl: 'BOWLED OVER', crash: 'CART CRASH', slam: 'LANDED ON', left: 'LEFT THE SHOW',
};
// what the attack button does right now
const ATK_LABEL: Record<string, string> = { bat: 'SWING', blaster: 'FIRE', balls: 'THROW', noodle: 'WHIP', gunk: 'LOB', marbles: 'SCATTER' };
const DOWN_CAUSE: Record<string, string> = { haymaker: 'HAYMAKER', charge: 'CHARGE', tackle: 'TACKLE', ram: 'CART', bat: 'FOAM BAT', homer: 'HOME RUN', noodle: 'NOODLE TRIP', gunk: 'GUNK', marbles: 'MARBLES', dodgeball: 'DODGEBALL', blaster: 'FOAM DARTS', crash: 'CART CRASH', bowl: 'BOWLED OVER', slam: 'LANDED ON', wipeout: 'WIPEOUT' };
// what would have stopped it: said under DOWN, twice each at most, with {action} tokens
const LESSONS: Record<string, string> = {
  haymaker: '{brace} GUARD STOPS PUNCHES', tackle: '{brace} GUARD BOUNCES A TACKLE', noodle: '{brace} GUARD SHRUGS OFF A NOODLE', bat: '{brace} GUARD OR {dodge} DODGE THE SWING',
  charge: '{dodge} DODGE IT · A CHARGE GOES THROUGH A GUARD', homer: '{dodge} DODGE IT · NO GUARD HOLDS A HOME RUN', ram: '{dodge} DODGE OFF THE CART\'S LINE',
  dodgeball: '{brace} GUARD LATE AND YOU CATCH IT', blaster: '{brace} GUARD, OR PUT A SHELF IN BETWEEN', gunk: 'WALK THROUGH GUNK AND YOU STAY UP', marbles: 'GO ROUND MARBLES, NOT THROUGH',
  slam: '{dodge} DODGE OUT FROM UNDER A FLYING CART', wipeout: 'START A TRICK RIGHT OFF THE LIP, NOT ON THE WAY DOWN',
  bowl: 'THEY WERE KNOCKED INTO YOU', crash: '{dodge} BRAKES BEFORE A CRASH',
};
// one-time move tips: id → text with {action} tokens, shown as a neutral chip in the alert stack
const MOVE_TIPS: Record<string, string> = {
  combo: 'TAP {attack} ×3 · JAB, JAB, HAYMAKER',
  charge: 'HOLD {attack} · A CHARGE BREAKS A GUARD',
  tackle: 'SPRINT + {attack} · FLYING TACKLE',
  lock: 'HOLD {brace} · GUARD AND LOCK ON · FLICK R-STICK TO SWITCH',
  lockTouch: 'HOLD {brace} · GUARD AND LOCK ON',
  guard: 'HOLD {brace} · GUARD STOPS JABS FROM THE FRONT',
  taunt: '{taunt} · TAUNT AFTER A WIN FOR +10 COMPOSURE',
  boost: '{attack} · KICK-OFF BOOST · RAM ANYONE IN THE WAY',
  ramp: 'LAUNCH RAMP · DRIVE A CART UP IT FOR A FREQUENT FLYER STAMP',
  bigjump: '{attack} WHILE YOU ARE ON THE RAMP · A KICK-OFF THERE IS WORTH FOUR METRES',
  trick: 'IN THE AIR · {taunt} THROWS A TRICK · LAND IT FOR DOUBLE',
  stand: 'TRY ME STANDS · FREE WEAPONS · {interact} GRABS ONE, EVEN FROM A CART',
  rattled: 'THEY ARE SEEING STARS · ONE MORE WEAPON HIT FLOORS THEM',
  caught: 'GUARD JUST BEFORE A DODGEBALL LANDS · CATCH IT AND IT IS YOURS',
  loose: 'DRIVER DOWN · HOLD {interact} ON THE HANDLE · THEIR CART IN ONE SECOND',
  gold: 'HANDS FULL · {attack} SWINGS THE BOX · {interact} PUTS IT DOWN',
};

const SEG_ICON: Record<SegKind, string> = { golden: 'prize', bounty: 'bounty', lights: 'bulb', cord: 'cord', jump: 'jump' };
const wearMeta = (n: number) => (n <= 0 ? 'WORN OUT' : n === 1 ? 'LAST HIT' : n + ' HITS LEFT');
// compass geometry: em per degree, window half-width in degrees
const CMP_EM = 0.2, CMP_HALF = 66;
const HOT = 5; // hands, gadget, three kit slots
/** seconds our own knockout owns the top of the screen (the plate's run): tips wait it out */
const KO_CALL = 2.2;

interface Alert { key: string; text: string; tone: number; icon: string; val: string; meter: number; until: number; pri: number; }
interface AlertEl { root: HTMLElement; vis: Vis; ic: HTMLElement; icName: string; text: Txt; val: Txt; valVis: Vis; meter: Vis; segs: Flag[]; }
interface Row { root: HTMLElement; vis: Vis; rank: Txt; chip: Sty; name: Txt; total: Txt; me: Flag; out: Flag; }
interface FeedItem { html: string; until: number; }
interface Marker { root: HTMLElement; vis: Vis; pos: Sty; arrow: HTMLElement; arrowVis: Vis; arrowRot: Sty; label: Txt; ic: HTMLElement; icName: string; }
interface CmpMark { root: HTMLElement; vis: Vis; pos: Sty; edge: Flag; ic: HTMLElement; icName: string; dist: Txt; tone: Flag; show: Flag; }
interface HotSlot {
  root: HTMLElement; ic: HTMLElement; icName: string; sel: Flag; empty: Flag; stow: Flag; key: Txt;
  cnt: Txt; cntVis: Vis; pipWrap: Vis; pips: { vis: Vis; on: Flag }[]; rl: Vis; rlFill: Sty; rlWear: Flag;
}
// reload: 0..1 progress of a reload, or -1. wear: 0..1 of a foam weapon's life left, or -1.
interface HotState { icon: string; name: string; meta: string; count: number; sel: boolean; stow: boolean; pipN: number; pipOn: number; reload: number; wear: number; act: WheelAction | null; }

export class Hud {
  root: HTMLElement;
  private rootVis: Vis; private scale: Sty; private paused: Flag;
  private now = 0;
  private w: World | null = null;
  private me = 0;

  // top-left
  private tlMode: Txt; private clockEl: HTMLElement; private clockTime: Txt; private left: Txt; private leftLab: Txt;
  private clockSub: Txt; private clockSubVis: Vis; private clockIc: HTMLElement; private clockIcName = '';
  private rankRow: Vis; private placeNum: Txt; private totNum: Txt; private totNumEl: HTMLElement; private totUnit: Txt; private gap: Txt; private fly: HTMLElement;
  private splitRow: Vis; private sTote: Txt; private sCart: Txt; private sBin: Txt; private sPrize: Txt; private sPrizeVis: Vis;
  private rival: Vis; private rivalChip: Sty; private rivalName: Txt;
  private shown = -1; private target = 0; private stepAcc = 0;
  // compass
  private cmpTrack: Sty; private cmpMarks: CmpMark[] = []; private cmpVis: Vis;
  // standings
  private rows: Row[] = []; private standAcc = 1; private standVis: Vis;
  private feedEls: { root: HTMLElement; vis: Vis; html: string }[] = []; private feed: FeedItem[] = []; private feedDirty = true;
  // alerts
  private readonly turns: Turns = { urgent: 0, card: true, rest: 0, coach: true };
  private alertEls: AlertEl[] = []; private timed: Alert[] = []; private alertAcc = 1; private alertList: Alert[] = [];
  // the show card: what the host has called, how long is left, and what it means for you
  private card: Vis; private cardEl: HTMLElement; private cardOn: Flag; private cardIc: HTMLElement; private cardIcName = ''; private cardT: Txt; private cardV: Txt; private cardVVis: Vis;
  private cardS: Txt; private cardMe: Flag; private cardBad: Flag; private cardM: Vis; private cardSegs: { vis: Vis; on: Flag }[] = []; private cardBig: Flag; private goldAt = -99;
  // centre
  private centre: Vis; private ret: HTMLElement; private ring: SVGCircleElement; private ringVis: Vis; private ringLast = -1;
  private prompt: Vis; private promptPos: Sty; private pRow: Vis; private pKey: Txt; private pKeyVis: Vis; private pLabel: Txt; private pName: Txt; private pNameVis: Vis;
  private pBlock: Txt; private pBlockVis: Vis; private pAlt: HTMLElement; private pAltVis: Vis; private pAltSig = '';
  private ax = 0; private ay = 0; private anchored = false;
  private pv: Vis; private pvIc: HTMLElement; private pvIcName = ''; private pvName: Txt; private pvState: Txt; private pvBad: Flag; private pvHint: HTMLElement; private pvSig = '';
  private hitmark: HTMLElement;
  private hits: { el: HTMLElement; from: number; t: number }[] = [];
  // big numerals / banners
  private big: HTMLElement; private bigTxt: Txt; private bigSub: Txt;
  private ko: Vis; private koTitle: Txt; private koSub: Txt;
  private spec: Vis; private specName: Txt; private specChip: Sty; private specHint!: HTMLElement; private specKey = ''; private specFill!: Sty;
  // bottom-left
  private compNum: Txt; private compFill: Sty; private compLow: Flag; private compState: Txt; private compStateVis: Vis;
  private cdDodge: Sty; private cdShove: Sty; private cdDodgeReady: Flag; private cdShoveReady: Flag; private cdDodgeKey: Txt; private cdShoveKey: Txt; private cdShoveLab: Txt;
  private mini: StoreMapView; private miniWrap: Vis; private miniAcc = 1;
  // bottom-right
  private toteCells: { root: HTMLElement; vis: Vis; ic: HTMLElement; kind: string }[] = []; private toteCount: Txt; private toteFull: Flag;
  private cartCount: Txt; private cartStatus: Txt; private cartBad: Flag; private cartFull: Flag;
  private clockShort!: Flag; private specFlag!: Flag;
  private hotIdle: Flag; private hotKey = ''; private hotShow = 0;
  private binWrap: Vis; private binCount: Txt;
  private pieceWrap: Vis; private pieceCount: Txt;
  private hot: HotSlot[] = []; private hotState: HotState[] = []; private hotKinds: (ItemKind | null)[] = [null, null, null];
  private hotName: Txt; private hotMeta: Txt; private hotMore: Txt; private hotMoreVis: Vis; private gearKey: Txt; private hotAcc = 1;
  private stolenBy = -1; private stolenAt = -99; private elimAt = -99;
  // juice: score roll-up, grab fly-in, clock pulse, knockout banners
  private toteRow!: HTMLElement; private cartRow!: HTMLElement; private flyers: HTMLElement[] = []; private flyQ: SimEvent[] = [];
  private clockSec = -1; private koWas = false; private koBox!: HTMLElement;
  private elim!: Vis; private elimEl!: HTMLElement; private elimT!: Txt; private elimN!: Txt; private elimChip!: Sty; private elimAnim: Animation | null = null;
  /** until when our latest knockout is being called out; the feed line a showing plate holds back; a tip held for later */
  private koCallUntil = -99; private elimLine = ''; private tipLater = '';
  // markers
  private mCart: Marker; private mBin: Marker; private mThief: Marker; private mGoal: Marker; private mShow: Marker; private mRival: Marker; private mRamp: Marker; private calls: { m: Marker; id: number; till: number }[] = []; private arc = newArc(); private cartCue: Flag;
  // score feedback: where the last boxes went (TOTE / CART / BIN), who leads, our place
  private split = [0, 0, 0]; private tookAt = -99; private flyN!: HTMLElement; private flyL!: HTMLElement;
  private leadId = -1; private leadAt = -99; private placeWas = 0;
  // the floor coach: what a new contestant should do next (coach.ts)
  private coach: Coach;
  private prj = { x: 0, y: 0 }; private hp = { x: 0, y: 0 };
  // practice
  private tut: Vis; private tutStep: Txt; private tutTitle: Txt; private tutBody: HTMLElement; private tutKey = '';
  // overlays
  private scores: Vis; private scoreBody: HTMLElement; private scoresOpen = false; private scoreAcc = 1; private scoreHead: HTMLElement;
  private mapWrap: Vis; private bigMap: StoreMapView; private mapOpen = false;
  private device: 'kbm' | 'pad' = 'kbm';
  private glyph: (a: any) => string = () => '';
  // brawling
  private combo: Vis; private comboN: Txt; private comboL: Txt; private comboEl: HTMLElement; private comboUntil = -9; private comboBig: Flag;
  private chg: SVGCircleElement; private chgVis: Vis; private chgLast = -1; private chgHot: Flag;
  private down: Vis; private downFill: Sty; private downWord: Txt;
  private lock: Vis; private lockPos: Sty; private lockSoft: Flag; private lockName: Txt; private lockChip: Sty; private lockPips: Flag[] = []; private lockState: Txt; private lockStateVis: Vis; private lockInfo: Vis;
  private tells!: Tells;
  private downBy!: Vis; private downChip!: Sty; private downWho!: Txt; private downWhy!: Txt; private downTip!: Vis; private downTipHtml!: HTMLElement; private lessons = new Map<string, number>();
  private took: { by: number; k: string; n: number; t: number }[] = []; private koLog!: HTMLElement; private rectAcc = 1; private rectEls: HTMLElement[] = []; private rects: { x0: number; y0: number; x1: number; y1: number }[] = [];
  private cdX: Sty; private cdXReady: Flag; private cdXKey: Txt; private cdXLab: Txt; private cdXVis: Vis; private cdDodgeLab: Txt;
  private mapSide: Vis; private mapScoreHead: HTMLElement; private mapScoreBody: HTMLElement; private mapScores = false;
  private tipAt = -99; private tipSeen = new Set<string>(); private paidOnce = false;

  constructor(parent: HTMLElement, private host: UiHost) {
    const r = this.root = div('hud off', parent);
    this.rootVis = new Vis(r); this.rootVis.set(false);
    this.scale = new Sty(r, 'font-size'); this.paused = new Flag(r, 'is-paused');
    div('hud-scrim', r);

    // ---- top-left: mode, clock, shoppers, rank ----
    const tl = div('tl', r);
    this.tlMode = new Txt(div('tl-mode', tl, 'TOY RUN'));
    const row = div('tl-row', tl);
    const ck = this.clockEl = span('tl-clock', row);
    this.clockIc = ico('clock', '', ck); this.clockIcName = 'clock';
    this.clockTime = new Txt(span('tl-time', ck, '10:00')); this.clockShort = new Flag(this.clockTime.el, 'short');
    const lf = span('tl-left', row); ico('person', '', lf);
    this.left = new Txt(span('tl-left-n', lf, '16')); this.leftLab = new Txt(span('tl-left-l', lf, ''));
    const cs = div('tl-sub tag-chip off', tl); this.clockSubVis = new Vis(cs); this.clockSub = new Txt(cs);
    const rk = div('tl-rank', tl); this.rankRow = new Vis(rk);
    this.placeNum = new Txt(span('tl-place', rk, '1ST'));
    const tt = span('tl-tot', rk);
    this.totNumEl = span('tl-total', tt, '0'); this.totNum = new Txt(this.totNumEl);
    this.totUnit = new Txt(span('tl-unit', tt, 'BOXES'));
    this.gap = new Txt(span('tl-gap', rk, ''));
    this.fly = span('tl-fly', rk); this.flyN = span('tl-fly-n', this.fly); this.flyL = span('tl-fly-l', this.fly);
    const sp = div('tl-split', tl); this.splitRow = new Vis(sp);
    const mk = (icon: string, lab: string) => { const c = span('tl-sp', sp); ico(icon, '', c); span('tl-sp-l', c, lab); return new Txt(span('tl-sp-n', c, '0')); };
    this.sTote = mk('tote', 'TOTE'); this.sCart = mk('cart', 'CART'); this.sBin = mk('bin', 'BIN'); this.sPrize = mk('prize', 'PRIZES'); this.sPrizeVis = new Vis(this.sPrize.el.parentElement!);
    const rv = div('tl-rival tag-chip off', tl); this.rival = new Vis(rv); ico('fist', '', rv); span('', rv, 'GRUDGE'); const rvc = span('chip', rv); this.rivalChip = new Sty(rvc, 'background'); this.rivalName = new Txt(span('', rv));
    // practice card rides under the block so it never collides with it
    const tu = div('tut off', tl); this.tut = new Vis(tu);
    const tuh = div('tut-h', tu); span('lab', tuh, 'PRACTICE AISLE'); this.tutStep = new Txt(span('tut-step', tuh));
    this.tutTitle = new Txt(div('tut-t', tu)); this.tutBody = div('tut-b', tu);
    this.coach = new Coach(tl, tu, host);

    // ---- compass ----
    const cmp = div('cmp', r); this.cmpVis = new Vis(cmp);
    const win = div('cmp-win', cmp);
    const track = div('cmp-track', win); this.cmpTrack = new Sty(track, 'transform');
    const NAMES = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    for (let d = -180; d <= 540; d += 15) {
      const x = ((d + 180) * CMP_EM).toFixed(2) + 'em';
      const m = ((d % 360) + 360) % 360;
      const slot = div('cmp-s', track); slot.style.left = x;
      if (m % 45 === 0) div(m % 90 === 0 ? 'cmp-lab card' : 'cmp-lab', slot, NAMES[m / 45]);
      else div('cmp-tick', slot);
    }
    div('cmp-needle', cmp);
    const marks = div('cmp-marks', cmp);
    for (let i = 0; i < 6; i++) {
      const m = div('cmp-m off', marks); const ic = ico('cart', '', m); const d = span('cmp-m-d', m);
      this.cmpMarks.push({ root: m, vis: new Vis(m), pos: new Sty(m, 'transform'), edge: new Flag(m, 'edge'), ic, icName: 'cart', dist: new Txt(d), tone: new Flag(m, 'alarm'), show: new Flag(m, 'show') });
    }

    // ---- show card ----
    const sc0 = this.cardEl = div('showc off', r); this.card = new Vis(sc0); this.cardBig = new Flag(sc0, 'big-in'); this.cardOn = new Flag(r, 'show-on');
    const sch = div('showc-h', sc0); this.cardIc = ico('prize', '', sch); this.cardT = new Txt(span('showc-t', sch)); const scv = span('showc-v', sch); this.cardV = new Txt(scv); this.cardVVis = new Vis(scv);
    const scs = div('showc-s', sc0); this.cardS = new Txt(span('', scs)); this.cardMe = new Flag(scs, 'me'); this.cardBad = new Flag(scs, 'bad');
    const scm = span('showc-m off', scs); this.cardM = new Vis(scm); for (let k = 0; k < 10; k++) { const e = span('showc-p', scm); this.cardSegs.push({ vis: new Vis(e), on: new Flag(e, 'on') }); }

    // ---- alerts ----
    const al = div('alerts', r);
    for (let i = 0; i < 4; i++) {
      const a = div('alert off', al);
      const ic = ico('cart', 'alert-ic', a);
      const text = span('alert-t', a);
      const meter = span('alert-m off', a); const segs: Flag[] = [];
      for (let k = 0; k < 8; k++) segs.push(new Flag(span('alert-seg', meter), 'on'));
      const val = span('alert-v off', a);
      this.alertEls.push({ root: a, vis: new Vis(a), ic, icName: '', text: new Txt(text), val: new Txt(val), valVis: new Vis(val), meter: new Vis(meter), segs });
    }

    // ---- top-right: map, standings, feed ----
    const tr = div('tr', r);
    const mw = div('mini', tr); this.miniWrap = new Vis(mw); this.mini = new StoreMapView(mw, false);
    const ml = div('mini-l', mw); span('mini-name', ml, 'THE BIG BOX'); span('mini-key', ml);
    const st = div('stand', tr); this.standVis = new Vis(st);
    for (let i = 0; i < 4; i++) {
      const rw = div('srow off', st);
      const rank = span('srow-r', rw); const chip = span('chip', rw); const name = span('srow-n', rw); const total = span('srow-t', rw);
      this.rows.push({ root: rw, vis: new Vis(rw), rank: new Txt(rank), chip: new Sty(chip, 'background'), name: new Txt(name), total: new Txt(total), me: new Flag(rw, 'is-me'), out: new Flag(rw, 'is-out') });
    }
    const feed = div('feed', tr);
    for (let i = 0; i < 4; i++) { const f = div('feed-row off', feed); this.feedEls.push({ root: f, vis: new Vis(f), html: '' }); }

    // ---- centre ----
    const c = div('centre', r); this.centre = new Vis(c);
    const ret = this.ret = div('ret', c); ret.dataset.mode = 'foot';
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
    // charge ring: fills while the attack is held, snaps bright when the move is ready
    {
      const sv = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      sv.setAttribute('viewBox', '0 0 100 100'); sv.setAttribute('class', 'chg off');
      const cb = document.createElementNS('http://www.w3.org/2000/svg', 'circle'); cb.setAttribute('cx', '50'); cb.setAttribute('cy', '50'); cb.setAttribute('r', '40'); cb.setAttribute('class', 'chg-bg');
      const cf = document.createElementNS('http://www.w3.org/2000/svg', 'circle'); cf.setAttribute('cx', '50'); cf.setAttribute('cy', '50'); cf.setAttribute('r', '40'); cf.setAttribute('class', 'chg-fg');
      cf.setAttribute('stroke-dasharray', '251.3'); cf.setAttribute('stroke-dashoffset', '251.3'); cf.setAttribute('transform', 'rotate(-90 50 50)');
      sv.appendChild(cb); sv.appendChild(cf); c.appendChild(sv);
      this.chg = cf; this.chgVis = new Vis(sv as unknown as HTMLElement); this.chgHot = new Flag(sv as unknown as HTMLElement, 'hot');
    }
    // combo counter: left of the reticle, out of the prompt's way
    const cmb = this.comboEl = div('combo off', c); this.combo = new Vis(cmb); this.comboBig = new Flag(cmb, 'fin');
    this.comboN = new Txt(span('combo-n', cmb)); this.comboL = new Txt(span('combo-l', cmb));
    // knocked flat: a word and a short get-up bar, nothing to mash
    const dn = div('downw off', c); this.down = new Vis(dn);
    this.downWord = new Txt(div('downw-t', dn, 'DOWN')); const db = div('downw-bar', dn); this.downFill = new Sty(div('downw-fill', db), 'width');
    // who did it and with what, and what would have stopped it (the first couple of times)
    const card = div('downw-c', dn), dby = div('downw-by off', card); this.downBy = new Vis(dby); this.downChip = new Sty(span('chip', dby), 'background'); this.downWho = new Txt(span('downw-n', dby)); this.downWhy = new Txt(span('downw-y', dby));
    this.downTipHtml = div('downw-tip off', card); this.downTip = new Vis(this.downTipHtml);

    // interaction prompt: key chip + verb, target name under it, pinned beside whatever is in focus
    const p = div('prompt off', c); this.prompt = new Vis(p); this.promptPos = new Sty(p, 'transform');
    const pr = div('prompt-row', p); this.pRow = new Vis(pr);
    const key = span('key', pr); this.pKey = new Txt(key); this.pKeyVis = new Vis(key);
    this.pLabel = new Txt(span('prompt-l', pr));
    const pb = div('prompt-block off', p); this.pBlockVis = new Vis(pb); ico('cross', '', pb); this.pBlock = new Txt(span('', pb));
    const pn = div('prompt-name off', p); this.pNameVis = new Vis(pn); this.pName = new Txt(pn);
    this.pAlt = div('prompt-alt off', p); this.pAltVis = new Vis(this.pAlt);

    const pv = div('preview off', c); this.pv = new Vis(pv);
    const pvTop = div('preview-top', pv);
    this.pvIc = ico('wall', '', pvTop); this.pvName = new Txt(span('preview-n', pvTop));
    const pvs = span('preview-s', pvTop); this.pvState = new Txt(pvs); this.pvBad = new Flag(pvs, 'bad');
    this.pvHint = div('preview-h', pv);

    // ---- big numerals, KO, spectate ----
    this.big = div('big', r); this.bigTxt = new Txt(div('big-n', this.big)); this.bigSub = new Txt(div('big-s', this.big));
    const ko = this.koBox = div('ko off', r); this.ko = new Vis(ko);
    this.koTitle = new Txt(div('ko-t', ko)); this.koSub = new Txt(div('ko-s', ko)); this.koLog = div('ko-log off', ko);
    // our own knockouts: a plate that slams in above the action and slides away
    const el2 = this.elimEl = div('elim off', r); this.elim = new Vis(el2);
    this.elimT = new Txt(span('elim-t', el2, 'K.O.!'));
    const en = span('elim-n', el2); this.elimChip = new Sty(span('chip', en), 'background'); this.elimN = new Txt(span('elim-nn', en));
    const sp2 = div('spec off', r); this.spec = new Vis(sp2); this.specFlag = new Flag(r, 'spectating');
    ico('eye', '', sp2); span('lab', sp2, 'SPECTATING'); const sc = span('chip', sp2); this.specChip = new Sty(sc, 'background'); this.specName = new Txt(span('spec-n', sp2));
    this.specHint = span('spec-h', sp2); this.specFill = new Sty(this.specHint, '--p');

    // ---- bottom-left: composure ----
    const bl = div('bl', r);
    const cds = div('cds', bl);
    const cd = (lab: string) => { const e = div('cd', cds); const k = span('key sm', e); const l = span('cd-l', e, lab); const f = span('cd-f', e); return { key: new Txt(k), lab: new Txt(l), fill: new Sty(f, 'width'), ready: new Flag(e, 'ready') }; };
    const d1 = cd('DODGE'), d2 = cd('JAB'), d3 = cd('TAUNT');
    this.cdDodge = d1.fill; this.cdDodgeReady = d1.ready; this.cdDodgeKey = d1.key; this.cdDodgeLab = d1.lab; this.cdShove = d2.fill; this.cdShoveReady = d2.ready; this.cdShoveKey = d2.key; this.cdShoveLab = d2.lab;
    this.cdX = d3.fill; this.cdXReady = d3.ready; this.cdXKey = d3.key; this.cdXLab = d3.lab; this.cdXVis = new Vis(d3.key.el.parentElement!);
    const comp = div('comp', bl);
    const cn = div('comp-head', comp);
    span('comp-l', cn, 'COMPOSURE');
    const cst = span('comp-state off', cn); this.compStateVis = new Vis(cst); this.compState = new Txt(cst);
    this.compNum = new Txt(span('comp-n', cn, '100'));
    const bar = div('comp-bar', comp); const fill = div('comp-fill', bar); div('comp-cap', bar);
    this.compFill = new Sty(fill, 'width'); this.compLow = new Flag(comp, 'low');

    // ---- bottom-right: counts + hotbar ----
    const br = div('br', r);
    const hn = div('hot-name', br); this.hotIdle = new Flag(hn, 'idle');
    this.hotName = new Txt(span('hot-name-n', hn)); this.hotMeta = new Txt(span('hot-name-m', hn));
    const cnt = div('cnt', br);
    const pw = div('cnt-row off', cnt); this.pieceWrap = new Vis(pw); ico('wall', '', pw); span('cnt-l', pw, 'BUILT'); this.pieceCount = new Txt(span('cnt-n', pw, '0/6'));
    const bw = div('cnt-row off', cnt); this.binWrap = new Vis(bw); ico('bin', '', bw); span('cnt-l', bw, 'BIN'); this.binCount = new Txt(span('cnt-n', bw, '0/8'));
    const cw = this.cartRow = div('cnt-row', cnt); this.cartFull = new Flag(cw, 'full'); ico('cart', '', cw); span('cnt-l', cw, 'CART'); this.cartCount = new Txt(span('cnt-n', cw, '0/16'));
    const cst2 = span('cnt-s', cw); this.cartStatus = new Txt(cst2); this.cartBad = new Flag(cst2, 'bad');
    const tw = this.toteRow = div('cnt-row', cnt); ico('tote', '', tw); span('cnt-l', tw, 'TOTE'); const tcn = span('cnt-n', tw, '0/4'); this.toteCount = new Txt(tcn); this.toteFull = new Flag(tw, 'full');
    const tc = span('tote-cells', tw);
    for (let i = 0; i < T.toteCap; i++) { const e = span('tcell off', tc); const ic = ico('game', '', e); this.toteCells.push({ root: e, vis: new Vis(e), ic, kind: '' }); }
    const hb = div('hot', br);
    for (let i = 0; i < HOT; i++) {
      const s = div('hot-s', hb); s.dataset.slot = String(i);
      const tile = div('hot-t', s);
      const ic = ico('hands', '', tile);
      const cn2 = span('hot-c off', tile);
      const pw2 = span('hot-pips off', tile); const pips: { vis: Vis; on: Flag }[] = [];
      for (let k = 0; k < 6; k++) { const e = span('hot-pip off', pw2); pips.push({ vis: new Vis(e), on: new Flag(e, 'on') }); }
      const rl = span('hot-rl off', tile); const rf = span('hot-rl-f', rl);
      const k2 = span('hot-k', s, String(i + 1));
      this.hot.push({ root: s, ic, icName: 'hands', sel: new Flag(s, 'on'), empty: new Flag(s, 'empty'), stow: new Flag(s, 'stow'), key: new Txt(k2), cnt: new Txt(cn2), cntVis: new Vis(cn2), pipWrap: new Vis(pw2), pips, rl: new Vis(rl), rlFill: new Sty(rf, 'width'), rlWear: new Flag(rl, 'wear') });
      this.hotState.push({ icon: 'hands', name: '', meta: '', count: 0, sel: false, stow: false, pipN: 0, pipOn: 0, reload: -1, wear: -1, act: null });
    }
    const gw = div('hot-gear', hb);
    this.gearKey = new Txt(span('key sm', gw, 'Q')); span('hot-gear-l', gw, 'GEAR');
    const hm = span('hot-more off', gw); this.hotMoreVis = new Vis(hm); this.hotMore = new Txt(hm);

    // ---- lock-on reticle: brackets on the rival, their name, composure in five pips, one state word ----
    this.tells = new Tells(r, host);
    const lk = div('lock off', r); this.lock = new Vis(lk); this.lockPos = new Sty(lk, 'transform'); this.lockSoft = new Flag(lk, 'soft');
    div('lock-c lock-c1', lk); div('lock-c lock-c2', lk); div('lock-c lock-c3', lk); div('lock-c lock-c4', lk);
    const li = div('lock-i', lk); this.lockInfo = new Vis(li);
    const ln = div('lock-n', li); const lc = span('chip', ln); this.lockChip = new Sty(lc, 'background'); this.lockName = new Txt(span('', ln));
    const lpw = div('lock-p', li); for (let i = 0; i < 5; i++) this.lockPips.push(new Flag(span('lock-pip', lpw), 'on'));
    const lst = div('lock-s off', li); this.lockStateVis = new Vis(lst); this.lockState = new Txt(lst);

    // ---- world markers ----
    const mkr = (cls: string, icon: string): Marker => {
      const m = div('marker off ' + cls, r); const arrow = ico('arrow', 'marker-a off', m);
      const body = div('marker-b', m); const ic = ico(icon, '', body); const lab = span('marker-l', body);
      return { root: m, vis: new Vis(m), pos: new Sty(m, 'transform'), arrow, arrowVis: new Vis(arrow), arrowRot: new Sty(arrow, 'transform'), label: new Txt(lab), ic, icName: icon };
    };
    this.mCart = mkr('m-cart', 'cart'); this.mBin = mkr('m-bin', 'bin'); this.mThief = mkr('m-thief', 'hands');
    this.mShow = mkr('m-show', 'prize'); this.mRival = mkr('m-rival', 'fist');
    for (let i = 0; i < 2; i++) this.calls.push({ m: mkr('m-call', 'bang'), id: -1, till: -1 });
    this.mRamp = mkr('m-ramp', 'ramp'); this.mGoal = mkr('m-goal', 'star'); this.cartCue = new Flag(this.mCart.root, 'cue');

    // ---- overlays ----
    const so = div('scores off', r); this.scores = new Vis(so);
    div('scores-title', so, 'ALL TOTALS'); this.scoreHead = div('scores-head', so); this.scoreBody = div('scores-body', so);
    const mo = div('mapov off', r); this.mapWrap = new Vis(mo);
    const moh = div('mapov-h', mo); div('mapov-t', moh, 'THE BIG BOX'); div('lab', moh, 'MAP 01 · ONE FLOOR · NINE ROOMS');
    const mbody = div('mapov-body', mo);
    this.bigMap = new StoreMapView(mbody, true);
    const side = div('mapov-side off', mbody); this.mapSide = new Vis(side);
    div('mapov-side-t', side, 'STANDINGS'); this.mapScoreHead = div('scores-head', side); this.mapScoreBody = div('scores-body', side);
    const leg = div('mapov-leg', mo);
    const lg = (cls: string, t: string) => { const e = span('leg', leg); span('leg-k ' + cls, e); span('', e, t); };
    lg('k-you', 'YOU'); lg('k-cart', 'YOUR CART'); lg('k-bin', 'YOUR BIN'); lg('k-closed', 'CLOSED'); lg('k-restock', 'RESTOCK'); lg('k-show', 'SHOW'); lg('k-weapon', 'WEAPON'); lg('k-gunk', 'GUNK'); lg('k-marbles', 'MARBLES');
  }

  // ---------- lifecycle ----------
  reset(w: World, me: number) {
    this.w = w; this.me = me; this.now = 0;
    this.shown = -1; this.target = 0; this.timed.length = 0; this.feed.length = 0; this.feedDirty = true;
    this.stolenBy = -1; this.stolenAt = -99; this.elimAt = -99; this.tutKey = '';
    this.clockSec = -1; this.koWas = false; this.elimAnim?.cancel(); this.elimAnim = null; this.elim.set(false); this.flyQ.length = 0;
    this.koCallUntil = -99; this.elimLine = ''; this.tipLater = ''; (this.koTitle.el as HTMLElement).classList.remove('slam'); this.standAcc = this.alertAcc = this.miniAcc = this.scoreAcc = this.hotAcc = 1;
    this.hotKinds[0] = this.hotKinds[1] = this.hotKinds[2] = null;
    this.bigTxt.set(''); this.bigSub.set('');
    this.paidOnce = false; this.comboUntil = -9; this.tipAt = -99; this.goldAt = -99; this.tipSeen = new Set(this.host.profile.seenHints.filter(h => h.startsWith('mv-')).map(h => h.slice(3)));
    this.took.length = 0; this.lessons.clear(); this.tells.reset();
    this.setScores(false); this.setMap(false);
    this.tlMode.set(up(MODE_INFO[w.mode].name));
    this.root.dataset.mode = w.mode;
    this.coach.reset(w, me);
    const s0 = w.shoppers[me]; this.split[0] = s0 ? s0.sTote : 0; this.split[1] = s0 ? s0.sCart : 0; this.split[2] = s0 ? s0.sBin : 0;
    this.tookAt = -99; this.leadId = -1; this.leadAt = -99; this.placeWas = 0;
  }
  show(on: boolean) { this.rootVis.set(on); }
  // an open panel owns the middle of the screen, so the alert stack steps aside
  setScores(open: boolean) { this.scoresOpen = open; this.scores.set(open); this.scoreAcc = 1; this.root.classList.toggle('panel-up', open || this.mapOpen); }
  setMap(open: boolean, standings = false) {
    this.mapOpen = open; this.mapWrap.set(open); this.root.classList.toggle('panel-up', open || this.scoresOpen);
    this.mapScores = open && standings; this.mapSide.set(this.mapScores); this.scoreAcc = 1; this.scoreSig = '';
  }
  // a move tip shows once per profile, never more than one every few seconds
  private tip(id: string) {
    if (this.tipSeen.has(id) || this.now - this.tipAt < 9 || !MOVE_TIPS[id]) return;
    // our own knockout is being called out at the top of the screen: the tip waits for it (frame() shows it after)
    if (this.now < this.koCallUntil) { this.tipLater = id; return; }
    this.tipSeen.add(id); this.tipAt = this.now;
    const p = this.host.profile;
    if (!p.seenHints.includes('mv-' + id)) { p.seenHints.push('mv-' + id); this.host.saveProfile(); }
    this.pushAlert('tip', MOVE_TIPS[id].replace(/\{(\w+)\}/g, (_m, a) => this.glyph(a)), 0, 'bolt', 6, 7);
  }

  private jumpLed = -1; // the Big Jump: who had the lead before this one
  /** the cart that was taken from us a moment ago, while whoever took it still has it */
  private lostCart(w: World, me: Shopper): Cart | null {
    if (me.lostCart < 0 || w.time - me.lostT > T.robbedTime || w.mode !== 'toyrun') return null;
    const c = w.carts[me.lostCart];
    return c.owner >= 0 && c.owner !== me.id && c.items.length ? c : null;
  }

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
    if (this.feed.length > 4) this.feed.length = 4;
    this.feedDirty = true;
  }
  /**
   * A centre banner: a 170 ms pop, held at full strength until `hold` ms, then a fade to `ms`.
   * The pop's ease sits on its own keyframe and the hold runs on the clock: an easing on the whole effect would
   * squeeze the hold into the first third (a 2.2 s banner was gone in 0.6 s).
   */
  private bigShow(n: string, sub = '', cls = '', ms = 950, hold = ms - Math.min(0.3 * ms, 450)) {
    this.bigTxt.set(n); this.bigSub.set(sub);
    this.big.className = 'big ' + cls;
    const pop = Math.min(170, hold * 0.5) / ms, keep = hold / ms;
    if (!this.host.settings.reduceMotion) this.big.animate([
      { opacity: 0, transform: 'translate(-50%,-50%) scale(1.5)', easing: 'cubic-bezier(.2,.9,.2,1)' },
      { opacity: 1, transform: 'translate(-50%,-50%) scale(1)', offset: pop },
      { opacity: 1, transform: 'translate(-50%,-50%) scale(1)', offset: keep, easing: 'ease-in' },
      { opacity: 0, transform: 'translate(-50%,-50%) scale(0.96)' }], { duration: ms, fill: 'forwards' });
    else this.big.animate([{ opacity: 1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], { duration: ms, fill: 'forwards' });
  }

  // ---------- events ----------
  event(ev: SimEvent, f: FrameInfo) {
    const w = f.w, me = f.me;
    if (w !== this.w) return;
    this.coach.event(ev, f);
    switch (ev.type) {
      case 'count':
        if (ev.k === 'start') this.bigShow(String(ev.n), 'GET READY', 'count');
        // the last ten seconds stay a beat each second, not a number parked over the floor while everyone scrambles
        else this.bigShow(String(ev.n), '', 'count end', 650, 280);
        break;
      case 'horn': this.bigShow('GO!', w.mode === 'lss' ? 'ONE LIFE. LAST SHOPPER STANDING.' : w.mode === 'practice' ? 'PRACTICE AISLE' : 'MOST BOXES AT THE BUZZER', 'go', 1400); break;
      case 'buzzer': this.bigShow('BUZZER!', '', 'go'); break;
      case 'end': if (w.mode === 'lss') this.bigShow(w.ms.winners.includes(me) ? 'LAST ONE STANDING' : 'CLOSING TIME', '', 'go sm'); break;
      case 'score':
        if (ev.a === me && ev.b) {
          // name where the boxes landed (or left from): the counter beside it already moved this step
          const s = w.shoppers[me], L = this.split;
          const d = [s.sTote - L[0], s.sCart - L[1], s.sBin - L[2]], sg = ev.b > 0 ? 1 : -1;
          let k = -1; for (let i = 0; i < 3; i++) if (d[i] * sg > 0 && (k < 0 || d[i] * sg > d[k] * sg)) k = i;
          this.flyout(ev.b, this.tookAt === this.now && ev.b > 0 ? 'TAKEN' : k < 0 ? '' : ['TOTE', 'CART', 'BIN'][k]);
        }
        break;
      case 'grab': case 'pickup':
        // flown once the counters have caught up this frame, so the slot it lands in is already showing
        if (ev.a === me && f.watch === me && this.flyQ.length < 6) this.flyQ.push(ev);
        break;
      case 'retagDone': {
        const prev = Number(ev.k);
        if (ev.a === me && prev !== me) this.tookAt = this.now;
        if (prev === me) {
          this.stolenBy = ev.a!; this.stolenAt = this.now;
          this.pushAlert('stolen', `${this.name(ev.a!)} STOLE YOUR CART${ev.n ? ` · ${ev.n} ${ev.n === 1 ? 'BOX' : 'BOXES'} GONE` : ''}`, 2, 'cart', 6, 1);
        }
        if (prev >= 0 && (ev.n! > 0 || prev === me || ev.a === me)) this.pushFeed(`${this.who(ev.a!)}<span>${ev.s === 'back' ? 'TOOK BACK' : ev.s === 'loose' ? 'JACKED' : 'TOOK'}</span>${this.who(prev, true)}<span>CART${ev.n ? ' · ' + ev.n : ''}</span>`);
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
        const line = by >= 0 && by !== v ? `${this.who(by)}<span>KO'D</span>${this.who(v)}<span>${esc(cause)}</span>` : `${this.who(v)}<span>WENT DOWN · ${esc(cause)}</span>`;
        const ours = by === me && v !== me;
        if (ours) this.koCall();
        if (v === me) this.koRecap();
        // our own knockout is called once: by the K.O.! sticker over them (fx.ts) when that is on screen, else by
        // the plate, which holds its feed line back until it goes
        if (w.mode !== 'lss') { if (ours && !this.koSticker(ev.x ?? w.shoppers[v].x, ev.y ?? w.shoppers[v].y, f)) this.elimShow('K.O.!', v, '', line); else this.pushFeed(line); }
        if (ours) this.tip('taunt');
        break;
      }
      // (with one life each it is an elimination, and is called as one)
      case 'left': if (w.mode !== 'lss') this.pushFeed(`${this.who(ev.b!)}<span>LEFT THE SHOW</span>`); break;
      case 'eliminated': {
        const v = ev.b!, by = ev.a ?? -1;
        const cause = CAUSE[ev.k ?? ''] ?? up(ev.k ?? '');
        const nobody = ev.k === 'closing time' || ev.k === 'left';
        const line = by >= 0 && by !== v && !nobody ? `${this.who(by)}<span>OUT</span>${this.who(v)}<span>${ordinal(ev.n!).toUpperCase()}</span>` : `${this.who(v)}<span>OUT · ${esc(cause)} · ${ordinal(ev.n!).toUpperCase()}</span>`;
        if (v === me) { this.elimAt = this.now; this.koRecap(); }
        else if (by === me && !nobody) {
          // (the K.O.! sticker of the same tick is on screen when the victim is: the feed line carries the count then)
          this.koCall();
          if (!this.koSticker(w.shoppers[v].x, w.shoppers[v].y, f)) { const left = w.aliveCount(); this.elimShow('ELIMINATED', v, left > 1 ? `${left} LEFT` : '', line); break; }
        }
        this.pushFeed(line);
        break;
      }
      case 'buildDone':
        if (ev.a === me && ev.k === 'ramp') this.tip('ramp');
        if (ev.a === me || ev.k === 'bin' || ev.k === 'screen') this.pushFeed(`${this.who(ev.a!)}<span>BUILT A ${up(PIECES[ev.k as keyof typeof PIECES].name)}</span>`);
        break;
      case 'pieceBreak':
        if (ev.a === me && ev.s !== 'dismantle') this.pushAlert('broke' + ev.b, ev.s === 'closed' ? `YOUR ${up(PIECES[ev.k as keyof typeof PIECES].name)} WAS CLEARED AT CLOSING` : `YOUR ${up(PIECES[ev.k as keyof typeof PIECES].name)} WAS SMASHED`, 2, ev.k === 'bin' ? 'bin' : 'wall', 4, 3);
        break;
      case 'restock': this.pushAlert('restock', `RESTOCK IS DOWN · ${ev.n ?? 12} BOXES ON THE DEMO COURT`, 1, 'rocket', 6, 2); break;
      case 'close': this.pushAlert('closed', `${up(roomShort(w.map.plan, ev.a!))}${ev.b !== ev.a ? ' + ' + up(roomShort(w.map.plan, ev.b!)) : ''} CLOSED`, 2, 'lock', 5, 2); break;
      case 'leader': {
        // the event names one leader; a tie is read off the standings (the PA calls it as a tie too)
        let lead = 0, tied = 0, top = -1;
        for (const s of w.shoppers) if (s.score > lead) lead = s.score;
        for (const s of w.shoppers) if (s.score === lead) { tied++; if (top < 0) top = s.id; }
        const mine = w.shoppers[me].score, gap = lead - mine;
        this.pushAlert('leader', tied > 1
          ? (gap === 0 ? `ONE MINUTE LEFT · YOU ARE TIED FOR THE LEAD ON ${lead}` : `ONE MINUTE LEFT · ${tied} TIED FOR THE LEAD ON ${lead}`)
          : top === me ? `ONE MINUTE LEFT · YOU LEAD WITH ${lead}` : `ONE MINUTE LEFT · ${this.name(top)} LEADS WITH ${lead}`, 1, 'crown', 6, 2);
        // the last minute is called like the opening horn
        if (f.watch === me && w.shoppers[me].state !== 'out') {
          const line = gap > 4 ? 'EVERY BOX COUNTS' : gap > 0 ? `${gap} ${gap === 1 ? 'BOX' : 'BOXES'} OFF THE LEAD`
            : tied > 1 ? 'TIED FOR THE LEAD · ONE BOX BREAKS IT' : 'YOU LEAD · HOLD ON TO IT';
          this.bigShow('FINAL MINUTE', line, 'go sm final', 2200);
          // (the call has the screen: the lesson card steps aside for it and no new move tip lands on top of it)
          this.coach.hush(2.2); this.tipAt = this.now;
        }
        break;
      }
      case 'hurt':
        if (ev.b === me && (ev.n ?? 0) > 0) { this.took.push({ by: ev.a ?? -1, k: ev.k ?? '', n: ev.n!, t: this.now }); if (this.took.length > 40) this.took.shift(); }
        if (ev.b === me) this.hitFrom(ev, f);
        else if (ev.a === me && !this.host.settings.reduceMotion) this.hitmark.animate([{ opacity: 1, transform: 'translate(-50%,-50%) rotate(45deg) scale(1.3)' }, { opacity: 0, transform: 'translate(-50%,-50%) rotate(45deg) scale(0.9)' }], { duration: 260 });
        else if (ev.a === me) this.hitmark.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260 });
        break;
      case 'braceBlock':
        if (ev.b === me) this.pushAlert('block', 'BLOCKED', 0, 'shield', 1.2, 7);
        else if (ev.a === me) this.tip('charge');
        break;
      case 'jabHit':
        if (ev.a === me) this.comboShow(ev.n ?? 1);
        break;
      case 'noodleHit': case 'batHit':
        break;
      case 'guardBreak':
        if (ev.b === me) this.pushAlert('gbreak', 'GUARD BROKEN', 2, 'shield', 1.6, 3);
        else if (ev.a === me) this.pushAlert('gbreak', `${this.name(ev.b!)} · GUARD BROKEN`, 0, 'shield', 1.6, 6);
        break;
      case 'knockdown': {
        const why = DOWN_CAUSE[ev.k ?? ''] ?? '';
        if (ev.a === me) this.downCard(ev.b ?? -1, why, ev.k ?? '', f);
        else if (ev.b === me && (ev.k === 'ram' || ev.k === 'bowl')) this.tip('taunt'); // (their own lines in the feed say so)
        else if (ev.b === me) { this.pushFeed(`${this.who(me)}<span>FLATTENED</span>${this.who(ev.a!)}${why ? '<span>' + esc(why) + '</span>' : ''}`); this.tip('taunt'); }
        break;
      }
      case 'slip':
        if (ev.a === me) this.downCard(ev.b !== undefined && ev.b !== me ? ev.b : -1, ev.k === 'marbles' ? 'SLIPPED ON MARBLES' : 'SLIPPED IN GUNK', ev.k === 'marbles' ? 'marbles' : 'gunk', f);
        else if (ev.b === me) this.pushFeed(`${this.who(ev.a!)}<span>SLIPPED ON YOUR ${ev.k === 'marbles' ? 'MARBLES' : 'GUNK'}</span>`);
        break;
      case 'gunked':
        if (ev.a === me) this.pushAlert('gunked', ev.b !== undefined && ev.b >= 0 && ev.b !== me ? `GUNKED BY ${this.name(ev.b)} · NO SPRINT` : 'GUNKED · NO SPRINT', 2, 'gunk', 2.4, 3);
        else if (ev.b === me) this.pushFeed(`${this.who(me)}<span>GUNKED</span>${this.who(ev.a!)}`);
        break;
      case 'crowdPay':
        // said once a match; after that the number over their head is enough
        if (ev.a === me && !this.paidOnce) { this.paidOnce = true; this.pushAlert('crowdpay', `THE CROWD PAYS FOR A FLOOR · +${ev.n} COMPOSURE`, 1, 'star', 3.2, 3); }
        break;
      case 'warmUpOver': this.pushAlert('warmup', 'WARM-UP IS OVER · A KNOCKOUT NOW MEANS OUT', 0, 'fist', 4, 2); break;
      case 'tauntDone':
        if (ev.a === me) this.pushAlert('taunt', `THE CROWD LOVES IT · +${T.tauntHeal} COMPOSURE`, 1, 'star', 2.4, 4);
        break;
      case 'ram':
        if (ev.a === me && ev.b !== undefined && ev.b >= 0) this.pushFeed(`${this.who(me)}<span>RAMMED</span>${this.who(ev.b)}`);
        break;
      case 'rattled':
        if (ev.a === me) this.pushAlert('rattled', 'SEEING STARS · ONE MORE WEAPON HIT PUTS YOU DOWN', 2, 'star', T.rattleTime, 4);
        else if (ev.b === me) this.tip('rattled');
        break;
      case 'bowl':
        if (ev.a === me) this.pushFeed(`${this.who(me)}<span>BOWLED OVER</span>${this.who(ev.b!)}`);
        break;
      case 'strike':
        if (ev.a === me) this.pushAlert('strike', `${ev.n! > 3 ? 'WIPEOUT' : ev.n! > 2 ? 'TRIPLE' : 'STRIKE'} · ${ev.n} DOWN IN ONE GO`, 1, 'star', 2.8, 1);
        else this.pushFeed(`${this.who(ev.a!)}<span>${ev.n! > 2 ? ev.n + ' DOWN IN ONE GO' : 'BOWLED A STRIKE'}</span>`);
        break;
      case 'launch':
        if (ev.a === me) this.tip('trick');
        break;
      case 'slam':
        if (ev.a === me) this.pushFeed(`${this.who(me)}<span>LANDED ON</span>${this.who(ev.b!)}`);
        break;
      case 'cartDrop':
        if (ev.a === me) this.pushAlert('cartdrop', 'THE CREW PUT YOUR CART ON THE START LINE', 0, 'cart', 3.4, 4);
        break;
      case 'jumpScore': {
        const g = w.ms.seg, j = g?.jump; if (!j) break;
        const m = ((ev.n ?? 0) / 10).toFixed(1), flown = ((ev.z ?? 0) / 10).toFixed(1), style = (ev.b ?? 0) * T.jumpStyle, sum = style ? `${m} M · ${flown} FLOWN + ${style} STYLE` : `${m} M`, was = this.jumpLed;
        if (ev.k === 'lead') this.jumpLed = ev.a!;
        if (ev.a === me) {
          if (ev.k === 'lead') this.pushAlert('jump', `${sum} · YOU LEAD`, 1, 'jump', 3.4, 1);
          else if (g!.holder === me) this.pushAlert('jump', `${sum} · YOUR ${j.best.toFixed(1)} STILL LEADS`, 0, 'jump', 3, 1);
          else this.pushAlert('jump', `${sum} · ${Math.max(0.1, j.best - (ev.n ?? 0) / 10).toFixed(1)} SHORT OF ${this.name(g!.holder)}`, 0, 'jump', 3.2, 1);
        } else if (ev.k === 'lead') {
          if (was === me) this.pushAlert('jump', `${this.name(ev.a!)} JUMPED ${m} M · YOU HAVE LOST THE LEAD`, 2, 'jump', 3.2, 1);
          this.pushFeed(`${this.who(ev.a!)}<span>JUMPED ${m} M</span>`);
        }
        break;
      }
      case 'bigAir': {
        const big = !!w.pieces[ev.b!]?.show; // (the Big Jump has said how far already: only the card is news)
        if (big && !((ev.z ?? 0) > 0 && ev.a === me)) break;
        const m = ((ev.n ?? 0) / 10).toFixed(1) + ' M', st = ev.z ?? 0, trick = ev.k === 'trick', n = 1 + (trick ? 1 : 0) + (st >= T.flyerStamps ? T.flyerBonus : 0);
        const pay = w.mode === 'practice' ? '' : w.mode === 'lss' ? ` · +${n * T.prizeComp} COMPOSURE` : ` · +${n} ${n === 1 ? 'BOX' : 'BOXES'}`;
        if (ev.a === me) {
          if (st >= T.flyerStamps) this.pushAlert('flyer', `${m} · FREQUENT FLYER CARD FULL${pay}`, 1, 'ramp', 3.8, 1);
          else if (big) this.pushAlert('flyer', `FREQUENT FLYER ${st} OF ${T.flyerStamps}${pay}`, 1, 'ramp', 3, 3);
          else if (st > 0) this.pushAlert('flyer', `${m}${trick ? ' WITH A TRICK' : ''} · FREQUENT FLYER ${st} OF ${T.flyerStamps}${pay}`, 1, 'ramp', 3.2, 2);
          else this.pushAlert('flyer', me >= 0 && w.shoppers[me].flown.length >= T.flyerStamps ? `${m} · CARD ALREADY FULL` : `${m} · THAT RAMP IS ALREADY STAMPED`, 0, 'ramp', 2.6, 3);
        } else if (st >= T.flyerStamps) this.pushFeed(`${this.who(ev.a!)}<span>FILLED A FREQUENT FLYER CARD</span>`);
        else if (ev.s === 'record' && w.time > 45) this.pushFeed(`${this.who(ev.a!)}<span>JUMPED ${m}</span>`);
        break;
      }
      case 'wipeout':
        if (ev.a !== me) break;
        this.pushAlert('flyer', ev.k === 'trick' ? 'WIPEOUT · THE FLOOR CAME UP FIRST' : ev.k === 'sign' ? 'WIPEOUT · HEAD FIRST INTO THE DOOR SIGN' : 'WIPEOUT · THAT WALL WAS THERE THE WHOLE TIME', 2, 'ramp', 2.6, 2);
        break;
      case 'ballCatch':
        if (ev.a === me) this.pushAlert('catch', 'CAUGHT IT · THROW IT BACK', 1, 'shield', 2, 3);
        else if (ev.b === me) this.pushAlert('catch', `${this.name(ev.a!)} CAUGHT YOUR BALL`, 2, 'shield', 2, 4);
        break;
      case 'ballHit': if (ev.b === me) this.tip('caught'); break;
      case 'grip':
        if (ev.a === me) this.tip('boost');
        break;
      case 'gadgetBreak':
        if (ev.a === me) this.pushAlert('gbroke', ev.k === 'noodle' ? 'YOUR NOODLE WORE OUT · BACK TO FISTS' : 'YOUR FOAM BAT GAVE OUT · BACK TO FISTS', 0, ev.k === 'noodle' ? 'noodle' : 'bat', 2.6, 5);
        break;
      // ---- show segments ----
      case 'segWarn':
        this.jumpLed = -1;
        if (!this.host.settings.reduceMotion) this.cardEl.animate([{ opacity: 0, transform: 'translateX(-50%) scale(1.5)' }, { opacity: 1, transform: 'translateX(-50%) scale(1)' }], { duration: 320, easing: 'cubic-bezier(.2,.9,.2,1)' });
        break;
      case 'goldGrab':
        if (ev.a === me) { this.goldAt = this.now; this.tipAt = -99; this.tip('gold'); }
        this.pushFeed(`${this.who(ev.a!)}<span>GRABBED THE GOLDEN BOX</span>`);
        break;
      case 'goldDrop':
        if (ev.b !== undefined && ev.b >= 0) this.pushFeed(`${this.who(ev.b)}<span>KNOCKED IT OFF</span>${this.who(ev.a!)}`);
        if (ev.a === me) this.pushAlert('gold', 'YOU DROPPED THE GOLDEN BOX', 2, 'prize', 2.4, 2);
        break;
      case 'bountyHit':
        this.pushFeed(`${this.who(ev.a!)}<span>COLLECTED ON</span>${this.who(ev.b!)}`);
        break;
      case 'glowSpill':
        if (ev.a === me) this.pushAlert('glow', `YOU DROPPED ${ev.n} GLOW ${ev.n === 1 ? 'BOX' : 'BOXES'}`, 2, 'prize', 2.4, 2);
        else if (ev.b === me) this.pushFeed(`${this.who(me)}<span>KNOCKED ${ev.n} LOOSE FROM</span>${this.who(ev.a!)}`);
        break;
      case 'cordPull':
        this.pushFeed(ev.b !== undefined && ev.b >= 0 ? `${this.who(ev.a!)}<span>PULLED THE CORD ON</span>${this.who(ev.b)}` : `${this.who(ev.a!)}<span>PULLED THE CORD</span>`);
        break;
      case 'dump': if (ev.b === me) this.pushAlert('dump', 'LOOK UP', 2, 'gunk', 1.6, 0); break;
      case 'prize':
        if (ev.a === me && ev.k === 'toll') { this.pushAlert('toll', w.mode === 'lss' ? `SOMEBODY FLEW OFF YOUR RAMP · +${T.prizeComp} COMPOSURE` : 'SOMEBODY FLEW OFF YOUR RAMP · +1 PRIZE BOX', 1, 'ramp', 3, 3); break; }
        if (ev.a === me && ev.k !== 'payback' && ev.k !== 'air') this.pushAlert('prize', w.mode === 'lss' ? `PRIZE · +${Math.round(ev.n! * T.prizeComp)} COMPOSURE` : `+${ev.n} PRIZE ${ev.n === 1 ? 'BOX' : 'BOXES'} · NOBODY CAN STEAL THESE`, 1, 'prize', 3.2, 1);
        break;
      // ---- the thing they always do: called over their head, so that it is known next time ----
      case 'move': {
        const o = w.shoppers[ev.a!], t = temper(ev.a!);
        if (ev.a === me || !t.call || !o || o.state === 'out' || me < 0) break;
        const mine = ev.b === me, d = Math.hypot(o.x - w.shoppers[me].x, o.y - w.shoppers[me].y);
        if (d > (mine ? 26 : 13) || (!mine && this.calls.some(c => c.till > w.time && c.id >= 0))) break; // (one of other people's at a time)
        const c = this.calls.find(q => q.id === ev.a || q.till <= w.time) ?? (mine ? this.calls[0] : null);
        if (c) { c.id = ev.a!; c.till = w.time + (mine ? 2.2 : 1.6); c.m.label.set(t.call.toUpperCase()); }
        break;
      }
      // ---- grudges ----
      case 'grudge':
        if (ev.a === me) this.pushAlert('grudge', `YOU OWE ${this.name(ev.b!)} ONE · FLOOR THEM FOR +${T.paybackComp} COMPOSURE`, 0, 'fist', 4.5, 4);
        else if (ev.b === me) this.pushAlert('grudge2', `${this.name(ev.a!)} HAS A GRUDGE AGAINST YOU`, 0, 'fist', 3.5, 5);
        break;
      case 'payback':
        if (ev.a === me) this.pushAlert('payback', `PAYBACK · +${T.paybackComp} COMPOSURE${ev.n && w.mode !== 'lss' ? ' · +1 PRIZE BOX' : ''}`, 1, 'fist', 3, 2);
        else if (ev.b === me) this.pushAlert('payback', `${this.name(ev.a!)} GOT EVEN WITH YOU`, 2, 'fist', 2.6, 3);
        else this.pushFeed(`${this.who(ev.a!)}<span>GOT EVEN WITH</span>${this.who(ev.b!)}`);
        break;
      case 'respawn':
        if (ev.a === me) this.pushAlert('back', 'BACK ON THE FLOOR · PROTECTED FOR 3 SECONDS', 0, 'shield', 3, 4);
        break;
    }
  }

  // n: 1..3 combo step, −1 charge landed, −2 tackle landed
  /** Flat on the floor: who, with what, and what would have stopped it, on the card under DOWN. */
  private downCard(by: number, why: string, k: string, f: FrameInfo) {
    const w = this.w!, known = by >= 0 && by !== this.me;
    this.downBy.set(known || why !== '');
    this.downWho.set(known ? up(w.shoppers[by].name) : ''); this.downChip.set(known ? chipCss(by) : 'transparent'); (this.downChip.el as HTMLElement).classList.toggle('off', !known);
    this.downWhy.set(why);
    const n = this.lessons.get(k) ?? 0, text = LESSONS[k];
    this.downTip.set(!!text && n < 2);
    if (text && n < 2) { this.lessons.set(k, n + 1); this.downTipHtml.innerHTML = text.replace(/\{(\w+)\}( \w+)?/g, (_m, a, next = '') => { const g = f.glyph(a as any); return `<span class="key sm">${esc(g)}</span>${next.trim() === g.toUpperCase() ? '' : next}`; }); } // (a touch button is called what it does)
  }
  /** Knocked out: the blows that did it, by rival, over the last ten seconds. */
  private koRecap() {
    const w = this.w!, rows = new Map<number, { n: number; ks: Map<string, number>; last: number }>();
    for (const h of this.took) if (this.now - h.t < 10) { const r = rows.get(h.by) ?? { n: 0, ks: new Map(), last: 0 }; r.n += h.n; r.last = h.t; r.ks.set(h.k, (r.ks.get(h.k) ?? 0) + 1); rows.set(h.by, r); }
    if (!this.took.length) return; // (a knockout that is also an elimination comes through here twice)
    this.took.length = 0;
    const list = [...rows].filter(([, r]) => r.n >= 1).sort((a, b) => b[1].n - a[1].n).slice(0, 3);
    this.koLog.classList.toggle('off', !list.length);
    this.koLog.innerHTML = list.map(([by, r]) => {
      const ks = [...r.ks].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, n]) => (CAUSE[k] ?? up(k)) + (n > 1 ? ' ×' + n : '')).join(', ');
      return `<div class="ko-row">${by >= 0 && by !== this.me ? `<span class="chip" style="background:${chipCss(by)}"></span><span class="ko-n">${esc(up(w.shoppers[by].name))}</span>` : '<span class="ko-n">THE STORE</span>'}<span class="ko-k">${esc(ks)}</span><span class="ko-d">−${Math.round(r.n)}</span></div>`;
    }).join('');
  }
  private comboShow(n: number) {
    const fin = n === 3;
    if (n === 1) { this.comboUntil = -9; this.combo.set(false); return; }
    this.comboN.set(n === 2 ? '×2' : '×3');
    this.comboL.set(n === 2 ? 'COMBO' : 'HAYMAKER');
    this.comboBig.set(fin); this.combo.set(true);
    this.comboUntil = this.now + (fin ? 1.1 : T.comboWindow + 0.35);
    if (!this.host.settings.reduceMotion) this.comboEl.animate([{ transform: `translate(0,-50%) scale(${fin ? 1.7 : 1.3})` }, { transform: 'translate(0,-50%) scale(1)' }], { duration: fin ? 260 : 160, easing: 'cubic-bezier(.2,.9,.2,1)' });
  }
  /**
   * A new sole leader is called on the alert line (the one-minute call has the last minute): always when it is us or
   * we lose it, otherwise only while we are in the race (top three, or within five boxes; the standings panel already
   * shows the top three to everyone else), and at most one rival call in 25 s. Our place pops when it climbs.
   */
  private leadCheck(w: World, ord: Shopper[], meId: number, place: number) {
    const top = ord[0], second = ord[1];
    const sole = top && second && top.score > second.score && top.score >= 3 ? top.id : -1;
    if (sole >= 0 && sole !== this.leadId) {
      const prev = this.leadId; this.leadId = sole;
      if (w.time > 15 && w.ms.duration - w.time > 62) {
        const inRace = place <= 3 || top.score - w.shoppers[meId].score <= 5;
        let called = true;
        if (sole === meId) this.pushAlert('lead', `YOU TAKE THE LEAD · ${top.score} BOXES`, 1, 'crown', 4, 2);
        else if (prev === meId) this.pushAlert('lead', `${up(top.name)} TAKES THE LEAD FROM YOU`, 2, 'crown', 4, 2);
        else if (inRace && this.now - this.leadAt > 25) this.pushAlert('lead', `${up(top.name)} TAKES THE LEAD · ${top.score} BOXES`, 0, 'crown', 3.5, 6);
        else called = false;
        // (a change that went unsaid, out of the race or inside the window, leaves the window where it was)
        if (called) this.leadAt = this.now;
      }
    }
    if (this.placeWas && place < this.placeWas && !this.host.settings.reduceMotion) {
      (this.placeNum.el as HTMLElement).animate([{ transform: 'scale(1.16)', color: '#f5c400' }, { transform: 'scale(1)', color: '#ffffff' }], { duration: 520, easing: 'cubic-bezier(.2,.9,.3,1)' });
    }
    this.placeWas = place;
  }
  private flyout(d: number, src = '') {
    const fl = this.fly;
    this.flyN.textContent = (d > 0 ? '+' : '−') + Math.abs(d); this.flyL.textContent = src;
    fl.classList.toggle('neg', d < 0);
    const rm = this.host.settings.reduceMotion;
    fl.animate(rm ? [{ opacity: 1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }] : [{ opacity: 0, transform: 'translateY(0.5em) scale(0.6)' }, { opacity: 1, transform: 'translateY(0) scale(1.15)', offset: 0.12 }, { opacity: 1, transform: 'translateY(0) scale(1)', offset: 0.22 }, { opacity: 1, transform: 'translateY(0)', offset: 0.75 }, { opacity: 0, transform: 'translateY(-0.4em)' }], { duration: 1300, fill: 'forwards' });
  }
  /** A grabbed box flies from where it was picked up into its slot on the counter, which pops when it lands. */
  private grabFly(ev: SimEvent, f: FrameInfo) {
    const w = f.w, it = ev.b !== undefined ? w.items[ev.b] : null, s = w.shoppers[f.me];
    if (!it || !s) return;
    const slot = s.tote.indexOf(it.id);
    const cell = slot >= 0 && slot < this.toteCells.length ? this.toteCells[slot].root : null;
    const dest = cell ?? (s.state === 'cart' ? this.cartRow : this.toteRow);
    const land = () => {
      dest.animate([{ transform: 'scale(1.7)', filter: 'brightness(1.8)' }, { transform: 'scale(0.9)', offset: 0.55 }, { transform: 'scale(1)' }], { duration: 300, easing: 'ease-out' });
      if (cell) this.toteRow.animate([{ transform: 'translateX(-0.12em)' }, { transform: 'translateX(0)' }], { duration: 160, easing: 'ease-out' });
    };
    if (this.host.settings.reduceMotion || !f.view.project(ev.x ?? it.x, ev.y ?? it.y, (ev.z ?? it.z) + 0.25, this.prj)) { land(); return; }
    const root = this.root.getBoundingClientRect(), to = dest.getBoundingClientRect();
    if (!to.width) { land(); return; }
    const fl = this.flyers.pop() ?? (() => { const e = div('grab-fly off', this.root); ico('game', '', e); return e; })();
    setIco(fl.firstElementChild as HTMLElement, it.kind);
    fl.classList.remove('off');
    const em = parseFloat(getComputedStyle(this.root).fontSize) || 16, half = fl.offsetWidth / 2 || em;
    const x0 = this.prj.x - half, y0 = this.prj.y - half; // projected points share the HUD layer's origin
    const x1 = to.left - root.left + to.width / 2 - half, y1 = to.top - root.top + to.height / 2 - half;
    // a short hop up out of the shelf, then a quick swoop to the slot
    const mx = x0 + (x1 - x0) * 0.35, my = Math.min(y0, y1) - em * 2.2;
    const a = fl.animate([
      { transform: `translate(${x0}px, ${y0}px) scale(0.6)`, opacity: 0 },
      { transform: `translate(${x0}px, ${y0 - em * 0.8}px) scale(1.35)`, opacity: 1, offset: 0.16 },
      { transform: `translate(${mx}px, ${my}px) scale(1.1)`, opacity: 1, offset: 0.5 },
      { transform: `translate(${x1}px, ${y1}px) scale(0.55)`, opacity: 1 },
    ], { duration: 470, easing: 'cubic-bezier(.45,0,.75,.6)', fill: 'forwards' });
    a.onfinish = () => { fl.classList.add('off'); a.cancel(); this.flyers.push(fl); land(); };
  }
  /** Our knockout takes the top of the screen for a moment: a showing tip steps aside until it is over. */
  private koCall() {
    const was = Math.max(this.koCallUntil, this.now), until = this.now + KO_CALL;
    if (until <= was) return;
    // the tip comes back with the time it lost still to run
    const t = this.timed.find(a => a.key === 'tip');
    if (t && t.until > this.now) t.until += until - was;
    this.koCallUntil = until;
    this.alertAcc = 1;
  }
  /** Is fx's K.O.! sticker over a knockout at (x, y) on screen? It is drawn over everything, 2.05 m up, within 19 m
   *  of the lens (fx.ts word()); this asks for a clear margin inside the frame and a victim near the one we watch. */
  private koSticker(x: number, y: number, f: FrameInfo): boolean {
    const s = f.w.shoppers[f.watch];
    if (!s || Math.hypot(x - s.x, y - s.y) > 15 || !f.view.project(x, y, 2.05, this.prj)) return false;
    const W = f.view.width, H = f.view.height;
    return this.prj.x > W * 0.08 && this.prj.x < W * 0.92 && this.prj.y > H * 0.12 && this.prj.y < H * 0.9;
  }
  /** "K.O.! · NAME" when we knock someone out where the sticker cannot be seen: slams in, holds, slides off. Its
   *  feed line (`line`) is held back until it has gone, so the name is not on screen twice. */
  private elimShow(word: string, v: number, extra: string, line = '') {
    const w = this.w; if (!w || !w.shoppers[v]) { if (line) this.pushFeed(line); return; }
    if (this.elimLine) this.pushFeed(this.elimLine); // a plate cut short files its line now
    this.elimLine = line;
    this.elimT.set(word);
    this.elimN.set(up(w.shoppers[v].name) + (extra ? ' · ' + extra : ''));
    this.elimChip.set(chipCss(v));
    this.elim.set(true);
    this.elimAnim?.cancel();
    const rm = this.host.settings.reduceMotion;
    // easing per segment (an easing on the whole run would squeeze the hold): slam in, settle, hold, whip out
    this.elimAnim = this.elimEl.animate(rm ? [{ opacity: 0 }, { opacity: 1, offset: 0.08 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }] : [
      { opacity: 0, transform: 'translateX(-50%) translateX(-2.5em) scale(1.6) skewX(-14deg)', easing: 'cubic-bezier(.2,.8,.3,1)' },
      { opacity: 1, transform: 'translateX(-50%) scale(0.94) skewX(0deg)', offset: 0.07, easing: 'ease-out' },
      { opacity: 1, transform: 'translateX(-50%) scale(1.03)', offset: 0.11, easing: 'ease-in-out' },
      { opacity: 1, transform: 'translateX(-50%) scale(1)', offset: 0.15 },
      { opacity: 1, transform: 'translateX(-50%) scale(1)', offset: 0.88, easing: 'cubic-bezier(.5,0,.9,.4)' },
      { opacity: 0, transform: 'translateX(-50%) translateX(2em) skewX(-10deg)' },
    ], { duration: 2200, fill: 'forwards' }); // held at its last frame (gone) even if the finish event comes late
    const a = this.elimAnim;
    a.onfinish = () => {
      this.elim.set(false); a.cancel();
      if (this.elimAnim === a) { this.elimAnim = null; if (this.elimLine) { this.pushFeed(this.elimLine); this.elimLine = ''; } }
    };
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
    if (this.tipLater && now >= this.koCallUntil) { const id = this.tipLater; this.tipLater = ''; this.tip(id); }
    this.scale.set(set.hudScale + 'em');
    this.paused.set(f.paused);
    const me = w.shoppers[f.me], sub = w.shoppers[f.watch] ?? me, ms = w.ms;
    const spectating = f.watch !== f.me;
    const live = ms.phase === 'play';
    const lss = w.mode === 'lss';

    // ---- clock + shoppers ----
    let urgency = 0, clockIc = 'clock';
    if (ms.phase === 'intro' || ms.phase === 'countdown') { this.clockTime.set(w.mode === 'toyrun' ? mmss(ms.duration) : '0:00'); this.clockSubVis.set(false); }
    else if (w.mode === 'toyrun') {
      const left = ms.duration - w.time;
      this.clockTime.set(mmss(left));
      urgency = left <= 10 ? 2 : left <= 60 ? 1 : 0;
      if (ms.restockIn >= 0) { this.clockSub.set('RESTOCK ' + mmss(ms.restockIn)); this.clockSubVis.set(true); }
      else this.clockSubVis.set(false);
    } else if (lss) {
      this.clockTime.set(mmssFloor(w.time));
      if (ms.carpetOn) { this.clockSub.set('RED CARPET ONLY'); urgency = 2; this.clockSubVis.set(true); }
      else if (ms.nextClose >= 0) { this.clockSub.set('NEXT CLOSE ' + mmss(ms.nextClose)); urgency = ms.nextClose <= 30 ? 1 : 0; this.clockSubVis.set(true); clockIc = 'clock'; }
      else this.clockSubVis.set(false);
    } else {
      this.clockTime.set(mmssFloor(w.time));
      this.clockSubVis.set(false);
    }
    this.clockShort.set((this.clockTime.el.textContent || '').length < 5);
    if (clockIc !== this.clockIcName) { this.clockIcName = clockIc; setIco(this.clockIc, clockIc); }
    if (this.clockEl.dataset.u !== String(urgency)) this.clockEl.dataset.u = String(urgency);
    // last minute: the clock beats once every five seconds, then every second for the last ten
    {
      const left = live && w.mode === 'toyrun' ? ms.duration - w.time : live && lss && ms.nextClose >= 0 ? ms.nextClose : -1;
      const sec = left > 0 ? Math.ceil(left) : -1;
      if (sec !== this.clockSec) {
        const prev = this.clockSec; this.clockSec = sec;
        const lim = w.mode === 'toyrun' ? 10 : 5;
        if (prev > 0 && sec > 0 && sec < prev && !set.reduceMotion && (sec <= lim || (urgency >= 1 && sec % 5 === 0))) {
          const big = sec <= lim, base = urgency >= 2 ? 1.1 : 1;
          this.clockEl.animate([{ transform: `scale(${base * (big ? 1.32 : 1.14)})`, filter: 'brightness(1.6)' }, { transform: `scale(${base})`, filter: 'brightness(1)' }], { duration: big ? 380 : 300, easing: 'cubic-bezier(.2,.9,.3,1)' });
        }
      }
    }
    const alive = lss ? w.aliveCount() : counted(w).length;
    this.left.set(alive); this.leftLab.set(lss ? 'LEFT' : '');

    // ---- rank line ----
    this.rankRow.set(w.mode !== 'practice' || me.score > 0);
    this.target = me.score;
    if (this.shown < 0) this.shown = this.target;
    if (this.shown !== this.target) {
      const gap = Math.abs(this.target - this.shown), step = clamp(0.3 / gap, 0.03, 0.075);
      this.stepAcc += f.dt;
      if (this.stepAcc >= step) {
        this.stepAcc = 0;
        const up1 = this.target > this.shown;
        this.shown += up1 ? 1 : -1;
        if (!set.reduceMotion) {
          const done = this.shown === this.target;
          this.totNumEl.animate(done
            ? [{ transform: 'scale(1.5)', color: up1 ? '#ffffff' : '#ff6b72' }, { transform: 'scale(0.93)', offset: 0.45 }, { transform: 'scale(1)' }]
            : [{ transform: 'scale(1.2)' }, { transform: 'scale(1)' }], { duration: done ? 340 : 120, easing: 'ease-out' });
        }
      }
    } else this.stepAcc = 0;
    this.totNum.set(this.shown); this.totUnit.set(lss ? (this.shown === 1 ? 'BOX HELD' : 'BOXES HELD') : this.shown === 1 ? 'BOX' : 'BOXES');
    this.splitRow.set(!lss);
    this.sTote.set(me.sTote); this.sCart.set(me.sCart); this.sBin.set(me.sBin);
    this.sPrizeVis.set(me.prize > 0); this.sPrize.set(me.prize);
    { const rv = live && me.rival >= 0 && me.state !== 'out' ? w.shoppers[me.rival] : null; this.rival.set(!!rv); if (rv) { this.rivalChip.set(chipCss(rv.id)); this.rivalName.set(up(rv.name)); } }
    this.split[0] = me.sTote; this.split[1] = me.sCart; this.split[2] = me.sBin;

    // ---- standings (5 Hz) ----
    this.standAcc += f.dt;
    if (this.standAcc >= 0.2) { this.standAcc = 0; this.updateStandings(w, f.me); }
    if (this.feedDirty || (this.feed.length && this.feed[this.feed.length - 1].until < now)) this.updateFeed(now);

    this.updateCard(w, me, live);

    // ---- alerts (10 Hz) ----
    this.alertAcc += f.dt;
    if (this.alertAcc >= 0.1) { this.alertAcc = 0; this.updateAlerts(w, f, me, now); }

    // ---- centre ----
    const active = live && sub.state !== 'ko' && sub.state !== 'out';
    this.centre.set(active && !this.mapOpen);
    if (active) this.updateCentre(w, sub, f, spectating);
    this.updateBrawl(w, me, sub, f, active && !this.mapOpen, spectating);

    // ---- compass ----
    this.cmpVis.set(ms.phase !== 'ended');
    this.updateCompass(w, me, sub, f, live && !spectating);

    // ---- KO / spectate ----
    if (me.state === 'ko') {
      this.ko.set(true); this.koTitle.set('KNOCKED OUT');
      this.koSub.set(`BACK ON THE FLOOR IN ${Math.max(0, me.koT).toFixed(1)} · YOUR CART STAYS TAGGED`);
    } else if (me.state === 'out' && ms.phase !== 'ended') {
      this.ko.set(!spectating || now - this.elimAt < 4.5);
      this.koTitle.set('ELIMINATED');
      this.koSub.set(`${ordinal(me.place || w.aliveCount() + 1).toUpperCase()} OF ${w.shoppers.length}${me.cause ? ' · ' + (CAUSE[me.cause] ?? up(me.cause)) : ''}`);
    } else this.ko.set(false);
    {
      const on = !this.koBox.classList.contains('off');
      const kt = this.koTitle.el as HTMLElement;
      // the slam ends on the tilt the .slam class holds (ui.css) for as long as the box is up: no fill outlives it
      if (!on && this.koWas) kt.classList.remove('slam');
      if (on && !this.koWas && !set.reduceMotion) {
        kt.classList.add('slam');
        kt.animate([{ transform: 'scale(2.4) rotate(-6deg)', opacity: 0 }, { transform: 'scale(0.92) rotate(-1deg)', opacity: 1, offset: 0.5 }, { transform: 'scale(1.04) rotate(-2deg)', offset: 0.75 }, { transform: 'scale(1) rotate(-1.5deg)' }], { duration: 380, easing: 'cubic-bezier(.2,.8,.3,1)' });
        (this.koSub.el as HTMLElement).animate([{ transform: 'translateY(0.8em)', opacity: 0 }, { transform: 'translateY(0.8em)', opacity: 0, offset: 0.4, easing: 'ease-out' }, { transform: 'translateY(0)', opacity: 1 }], { duration: 520 });
      }
      this.koWas = on;
    }
    this.spec.set(spectating && ms.phase !== 'ended'); this.specFlag.set(spectating);
    // the fast-forward's held picture sits dimmed under the pill (ui/skip.ts)
    this.root.classList.toggle('ffwd', spectating && skipAhead.on && w.mode === 'lss' && ms.phase === 'play');
    if (spectating) {
      this.specName.set(up(sub.name)); this.specChip.set(chipCss(sub.id));
      // out early: the rest of the episode can be run ahead to the buzzer (ui/skip.ts) instead of watched
      const sk = skipAhead, g = f.glyph('interact');
      // (not in the first moments after the knockout, while ELIMINATED is being read: a press does nothing yet)
      const st = w.mode !== 'lss' || ms.phase !== 'play' ? '' : sk.on ? 'ff' : !sk.ready ? '' : sk.t >= 0 ? (sk.latch ? 'arm-l' : 'arm-h') : sk.latch ? 'l' : 'h';
      // (the fast-forward voices no knockouts: its pill counts the floor down as they go)
      const left = st === 'ff' ? w.aliveCount() : 0;
      const key = st && st + g + left;
      if (key !== this.specKey) {
        this.specKey = key;
        const k = `<span class="key sm">${esc(g)}</span>`, to = '<span class="ff">SKIPPING TO THE BUZZER</span>';
        this.specHint.innerHTML = st === 'ff' ? `<span class="ff">▶▶ FAST FORWARD</span><span class="ff-n">${left} LEFT</span>${k}STOP`
          : st === 'arm-h' ? `${k}${to}` : st === 'arm-l' ? `${to}${k}CANCEL`
          : st === 'l' ? `${k}SKIP TO THE BUZZER` : st === 'h' ? `${k}HOLD · SKIP TO THE BUZZER` : '';
        this.specHint.classList.toggle('arming', st === 'arm-h' || st === 'arm-l');
      }
      // the arming hold (or the latched countdown) fills the pill
      if (sk.t >= 0) this.specFill.set((Math.min(1, sk.t / SKIP_ARM) * 100).toFixed(1) + '%');
    }

    // ---- composure ----
    const comp = Math.max(0, sub.comp);
    this.compNum.set(Math.ceil(comp));
    this.compFill.set((Math.round(comp * 2) / 2) + '%');
    this.compLow.set(comp <= 30);
    let state = '';
    if (sub.state === 'ko') state = 'DOWN';
    else if (sub.downT > 0) state = 'DOWN';
    else if (sub.gunkT > 0) state = 'GUNKED ' + sub.gunkT.toFixed(1);
    else if (sub.tauntT > 0) state = 'SHOWBOATING';
    else if (sub.protect > 0) state = 'PROTECTED ' + sub.protect.toFixed(1);
    else if (sub.stun > 0.05) state = 'STAGGERED';
    else if (sub.rattle > 0) state = 'SEEING STARS ' + sub.rattle.toFixed(1);
    else if (sub.brace) state = 'GUARDING';
    else if (live && w.time - sub.lastHurt > T.regenDelay && comp < T.regenCap) state = 'RECOVERING';
    else if (live && w.mode === 'lss' && w.time < T.warmUp) state = 'WARM-UP 0:' + String(Math.ceil(T.warmUp - w.time)).padStart(2, '0');
    this.compStateVis.set(state !== ''); if (state) this.compState.set(state);
    const g = sub.gadget, armed = !!g && !sub.hands && !sub.gold;
    const driving = sub.state === 'cart' || sub.state === 'ride';
    // dodge chip: on wheels the same button is the brake
    const dcd = driving ? 0 : sub.dodgeCd / T.dodgeCd;
    this.cdDodgeLab.set(driving ? 'BRAKE' : 'DODGE');
    this.cdDodge.set(Math.round((1 - clamp(dcd, 0, 1)) * 20) * 5 + '%'); this.cdDodgeReady.set(dcd <= 0);
    // attack chip: named for what the button does this instant
    let acd: number, alab: string;
    if (sub.state === 'cart') { acd = sub.boostCd / T.boostCd; alab = 'BOOST'; }
    else if (sub.state === 'ride') { acd = 0; alab = 'RIDING'; }
    else if (armed) {
      const k = g!.kind;
      acd = k === 'blaster' ? (g!.reload > 0 ? g!.reload / T.dartReload : sub.fireCd / T.dartInterval) : sub.atkCd / (k === 'bat' ? T.batCd : k === 'noodle' ? T.noodleCd : k === 'balls' ? T.ballCd : k === 'gunk' ? T.gunkCd : T.marblesCd);
      alab = k === 'bat' && sub.charge >= T.homerMin ? 'HOME RUN' : k === 'blaster' && g!.reload > 0 ? 'RELOAD' : ATK_LABEL[k] ?? 'USE';
    } else {
      acd = Math.max(sub.shoveCd, sub.atkCd) / (T.haymakerRecover + T.comboCd);
      const running = sub.speed >= T.tackleMinSpeed && sub.cmd.sprint && sub.tackleCd <= 0;
      alab = sub.gold ? 'SLAM' : sub.charge > 0.12 || sub.atkKind === 'charge' ? 'CHARGE' : sub.tackleT > 0 || sub.atkKind === 'tackle' || running ? 'TACKLE' : sub.comboT > 0 && sub.combo === 2 ? 'HAYMAKER' : 'JAB';
    }
    this.cdShove.set(Math.round((1 - clamp(acd, 0, 1)) * 20) * 5 + '%'); this.cdShoveReady.set(acd <= 0);
    this.cdDodgeKey.set(f.glyph('dodge')); this.cdShoveKey.set(f.glyph('attack'));
    this.cdShoveLab.set(alab);
    // taunt chip: the composure bonus has its own cooldown
    const tg = f.glyph('taunt');
    // (going up a ramp and in the air the same button throws the trick)
    const wh = sub.state === 'cart' ? w.carts[sub.cartId] : sub.state === 'ride' ? w.rides[sub.rideId] : null, up1 = !!wh && (wh.fly > 0 || wh.ramp >= 0);
    this.cdXVis.set(tg !== '—' && (!driving || up1) && !sub.gold);
    this.cdXKey.set(tg); this.cdXLab.set(up1 ? 'TRICK' : sub.tauntCd > 0 ? 'TAUNT' : 'TAUNT +' + T.tauntHeal);
    const xk = up1 ? (wh!.trick > 0 ? 1 - wh!.trick / T.trickTime : wh!.tricks >= T.trickMax ? 0 : 1) : 1 - clamp(sub.tauntCd / T.tauntCd, 0, 1);
    this.cdX.set(Math.round(xk * 20) * 5 + '%'); this.cdXReady.set(up1 ? wh!.trick <= 0 && wh!.tricks < T.trickMax : sub.tauntCd <= 0);

    // ---- counts + hotbar ----
    this.updateMeters(w, sub, f.me === sub.id);
    if (this.flyQ.length) { for (const ev of this.flyQ) this.grabFly(ev, f); this.flyQ.length = 0; }
    this.hotAcc += f.dt;
    if (this.hotAcc >= 0.1) { this.hotAcc = 0; this.buildHot(w, sub); }
    this.paintHot(w, sub, f);

    // ---- minimap (15 Hz) ----
    this.miniWrap.set(set.minimap && !this.mapOpen);
    this.miniAcc += f.dt;
    if (set.minimap && !this.mapOpen && this.miniAcc >= 0.066) { this.miniAcc = 0; this.mini.draw(w, f.me, f.watch, f.view.camYaw, now); }
    if (this.mapOpen) this.bigMap.draw(w, f.me, f.watch, f.view.camYaw, now);

    // ---- coach + markers ----
    this.coach.frame(f, spectating);
    this.updateMarkers(w, me, f, live && !spectating);

    // ---- practice ----
    const tut = ms.tut;
    if (tut && ms.phase !== 'intro') {
      this.tut.set(true);
      const key = tut.step + f.device + f.glyph('interact');
      if (key !== this.tutKey) {
        this.tutKey = key;
        const st = PRACTICE_STEPS[Math.min(tut.step, PRACTICE_STEPS.length - 1)];
        this.tutStep.set(`${Math.min(tut.step + 1, PRACTICE_STEPS.length)} / ${PRACTICE_STEPS.length}`);
        this.tutTitle.set(up(st.title));
        const tok: Record<string, string> = { E: f.glyph('interact'), Q: f.glyph('gear'), LMB: f.glyph('attack'), R: f.glyph('rotate'), RMB: f.glyph('brace'), SHIFT: f.glyph('sprint'), T: f.glyph('taunt') };
        this.tutBody.innerHTML = esc(st.body).replace(/\[(E|Q|LMB|R|RMB|SHIFT|T)\]/g, (_m, k) => `<span class="key sm">${esc(tok[k])}</span>`);
      }
    } else this.tut.set(false);

    // ---- full table ----
    if (this.scoresOpen || this.mapScores) { this.scoreAcc += f.dt; if (this.scoreAcc >= 0.25) { this.scoreAcc = 0; this.updateScores(w, f.me); } }
  }

  // ---------- hotbar ----------
  // Slot 1 is bare hands, slot 2 the gadget in hand, slots 3–5 the kits within reach (tote, own cart, own bin).
  // A kit keeps its slot for as long as one is in reach, so the numbers do not shuffle under the player's fingers.
  private kitIds = new Map<ItemKind, number[]>();
  private buildHot(w: World, s: Shopper) {
    const hs = this.hotState;
    const g = s.gadget, pv = s.preview;
    const pvKind = pv ? w.items[pv.item].kind : null;
    const noGadgetSel = !g || s.hands || s.gold;
    // 1 · hands
    const h0 = hs[0];
    h0.icon = 'hands'; h0.name = 'BARE HANDS'; h0.meta = 'JAB · CHARGE · TACKLE'; h0.count = 0; h0.sel = noGadgetSel && !pv; h0.stow = false; h0.pipN = 0; h0.reload = -1; h0.wear = -1;
    h0.act = pv ? { a: 'cancel' } : g && !s.hands && !s.gold ? { a: 'hands', v: true } : null;
    if (s.gold) { h0.icon = 'prize'; h0.name = 'GOLDEN BOX'; h0.meta = 'HANDS FULL · SWING IT'; h0.sel = true; h0.act = null; }
    // 2 · gadget
    const h1 = hs[1];
    h1.count = 0; h1.pipN = 0; h1.pipOn = 0; h1.reload = -1; h1.wear = -1; h1.stow = !!g && s.hands;
    if (!g) { h1.icon = ''; h1.name = ''; h1.meta = ''; h1.sel = false; h1.act = null; }
    else {
      h1.icon = g.kind; h1.name = GADGET_NAME[g.kind]; h1.sel = !s.hands && !pv && !s.gold; h1.stow = s.hands || s.gold;
      h1.act = s.hands ? { a: 'hands', v: false } : null;
      if (g.kind === 'blaster') {
        if (g.reload > 0) { h1.reload = 1 - g.reload / T.dartReload; h1.meta = 'RELOADING'; }
        else { h1.pipN = T.dartClip; h1.pipOn = g.ammo; h1.meta = `${g.ammo}/${T.dartClip} DARTS`; }
      } else if (g.kind === 'balls') { h1.pipN = T.ballCount; h1.pipOn = g.ammo; h1.meta = `${g.ammo} LEFT`; }
      else if (g.kind === 'gunk') { h1.pipN = T.gunkCount; h1.pipOn = g.ammo; h1.meta = `${g.ammo} LEFT · SLIPPERY`; }
      else if (g.kind === 'marbles') { h1.pipN = T.marblesCount; h1.pipOn = g.ammo; h1.meta = `${g.ammo} LEFT · DROP BEHIND YOU`; }
      else if (g.kind === 'noodle') { h1.wear = clamp(g.ammo / T.noodleUses, 0, 1); h1.meta = wearMeta(g.ammo) + ' · THIRD HIT TRIPS'; }
      else { h1.wear = clamp(g.ammo / T.batUses, 0, 1); h1.meta = wearMeta(g.ammo) + ' · HOLD FOR A HOME RUN'; }
    }
    // 3–5 · kits
    const kits = this.kitIds; kits.clear();
    for (const id of usableItems(w, s)) {
      const it = w.items[id], def = ITEMS[it.kind];
      if (!def.gadget && !def.build) continue;
      let a = kits.get(it.kind); if (!a) { a = []; kits.set(it.kind, a); }
      // prefer the copy in the tote: it is the one already in hand
      if (it.loc === Loc.Tote) a.unshift(id); else a.push(id);
    }
    const hk = this.hotKinds;
    for (let i = 0; i < hk.length; i++) if (hk[i] && !kits.has(hk[i]!)) hk[i] = null;
    let extra = 0;
    for (const k of kits.keys()) {
      if (hk.includes(k)) continue;
      const free = hk.indexOf(null);
      if (free >= 0) hk[free] = k; else extra += kits.get(k)!.length;
    }
    for (let i = 0; i < hk.length; i++) {
      const h = hs[2 + i], k = hk[i];
      h.pipN = 0; h.reload = -1; h.wear = -1; h.stow = false;
      if (!k) { h.icon = ''; h.name = ''; h.meta = ''; h.count = 0; h.sel = false; h.act = null; continue; }
      const ids = kits.get(k)!, def = ITEMS[k], item = ids[0];
      h.icon = k; h.count = ids.length;
      if (def.build) {
        h.name = up(PIECES[def.build].name); h.sel = pvKind === k;
        h.meta = h.sel ? 'PLACING' : 'BUILD KIT';
        h.act = h.sel ? { a: 'cancel' } : { a: 'build', item };
      } else {
        h.name = up(def.name); h.sel = false; h.meta = 'OPEN TO EQUIP';
        h.act = s.act ? null : { a: 'open', item };
      }
    }
    this.hotMoreVis.set(extra > 0); if (extra > 0) this.hotMore.set('+' + extra);
  }
  private paintHot(w: World, s: Shopper, f: FrameInfo) {
    let sel = 0;
    for (let i = 0; i < HOT; i++) {
      const h = this.hotState[i], e = this.hot[i];
      const has = h.icon !== '';
      e.empty.set(!has); e.sel.set(h.sel); e.stow.set(h.stow);
      if (has && e.icName !== h.icon) { e.icName = h.icon; setIco(e.ic, h.icon); }
      e.cntVis.set(h.count > 1); if (h.count > 1) e.cnt.set('×' + h.count);
      e.pipWrap.set(h.pipN > 0 && h.reload < 0);
      for (let k = 0; k < e.pips.length; k++) { e.pips[k].vis.set(k < h.pipN); e.pips[k].on.set(k < h.pipOn); }
      // one thin bar under the pictogram: reload progress, or how much life a foam weapon has left
      const bar = h.reload >= 0 ? h.reload : h.wear;
      e.rl.set(bar >= 0); e.rlWear.set(h.reload < 0 && h.wear >= 0); if (bar >= 0) e.rlFill.set(Math.round(bar * 100) + '%');
      if (h.sel) sel = i;
    }
    // live ammo for the gadget slot between rebuilds
    const g = s.gadget, e1 = this.hot[1], h1 = this.hotState[1];
    if (g && (g.kind === 'bat' || g.kind === 'noodle')) {
      const w0 = clamp(g.ammo / (g.kind === 'bat' ? T.batUses : T.noodleUses), 0, 1);
      if (w0 !== h1.wear) { h1.wear = w0; e1.rlFill.set(Math.round(w0 * 100) + '%'); h1.meta = wearMeta(g.ammo) + (g.kind === 'bat' ? ' · HOLD FOR A HOME RUN' : ' · THIRD HIT TRIPS'); }
    } else if (g && g.reload <= 0) {
      for (let k = 0; k < e1.pips.length; k++) e1.pips[k].on.set(k < g.ammo); h1.pipOn = g.ammo;
      h1.meta = g.kind === 'blaster' ? `${g.ammo}/${T.dartClip} DARTS` : g.kind === 'gunk' ? `${g.ammo} LEFT · SLIPPERY` : g.kind === 'marbles' ? `${g.ammo} LEFT · DROP BEHIND YOU` : `${g.ammo} LEFT`;
    }
    const hs = this.hotState[sel];
    this.hotName.set(hs.name); this.hotMeta.set(hs.meta);
    // the label speaks up when the selection or its state changes, then gets out of the way
    const key = sel + hs.name + hs.meta;
    if (key !== this.hotKey) { this.hotKey = key; this.hotShow = 3.2; } else if (this.hotShow > 0) this.hotShow -= f.dt;
    this.hotIdle.set(this.hotShow <= 0 && !s.preview && !(s.gadget && s.gadget.reload > 0) && !(s.gadget && !s.hands && (s.gadget.kind === 'bat' || s.gadget.kind === 'noodle') && s.gadget.ammo <= 2));
    this.gearKey.set(f.glyph('gear'));
    const pad = f.device === 'pad', touch = f.touch;
    for (let i = 0; i < HOT; i++) this.hot[i].key.set(touch ? '' : pad ? (i === 0 ? 'D◀' : '') : String(i + 1));
    void w;
  }
  // number key / tap on a slot → the action that selects it (null when there is nothing to do)
  hotbar(n: number): WheelAction | null {
    if (!this.w || n < 0 || n >= HOT) return null;
    const s = this.w.shoppers[this.me];
    if (!s || s.state === 'ko' || s.state === 'out') return null;
    this.buildHot(this.w, s);
    return this.hotState[n].act;
  }
  // gamepad: step to the next occupied slot
  hotbarCycle(): WheelAction | null {
    if (!this.w) return null;
    const s = this.w.shoppers[this.me];
    if (!s || s.state === 'ko' || s.state === 'out') return null;
    this.buildHot(this.w, s);
    let cur = 0;
    for (let i = 0; i < HOT; i++) if (this.hotState[i].sel) cur = i;
    for (let k = 1; k <= HOT; k++) {
      const i = (cur + k) % HOT, h = this.hotState[i];
      if (h.icon === '') continue;
      // a gadget kit is opened on purpose, not by cycling past it
      if (i >= 2 && h.act && h.act.a === 'open') continue;
      if (i === 0 && !h.act) return s.preview ? { a: 'cancel' } : null;
      return h.act;
    }
    return null;
  }
  hotbarAt(x: number, y: number): number {
    for (let i = 0; i < HOT; i++) { const r = this.hot[i].root.getBoundingClientRect(); if (x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 2 && y <= r.bottom + 2) return i; }
    return -1;
  }

  // ---------- compass ----------
  private cmpLast = -999;
  private updateCompass(w: World, me: Shopper, sub: Shopper, f: FrameInfo, on: boolean) {
    // sim yaw 0 looks east (+x), a quarter turn looks south (+y): bearing clockwise from north
    let brg = f.view.camYaw * 180 / Math.PI + 90;
    brg = ((brg % 360) + 360) % 360;
    if (Math.abs(brg - this.cmpLast) > 0.2) {
      this.cmpLast = brg;
      this.cmpTrack.set(`translateX(${(-(brg + 180) * CMP_EM).toFixed(2)}em)`);
    }
    let n = 0;
    const put = (icon: string, x: number, y: number, alarm: boolean, showDist = true, show = false) => {
      if (n >= this.cmpMarks.length) return;
      const m = this.cmpMarks[n++];
      const dx = x - sub.x, dy = y - sub.y, d = Math.hypot(dx, dy);
      let rel = Math.atan2(dy, dx) * 180 / Math.PI + 90 - brg;
      rel = ((rel + 540) % 360) - 180;
      const edge = Math.abs(rel) > CMP_HALF;
      const c = clamp(rel, -CMP_HALF, CMP_HALF);
      m.vis.set(true); m.edge.set(edge); m.tone.set(alarm); m.show.set(show);
      m.pos.set(`translateX(${(c * CMP_EM).toFixed(1)}em)`);
      if (m.icName !== icon) { m.icName = icon; setIco(m.ic, icon); }
      m.dist.set(showDist ? Math.round(d) + 'M' : '');
    };
    if (on && me.state !== 'out') {
      const sg = w.ms.seg;
      if (sg && sg.phase !== 'done' && sg.jump) { const q = course(sg.jump.dir, RUN + 6); put('jump', q.x, q.y, false, true, true); }
      else if (sg && sg.phase !== 'done' && sg.holder !== me.id && !(sg.kind === 'lights' && deptAt(me.x, me.y) === sg.dept)) put(SEG_ICON[sg.kind], sg.x, sg.y, false, true, true);
      const c = me.cartId >= 0 ? w.carts[me.cartId] : null;
      if (c && me.state !== 'cart' && Math.hypot(c.x - me.x, c.y - me.y) > 3) put('cart', c.x, c.y, c.thief >= 0 && c.thief !== me.id);
      const lost = this.lostCart(w, me);
      if (lost) put('hands', lost.x, lost.y, true);
      const bin = w.binOf(me.id);
      if (bin && Math.hypot(bin.x - me.x, bin.y - me.y) > 3) put('bin', bin.x, bin.y, false);
      const ms = w.ms, d = deptAt(me.x, me.y);
      // the way out: the Demo Court is the last floor to stay open
      if (ms.carpetOn || w.closed[d] || w.warn[d] > 0) put('rocket', 42, 42, true);
      else if (ms.restockIn >= 0) put('rocket', 42, 42, false);
      for (let i = 0; i < 9; i++) if (w.warn[i] > 0 && i !== d) put('lock', (i % 3) * D + D / 2, Math.floor(i / 3) * D + D / 2, false, false);
    }
    for (; n < this.cmpMarks.length; n++) this.cmpMarks[n].vis.set(false);
  }

  private order: Shopper[] = [];
  private updateStandings(w: World, meId: number) {
    const lss = w.mode === 'lss';
    const me = w.shoppers[meId];
    const ord = this.order; ord.length = 0;
    for (const s of w.shoppers) if (lss || !s.gone || s === me) ord.push(s); // (a Toy Run drops whoever left the show from its standings)
    const n = ord.length;
    this.standVis.set(n > 2);
    if (lss) {
      // most recent eliminations, then the local player
      ord.sort((a, b) => (b.outAt - a.outAt) || a.id - b.id);
      const alive = w.aliveCount();
      let k = 0;
      for (const s of ord) {
        if (s.state !== 'out' || k >= 3 || s.id === meId) continue;
        const r = this.rows[k++];
        r.vis.set(true); r.rank.set(ordinal(s.place || alive + 1).toUpperCase()); r.chip.set(chipCss(s.id)); r.name.set(up(s.name));
        r.total.set('OUT'); r.me.set(false); r.out.set(true);
      }
      {
        const r = this.rows[k++], out = me.state === 'out';
        r.vis.set(true); r.rank.set(out ? ordinal(me.place || alive + 1).toUpperCase() : '—'); r.chip.set(chipCss(meId)); r.name.set('YOU'); r.total.set(out ? 'OUT' : `${me.stat.kos} KO`); r.me.set(true); r.out.set(out);
      }
      for (; k < this.rows.length; k++) this.rows[k].vis.set(false);
      this.placeNum.set(me.state === 'out' ? ordinal(me.place || alive + 1).toUpperCase() : 'ALIVE');
      this.gap.set(`${me.stat.kos} KO`);
      return;
    }
    ord.sort((a, b) => b.score - a.score || a.id - b.id);
    let myIdx = 0;
    for (let i = 0; i < n; i++) if (ord[i].id === meId) myIdx = i;
    let higher = 0; for (const s of ord) if (s.score > me.score) higher++;
    const place = higher + 1;
    this.placeNum.set(ordinal(place).toUpperCase());
    if (w.ms.phase === 'play' && w.mode === 'toyrun') this.leadCheck(w, ord, meId, place);
    if (n < 2) this.gap.set('SOLO FLOOR');
    else if (place === 1) {
      const second = ord[0].id === meId ? ord[1] : ord[0];
      const d = me.score - second.score;
      this.gap.set(d === 0 ? `LEVEL WITH ${up(second.name)}` : `+${d} OVER ${up(second.name)}`);
    } else this.gap.set(`−${ord[0].score - me.score} TO ${up(ord[0].name)}`);
    let k = 0;
    const put = (s: Shopper) => {
      const r = this.rows[k++];
      let rank = 1; for (const o of ord) if (o.score > s.score) rank++;
      r.vis.set(true); r.rank.set(rank); r.chip.set(chipCss(s.id)); r.name.set(s.id === meId ? 'YOU' : up(s.name));
      r.total.set(s.score); r.me.set(s.id === meId); r.out.set(false);
    };
    for (let i = 0; i < Math.min(n, 3); i++) put(ord[i]);
    if (myIdx >= 3) put(ord[myIdx]);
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
        } else if (w.mode === 'toyrun' && c.driver < 0 && c.items.length && c.loose > w.time && me.state !== 'ko') {
          list.push({ key: 'loose', text: 'YOUR CART IS UP FOR GRABS · GET BACK ON IT', tone: 2, icon: 'cart', val: '', meter: (c.loose - w.time) / T.looseWindow, until: 0, pri: 1 });
        }
      }
      const d = deptAt(me.x, me.y);
      if (w.closed[d]) list.push({ key: 'leave', text: 'LEAVE NOW · THIS FLOOR IS CLOSED', tone: 2, icon: 'door', val: '−10/S', meter: -1, until: 0, pri: 0 });
      else if (w.warn[d] > 0) list.push({ key: 'closing-here', text: `${up(roomShort(w.map.plan, d))} IS CLOSING · FOLLOW THE ARROWS`, tone: 2, icon: 'door', val: mmss(w.warn[d]), meter: -1, until: 0, pri: 0 });
      if (ms.carpetOn) {
        const out = w.carpetR !== Infinity && Math.hypot(me.x - 42, me.y - 42) > w.carpetR;
        list.push(out ? { key: 'carpet', text: 'GET ON THE RED CARPET', tone: 2, icon: 'rocket', val: '−10/S', meter: -1, until: 0, pri: 0 }
          : { key: 'carpet', text: 'RED CARPET IS SHRINKING', tone: 0, icon: 'rocket', val: w.carpetR > 0 ? w.carpetR.toFixed(1) + ' M' : '0 M', meter: -1, until: 0, pri: 3 });
      }
      // other departments on warning
      let a = -1, b = -1, t = 0;
      for (let i = 0; i < 9; i++) if (w.warn[i] > 0 && i !== d) { if (a < 0) a = i; else if (b < 0) b = i; t = w.warn[i]; }
      if (a >= 0 && !(w.warn[d] > 0)) list.push({ key: 'closing', text: `${up(roomShort(w.map.plan, a))}${b >= 0 ? ' + ' + up(roomShort(w.map.plan, b)) : ''} CLOSING`, tone: 0, icon: 'lock', val: mmss(t), meter: -1, until: 0, pri: 4 });
      if (ms.restockIn >= 0) list.push({ key: 'restock-in', text: 'RESTOCK INCOMING · DEMO COURT', tone: 1, icon: 'rocket', val: mmss(ms.restockIn), meter: -1, until: 0, pri: 3 });
      // (not while the practice aisle is teaching you to take your own cart back)
      const chase = me.cartId < 0 && w.time - me.lostT < 20 ? this.lostCart(w, me) : null;
      if (me.cartId < 0 && me.state === 'foot' && now - this.stolenAt > 6 && !(ms.tut && ms.tut.step <= 2)) list.push({ key: 'nocart', text: chase ? `CATCH ${this.name(chase.owner)} · KNOCK THEM OFF AND TAKE IT BACK` : 'NO CART · PULL ONE FROM ANY RETURN RACK', tone: 0, icon: 'cart', val: '', meter: -1, until: 0, pri: 8 });
    }
    // (a move tip steps aside while our own knockout is being called out: see koCall)
    for (const a of this.timed) if (a.key !== 'tip' || now >= this.koCallUntil) list.push(a);
    list.sort((x, y) => x.pri - y.pri);
    // (the practice aisle has nothing but the one thing it is teaching)
    let some = this.alertEls.length;
    if (!ms.tut) {
      let urgent = 0; while (urgent < list.length && list[urgent].pri <= 1) urgent++;
      const t = turns(urgent, live && !!ms.seg && !this.mapOpen && !this.scoresOpen, list.length - urgent, notices.said, this.turns);
      some = t.urgent + t.rest; if (!t.coach) this.coach.hush(0.15);
    }
    for (let i = 0; i < this.alertEls.length; i++) {
      const e = this.alertEls[i], a = i < some ? list[i] : undefined;
      e.vis.set(!!a);
      if (!a) continue;
      if (e.root.dataset.tone !== String(a.tone)) e.root.dataset.tone = String(a.tone);
      if (e.icName !== a.icon) { e.icName = a.icon; setIco(e.ic, a.icon); }
      e.text.set(a.text);
      e.valVis.set(a.val !== ''); if (a.val) e.val.set(a.val);
      e.meter.set(a.meter >= 0);
      if (a.meter >= 0) { const n = Math.round(a.meter * e.segs.length); for (let k = 0; k < e.segs.length; k++) e.segs[k].set(k < n); }
    }
    void f;
  }

  // where on screen the focused thing is (sim space → offset from the screen centre, px)
  private focusPoint(w: World, s: Shopper, fo: Focus, f: FrameInfo): boolean {
    let x = 0, y = 0, z = 0;
    switch (fo.kind) {
      case 'bay': { const b = w.map.bays[fo.id]; if (!b) return false; x = b.x; y = b.y; z = b.z + 0.75; break; }
      case 'item': { const it = w.items[fo.id]; if (!it) return false; x = it.x; y = it.y; z = it.z + 0.35; break; }
      case 'handle': { const c = w.carts[fo.id]; if (!c) return false; handlePos(c, this.hp); x = this.hp.x; y = this.hp.y; z = c.z + 1.05; break; }
      case 'side': { const c = w.carts[fo.id]; if (!c) return false; x = c.x; y = c.y; z = c.z + 0.95; break; }
      case 'bin': case 'piece': { const p = w.pieces[fo.id]; if (!p) return false; x = p.x; y = p.y; z = Math.min(1.2, p.top * 0.6); break; }
      case 'rack': { const sp = w.map.spawns[fo.id]; if (!sp) return false; x = sp.rackX; y = sp.rackY; z = 1.0; break; }
      case 'ride': { const r = w.rides[fo.id]; if (!r) return false; x = r.x; y = r.y; z = r.z + 0.8; break; }
      case 'drop': { const d = w.drops.find(o => o.id === fo.id); if (!d) return false; x = d.x; y = d.y; z = d.stand !== undefined ? 1.05 : 0.35; break; }
      case 'cord': x = 42; y = 42; z = 1.7; break;
      default: return false;
    }
    if (!f.view.project(x, y, z, this.prj)) return false;
    void s;
    return true;
  }

  private updateCentre(w: World, s: Shopper, f: FrameInfo, spectating = false) {
    const mode = s.downT > 0 ? 'down' : s.preview ? 'build' : s.state === 'cart' || s.state === 'ride' ? 'drive' : s.aiming ? 'aim' : s.brace ? 'brace' : 'foot';
    if (this.ret.dataset.mode !== mode) this.ret.dataset.mode = mode;
    const act = s.act;
    // hold ring
    if (act && act.dur > 0) {
      this.ringVis.set(true);
      const q = Math.round(clamp(act.t / act.dur, 0, 1) * 60);
      if (q !== this.ringLast) { this.ringLast = q; this.ring.setAttribute('stroke-dashoffset', (263.9 * (1 - q / 60)).toFixed(1)); }
    } else { this.ringVis.set(false); this.ringLast = -1; }
    // spectating: the watched shopper's prompts are not ours to press (our interact skips ahead: see the spectate pill)
    if (spectating) { this.prompt.set(false); this.pv.set(false); this.anchored = false; return; }

    const pv = s.preview;
    if (pv) {
      this.prompt.set(false); this.pv.set(true);
      const kind = ITEMS[w.items[pv.item].kind].build!;
      if (this.pvIcName !== kind) { this.pvIcName = kind; setIco(this.pvIc, kind); }
      this.pvName.set(up(PIECES[kind].name));
      const building = !!act && act.kind === 'build';
      this.pvBad.set(!pv.ok && !building);
      let clear = 'CLEAR TO BUILD';
      if (kind === 'ramp' && pv.ok) { // what a run at it would do
        const d = (pv.rot + 1) % 4, ux = [1, 0, -1, 0][d], uy = [0, 1, 0, -1][d], half = PIECES.ramp.d / 2, v = T.rampTop - 0.3, c = s.cartId >= 0 ? w.carts[s.cartId] : null, x = pv.x + ux * half, y = pv.y + uy * half;
        trace(w, x, y, PIECES.ramp.top, ux * v, uy * v, launchVz(v, c ? w.bulkOf(c.items) / T.cartCap : 0), this.arc);
        const m = Math.round(Math.hypot(this.arc.x - x, this.arc.y - y));
        clear = this.arc.wall ? `${this.arc.sign ? 'DOOR SIGN' : 'WALL'} ${m} M OUT · TURN IT ROUND` : `LANDS ${m} M OUT`;
      }
      this.pvState.set(building ? 'BUILDING — HOLD STILL' : pv.ok ? clear : up(pv.reason || 'BLOCKED'));
      const k = (a: string, l: string) => `<span><span class="key sm">${esc(f.glyph(a as any))}</span>${l}</span>`;
      const sig = building ? k('gear', 'CANCEL') : k('interact', 'BUILD') + k('rotate', 'ROTATE') + k('gear', 'CANCEL');
      if (sig !== this.pvSig) { this.pvSig = sig; this.pvHint.innerHTML = sig; }
      this.anchored = false;
      return;
    }
    this.pv.set(false);
    const v = s.verb;
    let show = true;
    if (act && act.kind !== 'build') {
      this.pRow.set(true); this.pKeyVis.set(false);
      let lab = ACT_LABEL[act.kind] ?? up(act.kind);
      if (act.kind === 'retag' && w.carts[act.a] && w.carts[act.a].owner < 0) lab = 'TAGGING';
      this.pLabel.set(lab);
      this.pBlockVis.set(false); this.pAltVis.set(false);
      this.pNameVis.set(!!v && !!v.name); if (v && v.name) this.pName.set(up(v.name));
    } else if (s.state === 'ride') {
      this.pRow.set(true); this.pKeyVis.set(true); this.pKey.set(f.glyph('release')); this.pLabel.set('CLIMB OUT');
      this.pBlockVis.set(false); this.pAltVis.set(false); this.pNameVis.set(false);
    } else if (!v || (s.gold && this.now - this.goldAt > 5)) show = false; // you know you are holding it
    else {
      const hasLabel = !!v.label && !v.blocked;
      this.pRow.set(hasLabel);
      if (hasLabel) { this.pKeyVis.set(true); this.pKey.set(f.glyph('interact')); this.pLabel.set(up(v.label)); }
      this.pBlockVis.set(!!v.blocked); if (v.blocked) this.pBlock.set(up(v.blocked));
      this.pNameVis.set(!!v.name); if (v.name) this.pName.set(up(v.name));
      let alt = v.alt ?? '';
      this.pAltVis.set(!!alt);
      if (alt) {
        // "Q to pick a box" / "Hold X to dismantle" → key chip + words
        let html: string;
        const m = /^(Hold )?([A-Z])\b\s*(?:to\s+)?(.*)$/.exec(alt);
        if (m) html = `${m[1] ? 'HOLD ' : ''}<span class="key sm">${esc(f.glyph(m[2] === 'Q' ? 'gear' : m[2] === 'X' ? 'dismantle' : 'interact'))}</span>${esc(up(m[3]))}`;
        else html = esc(up(alt));
        if (html !== this.pAltSig) { this.pAltSig = html; this.pAlt.innerHTML = html; }
      }
    }
    if (s.downT > 0) show = false; // on the floor: the card saying why has the middle of the screen to itself
    const wheels = s.state === 'cart' ? w.carts[s.cartId] : s.state === 'ride' ? w.rides[s.rideId] : null;
    if (wheels && (wheels.fly > 0 || (wheels.ramp >= 0 && wheels.speed > 4))) show = false; // up a ramp and over: nothing to press but the trick
    this.prompt.set(show);
    if (!show) { this.anchored = false; return; }
    // pin beside the focus, kept inside the middle of the frame so it never drifts into a corner cluster
    const W = f.view.width, H = f.view.height;
    const em = 16 * clamp(Math.min(W / 1600, H / 900), 0.44, 1.7) * this.host.settings.hudScale;
    let tx = em * 2.6, ty = -em * 0.9;
    const fo = s.focus;
    if (fo && s.state !== 'ride' && this.focusPoint(w, s, fo, f)) {
      tx = clamp(this.prj.x - W / 2 + em * 2.2, -W * 0.2, W * 0.24);
      ty = clamp(this.prj.y - H / 2 - em * 0.9, -H * 0.24, H * 0.2);
      // stay clear of the reticle itself
      if (Math.abs(tx) < em * 2.2 && Math.abs(ty + em * 0.9) < em * 1.6) tx = em * 2.2;
    }
    // ...and of the player's own shopper, who stands just off-centre in the over-the-shoulder view
    if (s.state !== 'ko' && f.view.project(s.x, s.y, s.z + 1.15, this.prj)) {
      const px = this.prj.x - W / 2, py = this.prj.y - H / 2;
      const halfW = em * 3.4, top = py - em * 6.5;
      if (ty > top - em * 2.5 && tx > px - halfW - em * 9 && tx < px + halfW) tx = tx + em * 4.5 >= px ? px + halfW : px - halfW - em * 9;
      tx = clamp(tx, -W * 0.3, W * 0.3);
    }
    if (!this.anchored || this.host.settings.reduceMotion) { this.ax = tx; this.ay = ty; this.anchored = true; }
    else { const k = 1 - Math.exp(-f.dt * 14); this.ax += (tx - this.ax) * k; this.ay += (ty - this.ay) * k; }
    this.promptPos.set(`translate(${this.ax.toFixed(0)}px,${this.ay.toFixed(0)}px)`);
  }

  // ---------- brawling: charge ring, combo, knockdown, lock-on reticle, incoming threats ----------
  private updateBrawl(w: World, me: Shopper, sub: Shopper, f: FrameInfo, active: boolean, spectating: boolean) {
    const now = this.now;
    // charge ring
    const need = sub.gadget && !sub.hands && sub.gadget.kind === 'bat' ? T.homerMin : T.chargeMin;
    if (active && sub.charge > 0.1) {
      this.chgVis.set(true);
      const q = Math.round(clamp(sub.charge / T.chargeMax, 0, 1) * 40);
      if (q !== this.chgLast) { this.chgLast = q; this.chg.setAttribute('stroke-dashoffset', (251.3 * (1 - q / 40)).toFixed(1)); }
      this.chgHot.set(sub.charge >= need);
    } else { this.chgVis.set(false); this.chgLast = -1; }
    if (this.combo.on && now > this.comboUntil) this.combo.set(false);
    // flat on the floor
    const flat = active && sub.downT > 0;
    this.down.set(flat);
    if (flat) { this.downWord.set(sub.gunkT > 0 ? 'DOWN · GUNKED' : 'DOWN'); this.downFill.set(Math.round((1 - clamp(sub.downT / Math.max(T.downTime, sub.downT), 0, 1)) * 20) * 5 + '%'); }

    // lock-on / assist reticle
    const id = active && !spectating ? (f.lock >= 0 ? f.lock : me.downT > 0 ? -1 : f.assist) : -1;
    const t = id >= 0 ? w.shoppers[id] : null;
    if (t && t.state !== 'out' && f.view.project(t.x, t.y, t.z + (t.downT > 0 || t.state === 'ko' ? 0.45 : 1.0), this.prj)) {
      const locked = f.lock >= 0;
      this.lock.set(true); this.lockSoft.set(!locked); this.lockInfo.set(locked);
      this.lockPos.set(`translate(${this.prj.x.toFixed(0)}px,${this.prj.y.toFixed(0)}px)`);
      if (locked) {
        this.lockName.set(up(t.name)); this.lockChip.set(chipCss(t.id));
        const pips = Math.ceil(clamp(t.comp, 0, 100) / 20);
        for (let i = 0; i < 5; i++) this.lockPips[i].set(i < pips);
        const st = t.state === 'ko' ? 'KO' : t.downT > 0 ? 'DOWN' : t.gunkT > 0 ? 'GUNKED' : t.protect > 0 ? 'PROTECTED' : t.stun > 0.05 ? 'STAGGERED' : t.rattle > 0 ? 'SEEING STARS' : t.brace ? 'GUARDING' : t.tauntT > 0 ? 'SHOWBOATING' : t.state === 'cart' ? 'DRIVING' : '';
        this.lockStateVis.set(st !== ''); if (st) this.lockState.set(st);
      }
    } else this.lock.set(false);

    if (active && !spectating && !me.gadget && me.state !== 'ride' && !this.tipSeen.has('stand')) for (const st of w.stands) if (st.drop >= 0 && Math.abs(st.x - me.x) < 6 && Math.abs(st.y - me.y) < 6) { this.tip('stand'); break; }

    if (active && !spectating && w.mode === 'toyrun' && me.state !== 'ride' && !this.tipSeen.has('loose')) for (const c of w.carts) if (c.owner >= 0 && c.owner !== me.id && c.driver < 0 && c.loose - w.time > 2 && c.items.length > 1 && Math.hypot(c.x - me.x, c.y - me.y) < 7) { this.tipAt = -99; this.tip('loose'); break; } // (now or never)

    // who is about to hit you, and what to do about it
    this.tells.update(f, me, active && !spectating && me.downT <= 0, now);
    // four times a second, tell the picture where the HUD is talking so the comic words keep off it
    if ((this.rectAcc += f.dt) > 0.25) {
      this.rectAcc = 0;
      if (!this.rectEls.length) { this.rectEls = [...(this.root.parentElement ?? this.root).querySelectorAll<HTMLElement>('.tl, .tut, .tr, .alerts, .bl, .br, .cap, .elim, .ko, .downw')]; f.view.threatened = id => this.tells.has(id); }
      this.rects.length = 0;
      for (const e of this.rectEls) { const r = e.getBoundingClientRect(); if (r.width > 4 && r.height > 4) this.rects.push({ x0: r.left, y0: r.top, x1: r.right, y1: r.bottom }); }
    }
    const hr = f.view.hudRects; hr.length = 0; for (const r of this.rects) hr.push(r);
    this.tells.rects(hr);

    // one-time move tips, triggered by what is in front of the player. Not in the opening seconds (the first job is
    // the shelves, and the rival at the next door is no fight yet); guarding is taught once somebody hits you.
    if (active && !spectating && w.time > 12 && now - this.tipAt > 9 && me.state === 'foot' && me.downT <= 0) {
      let near = 99;
      for (const o of w.shoppers) if (o.id !== me.id && o.state !== 'ko' && o.state !== 'out') near = Math.min(near, Math.hypot(o.x - me.x, o.y - me.y));
      const unarmed = !me.gadget || me.hands, hurt = w.time - me.lastHurt < 6;
      if (near < 3.2 && unarmed) this.tip('combo');
      else if (near < 8 && (f.device === 'pad' || f.touch)) this.tip(f.touch ? 'lockTouch' : 'lock');
      else if (near < 8 && near > 3.5 && unarmed && me.cmd.sprint) this.tip('tackle');
      else if (near < 5 && hurt) this.tip('guard');
    }
  }

  private updateMeters(w: World, s: Shopper, own: boolean) {
    // tote: one pictogram per box, bulk in the count
    let used = 0;
    for (let i = 0; i < this.toteCells.length; i++) {
      const c = this.toteCells[i], id = s.tote[i];
      if (id === undefined) { c.vis.set(false); continue; }
      const kind: ItemKind = w.items[id].kind;
      used += ITEMS[kind].bulk;
      c.vis.set(true);
      if (c.kind !== kind) { c.kind = kind; setIco(c.ic, kind); }
    }
    this.toteCount.set(`${used}/${T.toteCap}`); this.toteFull.set(used >= T.toteCap);
    // cart
    const c = s.cartId >= 0 ? w.carts[s.cartId] : null;
    const cb = c ? w.bulkOf(c.items) : 0;
    this.cartCount.set(c ? `${cb}/${T.cartCap}` : '—');
    let status: string, bad = false;
    if (!c) {
      bad = true;
      status = own && this.stolenBy >= 0 && this.now - this.stolenAt < 20 ? `STOLEN BY ${this.name(this.stolenBy)}` : 'NO CART';
    } else if (c.thief >= 0 && c.thief !== s.id) { status = 'BEING RETAGGED'; bad = true; }
    else if (w.mode === 'toyrun' && c.driver < 0 && c.items.length && c.loose > w.time) { status = 'UP FOR GRABS'; bad = true; }
    else status = '';
    this.cartStatus.set(status); this.cartBad.set(bad); this.cartFull.set(!!c && cb >= T.cartCap);
    // bin + pieces
    const bin = w.binOf(s.id);
    this.binWrap.set(!!bin);
    if (bin) this.binCount.set(`${w.bulkOf(bin.items)}/${T.binCap}`);
    const pc = w.pieceCount(s.id);
    this.pieceWrap.set(pc > 0);
    if (pc > 0) this.pieceCount.set(`${pc}/${T.maxPieces}`);
  }

  // markers that land on the same patch of screen stack downward instead of sitting on each other
  private placed: number[] = [];
  private settle(m: Marker, f: FrameInfo, px: number, py: number) {
    const em = 16 * clamp(Math.min(f.view.width / 1600, f.view.height / 900), 0.44, 1.7) * this.host.settings.hudScale;
    const pl = this.placed;
    for (let pass = 0; pass < 3; pass++) {
      let hit = false;
      for (let i = 0; i < pl.length; i += 2) if (Math.abs(pl[i] - px) < em * 5.5 && Math.abs(pl[i + 1] - py) < em * 1.9) { py = pl[i + 1] + em * 2; hit = true; }
      if (!hit) break;
    }
    pl.push(px, py);
    m.pos.set(`translate(${px.toFixed(0)}px,${py.toFixed(0)}px)`);
  }
  private place(m: Marker, f: FrameInfo, x: number, y: number, z: number): boolean {
    const v = f.view, p = this.prj;
    const front = v.project(x, y, z, p);
    const W = v.width, H = v.height, mx = W * 0.07, my = H * 0.13;
    let px = p.x, py = p.y;
    if (front && px > mx && px < W - mx && py > my && py < H - my) { m.arrowVis.set(false); this.settle(m, f, px, py); return true; }
    // clamp to a screen-edge ellipse along the direction of the target
    let dx = px - W / 2, dy = py - H / 2;
    if (!front) { dx = -dx; dy = -dy; if (Math.abs(dx) < 1 && Math.abs(dy) < 1) dy = 1; }
    const ang = Math.atan2(dy, dx);
    const rx = W / 2 - mx, ry = H / 2 - my;
    // an ellipse, not a box: edge markers stay out of the corner clusters
    const k = 1 / Math.hypot(Math.cos(ang) / rx, Math.sin(ang) / (ry * 0.9));
    px = W / 2 + Math.cos(ang) * k; py = H / 2 + Math.sin(ang) * k;
    m.arrowVis.set(true);
    m.arrowRot.set(`rotate(${(ang + Math.PI / 2).toFixed(2)}rad) translateY(-1.7em)`);
    this.settle(m, f, px, py);
    return false;
  }
  // What the host called, in one line, from where this player is standing.
  private updateCard(w: World, me: Shopper, live: boolean) {
    const g = w.ms.seg, on = live && !!g && !this.mapOpen && !this.scoresOpen && (this.turns.card || !!w.ms.tut);
    this.card.set(on); this.cardOn.set(on);
    if (!on || !g) return;
    const lss = w.mode === 'lss', room = up(roomName(w, g.dept)), id = me.id, warn = g.phase === 'warn';
    const nm = (i: number) => (i === id ? 'YOU' : up(w.shoppers[i].name));
    const here = me.state !== 'out' && deptAt(me.x, me.y) === g.dept;
    let s = '', mine = false, bad = false, m = -1, mn = 0;
    if (g.phase === 'done') {
      const take = lss ? `+${Math.round(g.wonN * T.prizeComp)} COMPOSURE` : `+${g.wonN} ${g.wonN === 1 ? 'BOX' : 'BOXES'}`;
      mine = g.won === id; s = g.won < 0 ? 'NOBODY WINS' : g.jump ? `${nm(g.won)} ${mine ? 'WIN' : 'WINS'} WITH ${g.jump.best.toFixed(1)} M · ${take}` : g.wonN <= 0 ? 'ALL PAID OUT' : `${nm(g.won)} ${mine ? 'WIN' : 'WINS'} · ${take}`;
    } else switch (g.kind) {
      case 'golden':
        if (warn) s = `LANDING IN ${room} · BE HOLDING IT AT THE BELL`;
        else if (g.over) { s = 'THE BELL HAS GONE · NEXT HAND ON IT WINS'; }
        else if (g.holder === id) { mine = true; s = 'YOU HAVE IT · HOLD ON UNTIL THE BELL'; }
        else s = g.holder >= 0 ? `${nm(g.holder)} HAS IT · PUT THEM ON THE FLOOR` : 'LOOSE · RUN INTO IT TO GRAB IT';
        break;
      case 'bounty':
        m = g.pool; mn = T.bountyPool;
        if (g.holder === id) { bad = true; s = warn ? 'THERE IS A PRICE ON YOU · STAY UP AND KEEP IT' : 'EVERYONE WANTS YOU ON THE FLOOR'; }
        else s = `KNOCK ${nm(g.holder)} DOWN · A PRIZE EACH TIME`;
        break;
      case 'lights':
        if (warn) s = `POWER GOING OFF IN ${room} · GRAB THE GLOW BOXES`;
        else if (me.glow > 0) { mine = true; s = `CARRYING ${me.glow} · STAY ON YOUR FEET AND IN THE ROOM`; }
        else s = here ? 'RUN OVER THE GLOW BOXES' : `GLOW BOXES IN ${room}`;
        break;
      case 'jump': {
        const j = g.jump!, k = me.state === 'cart' ? w.carts[me.cartId] : me.state === 'ride' ? w.rides[me.rideId] : null, best = j.best.toFixed(1);
        if (warn) s = k ? `LINE UP IN ${room} · LONGEST JUMP WINS` : j.grid.includes(id) && me.cartId >= 0 && w.carts[me.cartId].driver < 0 ? `YOUR CART IS WAITING IN ${room} · LONGEST JUMP WINS` : `GET ON WHEELS AND GET TO ${room} · LONGEST JUMP WINS`;
        else if (k && k.ramp === j.piece && k.fly > 0) { mine = true; s = `${Math.hypot(k.x - k.jx, k.y - k.jy).toFixed(1)} M${j.best > 0 && g.holder !== id ? ` · ${best} TO BEAT` : ''}`; }
        else if (g.over) s = 'THE BELL HAS GONE · THIS ONE STILL COUNTS';
        else if (g.holder === id) { mine = true; s = `YOU LEAD WITH ${best} M`; }
        else if (g.holder < 0) s = k ? 'NOBODY HAS JUMPED YET · KICK OFF ON THE RAMP' : 'NOBODY HAS JUMPED YET · FIND SOME WHEELS';
        else s = `${nm(g.holder)} LEADS WITH ${best} M${j.mine[id] > 0 ? ` · YOU ${j.mine[id].toFixed(1)}` : k ? ' · YOUR TURN' : ''}`;
        if (k && k.fly <= 0) { const a = alongOf(j.dir, me.x, me.y); if (a > RUN - 4 && a < FOOT - 4 && Math.abs(sideOf(j.dir, me.x, me.y)) < 4) this.tip('bigjump'); }
        break;
      }
      case 'cord': {
        const f = frontRunner(w), target = !!f && f.id === id;
        if (warn) s = 'DROPPING IN THE DEMO COURT · LAST HAND ON IT WINS';
        else {
          m = Math.round(clamp(g.pull / T.cordHold, 0, 1) * 10); mn = 10;
          if (g.holder === id) { mine = true; s = 'KEEP PULLING'; }
          else if (target) { bad = true; s = g.holder >= 0 ? `${nm(g.holder)} IS PULLING · THE GUNK IS FOR YOU` : 'THE GUNK IS FOR YOU · GUARD THE CORD'; }
          else s = g.holder >= 0 ? `${nm(g.holder)} IS PULLING · KNOCK THEM OFF` : 'NOBODY IS ON THE CORD';
        }
        break;
      }
    }
    const ic = SEG_ICON[g.kind];
    if (this.cardIcName !== ic) { this.cardIcName = ic; setIco(this.cardIc, ic); }
    this.cardT.set(up(segName[g.kind]));
    const left = g.phase === 'done' || g.over ? -1 : g.len - g.t;
    this.cardVVis.set(left >= 0); if (left >= 0) this.cardV.set((warn ? 'IN ' : '') + mmss(left));
    this.cardS.set(s); this.cardMe.set(mine); this.cardBad.set(bad && !mine); this.cardBig.set(warn && g.t < 3.2);
    this.cardM.set(m >= 0);
    if (m >= 0) for (let k = 0; k < this.cardSegs.length; k++) { this.cardSegs[k].vis.set(k < mn); this.cardSegs[k].on.set(k < m); }
  }

  private updateMarkers(w: World, me: Shopper, f: FrameInfo, on: boolean) {
    this.placed.length = 0;
    // the show first: it keeps its spot and everything else stacks around it
    const g = w.ms.seg;
    let showOn = on && !!g && g.phase !== 'done' && (g.holder !== me.id || !!g.jump) && me.state !== 'out';
    if (showOn && g && g.jump) {
      // where to start from; once lined up, the ramp itself
      const j = g.jump, a = alongOf(j.dir, me.x, me.y), lined = a < FOOT && a > RUN - 5 && Math.abs(sideOf(j.dir, me.x, me.y)) < 4, k = me.state === 'cart' ? w.carts[me.cartId] : me.state === 'ride' ? w.rides[me.rideId] : null;
      if (k && (k.fly > 0 || k.ramp >= 0)) showOn = false;
      else {
        const q = lined ? course(j.dir, (FOOT + LIP) / 2) : course(j.dir, RUN + 6);
        if (this.mShow.icName !== 'jump') { this.mShow.icName = 'jump'; setIco(this.mShow.ic, 'jump'); }
        this.place(this.mShow, f, q.x, q.y, lined ? 3.6 : 2.2);
        this.mShow.label.set(lined ? 'JUMP' : `RUN-UP · ${Math.round(Math.hypot(q.x - me.x, q.y - me.y))} M`);
      }
    } else if (showOn && g) {
      if ((g.kind === 'lights' && deptAt(me.x, me.y) === g.dept) || (g.kind === 'cord' && Math.hypot(g.x - me.x, g.y - me.y) < 7)) showOn = false;
      else {
        const who = g.holder >= 0 && g.kind !== 'cord' ? w.shoppers[g.holder] : null;
        const d = Math.hypot(g.x - me.x, g.y - me.y);
        const z = who ? who.z + (g.kind === 'bounty' ? 3.2 : 3.0) : g.kind === 'golden' && g.tokens.length ? g.tokens[0].z + 1.35 : g.kind === 'cord' ? 2.75 : 2.2;
        const ic = SEG_ICON[g.kind];
        if (this.mShow.icName !== ic) { this.mShow.icName = ic; setIco(this.mShow.ic, ic); }
        this.place(this.mShow, f, who ? who.x : g.x, who ? who.y : g.y, z);
        this.mShow.label.set(Math.round(d) + ' M');
      }
    }
    this.mShow.vis.set(showOn);
    // (whoever the player owes one; or else the rival who came in with something against them)
    const foe = f.me === me.id ? w.opts.grudges?.find(q => q.keep && q.b === me.id)?.a ?? -1 : -1, due = me.rival >= 0 ? me.rival : foe;
    const rv = on && due >= 0 && me.state === 'foot' ? w.shoppers[due] : null;
    const rvOn = !!rv && rv.state !== 'ko' && rv.state !== 'out' && !(g && g.holder === rv.id && g.phase !== 'done') && Math.hypot(rv.x - me.x, rv.y - me.y) < 24 && w.los(me.x, me.y, rv.x, rv.y);
    let rvIn = false;
    if (rvOn && rv && f.view.project(rv.x, rv.y, rv.z + 2.75, this.prj)) { const W = f.view.width, H = f.view.height; rvIn = this.prj.x > W * 0.07 && this.prj.x < W * 0.93 && this.prj.y > H * 0.13 && this.prj.y < H * 0.87; }
    for (const q of this.calls) {
      const o = q.id >= 0 && on && w.time < q.till ? w.shoppers[q.id] : null;
      let see = !!o && o.state !== 'ko' && o.state !== 'out';
      if (see && o) { const z = o.z + (rvIn && rv === o ? 3.25 : 2.85), W = f.view.width, H = f.view.height; see = f.view.project(o.x, o.y, z, this.prj) && this.prj.x > W * 0.07 && this.prj.x < W * 0.93 && this.prj.y > H * 0.13 && this.prj.y < H * 0.87 && w.los(me.x, me.y, o.x, o.y); if (see) this.place(q.m, f, o.x, o.y, z); }
      q.m.vis.set(see); if (w.time >= q.till || (q.id >= 0 && !on)) q.id = -1;
    }
    this.mRival.vis.set(rvIn); if (rvIn && rv) { this.place(this.mRival, f, rv.x, rv.y, rv.z + 2.75); this.mRival.label.set(rv.id === foe ? 'RIVAL' : 'GRUDGE'); }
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
    // the cart somebody drove off with, for as long as it is worth going after
    const lost = on ? this.lostCart(w, me) : null;
    if (lost && !(c && c.thief >= 0 && c.thief !== me.id)) {
      this.mThief.vis.set(true); this.place(this.mThief, f, lost.x, lost.y, lost.z + 1.75);
      this.mThief.label.set(`STOLEN · ${Math.round(Math.hypot(lost.x - me.x, lost.y - me.y))} M`);
    }
    this.cartCue.set(on && this.coach.cartCue);
    const goal = on ? this.coach.goal : null;
    if (goal) {
      this.mGoal.vis.set(true);
      if (goal.icon !== this.mGoal.icName) { this.mGoal.icName = goal.icon; setIco(this.mGoal.ic, goal.icon); }
      const inside = this.place(this.mGoal, f, goal.x, goal.y, goal.z);
      const d = Math.hypot(goal.x - me.x, goal.y - me.y);
      this.mGoal.label.set(inside && d < 12 ? goal.label : `${goal.label} · ${Math.round(d)} M`);
    } else this.mGoal.vis.set(false);
    const bin = on ? w.binOf(me.id) : null;
    if (bin && Math.hypot(bin.x - me.x, bin.y - me.y) > 8) {
      this.mBin.vis.set(true); this.place(this.mBin, f, bin.x, bin.y, 1.6);
      this.mBin.label.set(Math.round(Math.hypot(bin.x - me.x, bin.y - me.y)) + ' M');
    } else this.mBin.vis.set(false);
    // on wheels with room on the card: the nearest ramp not on it yet
    const wheels = on ? (me.state === 'cart' ? w.carts[me.cartId] : me.state === 'ride' ? w.rides[me.rideId] : null) : null;
    let ramp: Piece | null = null, rd = 24;
    if (wheels && wheels.fly <= 0 && wheels.ramp < 0 && me.flown.length < T.flyerStamps) for (const p of w.pieces) {
      if (!p.alive || p.kind !== 'ramp' || p.show || p.dept !== me.dept || me.flown.includes(p.id)) continue;
      const d = Math.hypot(p.x - me.x, p.y - me.y); if (d < rd) { rd = d; ramp = p; }
    }
    if (ramp) { this.mRamp.vis.set(true); this.place(this.mRamp, f, ramp.x, ramp.y, 2.3); this.mRamp.label.set('JUMP'); } else this.mRamp.vis.set(false);
  }

  private scoreSig = '';
  private updateScores(w: World, meId: number) {
    const lss = w.mode === 'lss';
    const ord = counted(w);
    if (lss) ord.sort((a, b) => (a.state === 'out' ? a.place || 99 : 0) - (b.state === 'out' ? b.place || 99 : 0) || b.stat.kos - a.stat.kos || a.id - b.id);
    else ord.sort((a, b) => b.score - a.score || a.id - b.id);
    let html = '';
    ord.forEach((s) => {
      let rank = 1; if (!lss) for (const o of ord) if (o.score > s.score) rank++;
      const meCls = s.id === meId ? ' is-me' : '';
      if (lss) html += `<div class="trow${meCls}${s.state === 'out' ? ' is-out' : ''}"><span class="tc r">${s.state === 'out' ? ordinal(s.place || 0).toUpperCase() : '—'}</span><span class="tc n"><i class="chip" style="background:${chipCss(s.id)}"></i>${esc(s.id === meId ? 'YOU' : up(s.name))}</span><span class="tc w">${s.state === 'out' ? esc(CAUSE[s.cause] ?? up(s.cause)) : 'STANDING'}</span><span class="tc">${s.stat.kos}</span><span class="tc t">${s.score}</span></div>`;
      else html += `<div class="trow${meCls}"><span class="tc r">${rank}</span><span class="tc n"><i class="chip" style="background:${chipCss(s.id)}"></i>${esc(s.id === meId ? 'YOU' : up(s.name))}</span><span class="tc">${s.sTote}</span><span class="tc">${s.sCart}</span><span class="tc">${s.sBin}</span><span class="tc">${s.prize}</span><span class="tc t">${s.score}</span></div>`;
    });
    if (html !== this.scoreSig) {
      this.scoreSig = html;
      const head = lss
        ? '<span class="tc r">PLACE</span><span class="tc n">SHOPPER</span><span class="tc w">STATUS</span><span class="tc">KO</span><span class="tc t">BOXES</span>'
        : '<span class="tc r">#</span><span class="tc n">SHOPPER</span><span class="tc">TOTE</span><span class="tc">CART</span><span class="tc">BIN</span><span class="tc">PRIZE</span><span class="tc t">TOTAL</span>';
      for (const [h, b] of [[this.scoreHead, this.scoreBody], [this.mapScoreHead, this.mapScoreBody]] as [HTMLElement, HTMLElement][]) {
        b.innerHTML = html; h.innerHTML = head;
        h.classList.toggle('lss', lss); b.classList.toggle('lss', lss);
      }
    }
  }
}

// ---------- PA captions + toasts (live on every screen) ----------
// Two sources. Spoken lines come from the voice director (vo/captions.ts): shown when the voice starts, each word
// revealed as it is spoken (audio clock), held a moment after the voice ends. Unvoiced lines (the coach, the PA
// while its bank loads, the host with the voices off) come through push() and queue as before.
const who = (kind: string) => (kind === 'tutorial' ? 'COACH' : kind === 'color' ? 'HOST' : kind === 'show' ? 'HOST · ON AIR' : kind === 'closure' ? 'PA · CLOSING' : kind === 'alert' ? 'PA · FLOOR' : 'PA');
const VO_HOLD = 0.9; // seconds a spoken caption stays after the voice (a line cut short: a quarter second)
const hold = (c: VoCaption) => (c.cut ? 0.25 : VO_HOLD);
export class Captions {
  private wrap: HTMLElement; private box: HTMLElement; private who: Txt; private text: Txt; private vis: Vis;
  private queue: { text: string; kind: string }[] = [];
  private until = 0; private now = 0;
  private toastEl: HTMLElement; private toastVis: Vis; private toastTxt: Txt; private toastUntil = 0;
  // spoken captions, in start order; `vo` is the one on the strip (null: the strip shows push() lines)
  private voList: VoCaption[] = [];
  private vo: VoCaption | null = null;
  private voWords: HTMLElement[] = [];
  private voShown = -1;
  constructor(parent: HTMLElement, private host: UiHost) {
    this.wrap = div('caps', parent);
    this.box = div('cap off', this.wrap); this.vis = new Vis(this.box);
    const w = span('cap-who', this.box); ico('speaker', '', w); this.who = new Txt(span('', w, 'PA'));
    this.text = new Txt(span('cap-text', this.box));
    this.toastEl = div('toast off', this.wrap); this.toastVis = new Vis(this.toastEl); this.toastTxt = new Txt(this.toastEl);
    capBus.attach({
      post: c => { this.voList.push(c); this.voList.sort((a, b) => a.start - b.start); if (this.voList.length > 4) this.voList.shift(); },
      cancel: (id, at) => {
        for (const c of this.voList) if (c.id === id) { c.end = Math.min(c.end, at ?? c.clock()); c.cut = true; }
        if (this.vo && this.vo.id === id) { this.vo.end = Math.min(this.vo.end, at ?? this.vo.clock()); this.vo.cut = true; }
      },
      // a scene change (restart, quit) stops the voice at once: its caption goes with it, not on the next HUD tick
      clear: () => { this.voList.length = 0; if (this.vo) { this.vo = null; this.until = 0; this.voWords.length = 0; this.text.set(''); this.vis.set(false); } },
    });
  }
  private showing = '';
  // Host colour commentary (kind 'color') is filler: a real announcement cuts it off and clears any that are waiting.
  push(text: string, kind: string) {
    if (!text) return;
    if (capBus.claimed(text)) return; // the director speaks this PA line and shows it itself
    if (kind === 'color') { if (this.queue.length > 1 || this.queue.some(q => q.kind !== 'color')) return; }
    else {
      this.queue = this.queue.filter(q => q.kind !== 'color');
      if (this.showing === 'color') this.until = 0;
      if (this.vo && this.vo.kind === 'color') { this.vo = null; } // an unvoiced announcement still beats host colour on the strip
      // a show call is only worth hearing while it is happening
      if (kind === 'show') { this.queue = this.queue.filter(q => q.kind !== 'show'); this.queue.unshift({ text, kind }); return; }
    }
    if (this.queue.length > 3) this.queue.shift();
    this.queue.push({ text, kind });
  }
  toast(text: string) { this.toastTxt.set(text); this.toastVis.set(true); this.toastUntil = this.now + 3.2; }
  clear() { this.queue.length = 0; this.until = 0; this.vis.set(false); this.voList.length = 0; this.vo = null; }
  tick(dt: number) { this.turn(dt); notices.said = this.vis.on || this.toastVis.on; }
  private turn(dt: number) {
    this.now += dt;
    const set = this.host.settings;
    if (this.box.dataset.size !== String(set.captionSize)) this.box.dataset.size = String(set.captionSize);
    if (this.voTick(set.captions)) { if (this.toastVis.on && this.now > this.toastUntil) this.toastVis.set(false); return; }
    if (this.now >= this.until) {
      const n = this.queue.shift();
      if (n && set.captions) {
        this.showing = n.kind;
        this.who.set(who(n.kind));
        if (this.box.dataset.kind !== n.kind) this.box.dataset.kind = n.kind;
        this.text.set(n.text);
        const dur = clamp(1.6 + n.text.length * 0.055, 2.4, 6.5);
        this.until = this.now + (this.queue.length ? Math.min(dur, 3) : dur);
        this.vis.set(true);
      } else if (this.vis.on) this.vis.set(false);
    }
    if (this.toastVis.on && this.now > this.toastUntil) this.toastVis.set(false);
  }
  /** Spoken captions: true while one owns the strip. */
  private voTick(on: boolean): boolean {
    if (!this.voList.length && !this.vo) return false;
    const t = (this.voList[0] ?? this.vo)!.clock();
    // the newest caption whose voice has started takes the strip; finished ones go after their hold
    let cur: VoCaption | null = null;
    for (const c of this.voList) if (c.start <= t + 0.03 && t < c.end + hold(c)) cur = c;
    this.voList = this.voList.filter(c => t < c.end + hold(c));
    if (cur && cur !== this.vo) {
      // a newer spoken line replaces an older one still holding
      this.vo = cur;
      this.showing = cur.kind; this.until = 0;
      this.who.set(who(cur.kind));
      if (this.box.dataset.kind !== cur.kind) this.box.dataset.kind = cur.kind;
      this.voLay(cur);
    }
    if (this.vo && !cur) { this.vo = null; this.voWords.length = 0; this.text.set(''); this.vis.set(false); return false; }
    if (!this.vo) return false;
    if (!on) { if (this.vis.on) this.vis.set(false); return true; }
    // reveal the words spoken so far
    const ws = this.vo.words;
    let n = ws ? 0 : this.voWords.length;
    if (ws) while (n < ws.length && ws[n][1] <= t + 0.02) n++;
    if (t >= this.vo.end && !this.vo.cut) n = this.voWords.length;
    if (n !== this.voShown) {
      for (let i = 0; i < this.voWords.length; i++) this.voWords[i].classList.toggle('cw-off', i >= n);
      this.voShown = n;
    }
    this.vis.set(true);
    return true;
  }
  /** Lay the whole line out (so the box does not grow word by word), every word hidden until it is spoken. */
  private voLay(c: VoCaption) {
    const box = this.text.el;
    // Txt skips a set() equal to its last value: leave it a value no plain line has, so the next set() always lands
    this.text.set('\u0000');
    box.textContent = '';
    const words = c.words ? c.words.map(w => w[0]) : c.text.split(/\s+/);
    this.voWords = words.map((w, i) => { const e = span('cw', box, w); if (i < words.length - 1) box.appendChild(document.createTextNode(' ')); return e; });
    this.voShown = -1;
  }
}
void el;

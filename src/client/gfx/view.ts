// Renderer, lighting, post chain and the camera rig.
import * as THREE from 'three';
import type { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import type { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import type { World } from '../../sim/world';
import type { SimEvent } from '../../sim/state';
import { buildMap, StoreMap } from '../../sim/map';
import { clamp, wrapAngle, segAabb } from '../../sim/util';
import type { Settings, Profile } from '../settings';
import type { ViewApi } from '../api';
import { buildStore, storeOccluders, storeHeaders, HEADER, StoreGfx, CEIL } from './store';
import type { Night } from './textures';
import * as MT from './materials';
import { cutUniforms } from './batch';
import { Interp } from './interp';
import { Held } from './held';
import { Podium } from './podium';
import { Doors } from './doors';
import { Impacts, TIERS, ATTACKER, HEAVY, NO_CONTACT, type Hit } from './impact';
import { CamFeel } from './camfeel';
import { ItemsGfx } from './items';
import { ActorsGfx } from './actors';
import { Turntable } from './turntable';
import { FxGfx } from './fx';
import { FloorMirror } from './mirror';
import { PostChain, warmFxaa } from './post';
import { LightRig, LOOK, FIX_SIGNS, GRADE_GLSL, installLowToneCurve, updateFixtureLight, markActor } from './lighting';
import { tierRender } from './quality';
import { StudioGfx, studioOccluders } from './studio';
import { ShowGfx } from './show';
import { StandsGfx } from './stands';
import { Quality, atLeast, probeGpu, autoStartQuality, GpuInfo } from './quality';

export type { Quality } from './quality';

declare const DEV: boolean;
export type CamMode = 'chase' | 'orbit' | 'still';

const FxShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uBlur: { value: 0 }, uVig: { value: 0.55 }, uCA: { value: 0.012 }, uTime: { value: 0 }, uSat: { value: 1.08 }, uCon: { value: 1.0 }, uTint: { value: new THREE.Vector3(1, 1, 1) },
    uDanger: { value: 0 }, uFlash: { value: 0 }, uFade: { value: 0 }, uTube: { value: 0 }, uRes: { value: new THREE.Vector2(1280, 720) },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uBlur, uVig, uCA, uTime, uSat, uCon, uDanger, uFlash, uFade, uTube; uniform vec2 uRes; uniform vec3 uTint;
    varying vec2 vUv;
    ${GRADE_GLSL}
    void main(){
      vec2 uv = vUv;
      vec2 c = uv - 0.5; float r2 = dot(c, c);
      // tube picture: the glass bulges a little, so the image bows out toward the corners
      if (uTube > 0.5) { uv = 0.5 + c * (0.972 + r2 * 0.085); c = uv - 0.5; r2 = dot(c, c); }
      vec3 col;
      if (uBlur > 0.002) {
        // speed: a streak toward the middle that is nothing there and grows outward. Every pixel starts it at a point
        // of its own, so that eight taps read as one streak and not as eight pictures
        vec2 st = c * uBlur * r2 * 0.75;
        float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        vec3 acc = vec3(0.0);
        // (averaged in a compressed range: one tap in a lamp is not to outshine the other seven)
        for (int i = 0; i < 8; i++) { vec3 s = texture2D(tDiffuse, uv - st * (float(i) + j) / 8.0).rgb; acc += s / (1.0 + s); }
        acc /= 8.0; col = acc / max(vec3(1e-3), 1.0 - acc);
      } else col = texture2D(tDiffuse, uv).rgb;
      // lateral colour: a broadcast zoom shows a pixel or two at the corners, not a smear (and none in a streak: red
      // and blue off the sharp picture over a streaked green is a green and magenta one)
      float ca = uCA * r2 * 0.35, caK = 0.6 * (1.0 - clamp(uBlur * 12.0, 0.0, 1.0));
      // fringes are mixed in a compressed range, so a lamp 50x brighter than the floor does not throw a 50x fringe
      vec3 cc = col / (1.0 + col);
      float fr = texture2D(tDiffuse, uv + c * ca).r, fb = texture2D(tDiffuse, uv - c * ca).b;
      cc.r = mix(cc.r, fr / (1.0 + fr), caK); cc.b = mix(cc.b, fb / (1.0 + fb), caK);
      col = cc / max(vec3(1e-3), 1.0 - cc);
      if (uTube > 0.5) {
        // colour smears sideways the way a composite signal does; brightness stays sharp so type remains readable
        float px = 1.0 / uRes.x;
        vec3 l1 = texture2D(tDiffuse, uv - vec2(px * 2.5, 0.0)).rgb, r1 = texture2D(tDiffuse, uv + vec2(px * 2.5, 0.0)).rgb;
        float y0 = dot(col, vec3(0.299, 0.587, 0.114));
        vec3 soft = (l1 + col * 2.0 + r1) * 0.25;
        vec3 chroma = soft - dot(soft, vec3(0.299, 0.587, 0.114));
        chroma.r += (l1.r - r1.r) * 0.12; chroma.b += (r1.b - l1.b) * 0.12;
        col = max(vec3(0.0), vec3(y0) + chroma * 1.06);
      }
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      // the grade (gfx/lighting.ts GRADE_GLSL): saturation, contrast about a mid grey eased off in the deep shadows,
      // cool shadows and warm highlights; low runs the same in its tone curve
      col = lookGrade(col, uSat, uCon) * uTint;
      float vig = smoothstep(0.92, 0.25, sqrt(r2) * 1.22);
      col *= mix(1.0, vig, uVig);
      col = mix(col, vec3(1.0, 0.06, 0.05) * (0.25 + l), uDanger * (1.0 - vig));
      col += uFlash;
      float n = fract(sin(dot(gl_FragCoord.xy + uTime * 61.0, vec2(12.9898, 78.233))) * 43758.5453);
      col += (n - 0.5) * 0.014;
      if (uTube > 0.5) {
        // about 300 scanlines whatever the output size, a slow roll of brightness, soft rounded corners
        float rows = max(2.0, floor(uRes.y / 300.0 + 0.5));
        float sl = 0.5 + 0.5 * cos(gl_FragCoord.y * 6.2831853 / rows);
        col *= 0.9 + 0.13 * sl;
        col *= 1.0 + 0.012 * sin(uv.y * 9.0 - uTime * 2.6);
        col += (n - 0.5) * 0.02;
        vec2 q = abs(c) * 2.0;
        col *= smoothstep(1.0, 0.8, pow(q.x, 9.0) + pow(q.y, 9.0));
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) col = vec3(0.0);
      }
      col *= 1.0 - uFade;
      gl_FragColor = vec4(col, 1.0);
    }`,
};

// Low has no post chain and so no grade: its tone curve runs the grade (gfx/lighting.ts installLowToneCurve).
installLowToneCurve(FxShader.uniforms.uSat.value);

const _v = new THREE.Vector3(), _f = new THREE.Vector3(), _p = new THREE.Vector3(), _q = new THREE.Vector3();
// chase follow stiffness (rad/s) for the critically damped pivot: horizontal, vertical; and the most the height may lag
// (m, at the usual 2.9 m boom: less when a wall has pulled the lens in close, where the same lag is a bigger angle)
const FOLLOW_H = 30, FOLLOW_V = 14, FOLLOW_VMAX = 0.6;
/** metres from the lens to a winner's orbit past which the move there is a cut, not a blend */
const ORBIT_CUT = 15;
/** the longest anybody reels from a big blow while the match has yet to say what came of it, seconds */
const UNSURE = 0.4;
const _cs = { x: 0, v: 0 };
/** One step of a critically damped spring toward `goal` (exact for a goal held still over the step). */
function crit(x: number, v: number, goal: number, omega: number, dt: number) {
  const e = Math.exp(-omega * dt), d = x - goal, t = (v + omega * d) * dt;
  _cs.v = (v - omega * t) * e; _cs.x = goal + (d + t) * e;
  return _cs;
}

const _size = new THREE.Vector2();
type Drawable = THREE.Mesh & THREE.Points & THREE.Line & THREE.Sprite;
const isDrawable = (o: THREE.Object3D) => { const d = o as Drawable; return !!(d.isMesh || d.isPoints || d.isLine || d.isSprite); };
/** three's program objects, as the hold uses them */
interface Prog { isReady(): boolean; getUniforms(): unknown }
const programsOf = (r: THREE.WebGLRenderer) => (r.info.programs ?? []) as unknown as Prog[];
/** a turn for the page's other tasks (timers, a worker's answer, a repaint) */
const turn = () => new Promise<void>(res => setTimeout(res, 0));
// A hold waits for the driver while programs keep finishing: it gives up when none has for STALL_MS (a driver that
// never reports one done: draw, and let that program's first use wait as it did before the hold existed), or after
// HOLD_MAX_MS whatever happens.
const STALL_MS = 3000, HOLD_MAX_MS = 20000;
// Without parallel compile a hold asks the driver for its programs this many at a time (View.compileInTurns). In
// Firefox on a busy machine the title's 70 took 5.8-7.2 s asked for all at once, the page stopped for 3.9-4.6 s of
// it; four at a time took 6.1-7.0 s with a longest stop of 0.9-1.4 s (the one big program sets it); one at a time
// 8.3-8.6 s. Issuing some early, during the rest of the boot, gained nothing: the boot's own calls wait for them.
const TURN_PROGRAMS = 4;

/** Call f on the largest subtrees under root with nothing hidden in them (a shown mesh with hidden children counts whole). */
function visibleParts(root: THREE.Object3D, f: (o: THREE.Object3D) => void) {
  const mixed = new Set<THREE.Object3D>();
  root.traverse(x => { if (!x.visible) for (let p = x.parent; p && !mixed.has(p); p = p.parent) mixed.add(p); });
  const visit = (o: THREE.Object3D) => {
    if (!o.visible) return;
    if (!mixed.has(o) || isDrawable(o)) f(o);
    else for (const c of o.children) visit(c);
  };
  visit(root);
}
/** Every mesh, point set, line and sprite under root; shown: only those with nothing hidden above them. */
function drawables(root: THREE.Object3D, shown: boolean, out: THREE.Object3D[] = []): THREE.Object3D[] {
  if (shown && !root.visible) return out;
  if (isDrawable(root)) out.push(root);
  for (const c of root.children) drawables(c, shown, out);
  return out;
}
/**
 * Resolves once every program the renderer holds can be used without waiting on the driver
 * (KHR_parallel_shader_compile), or the wait has stalled or run out (STALL_MS, HOLD_MAX_MS). progress gets the share
 * of them that is ready.
 */
function programsReady(r: THREE.WebGLRenderer, progress: (k: number) => void): Promise<void> {
  const t0 = performance.now();
  let lastN = -1, lastT = t0;
  return new Promise((resolve) => {
    const check = () => {
      const all = programsOf(r), now = performance.now();
      let n = 0;
      for (const p of all) if (p.isReady()) n++;
      if (n !== lastN) { lastN = n; lastT = now; }
      progress(all.length ? n / all.length : 1);
      if (n >= all.length || now - lastT > STALL_MS || now - t0 > HOLD_MAX_MS) resolve(); else setTimeout(check, 16);
    };
    check();
  });
}

export class View implements ViewApi {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(72, 1, 0.12, 260);
  private composer: EffectComposer | null = null;
  private post: PostChain | null = null;
  /** the chain a tier change replaced: its materials live until the new chain has drawn once (see setQuality) */
  private retired: PostChain | null = null;
  /** holds the FXAA program compiled ahead for the watchdog's step down to medium (post.ts warmFxaa) */
  private warmAA: THREE.Material | null = null;
  /** a tier change altered the light set: issue the probe's programs for it after the next frame (see render()) */
  private issueProbe = false;
  /**
   * The scene is not drawn while the programs it needs compile and the lamps' horizon bakes (holdFor): behind the boot
   * splash (prepare) and after a tier change. The canvas keeps its last frame and the page stays free, instead of
   * stalling on the driver at the first draw.
   */
  private holding = false;
  /**
   * True while the picture is held (holdFor). The shell stops the match's clock with it (main.ts), so a tier change
   * in play costs the player a pause, not the seconds they could not see.
   */
  get busy() {
    // a hold can never outlive HOLD_MAX_MS by more than a moment, whatever became of the work it waited on (a lost
    // context, a rejected compile): the shell reads this every frame, and the match's clock stands still with it
    if (this.holding && performance.now() - this.holdAt > HOLD_MAX_MS + 1000) this.dropHold();
    return this.holding;
  }
  private holdAt = 0;
  /** let go of a hold whose work failed or never came back (and supersede it, so a late answer changes nothing) */
  private dropHold() { this.holdId++; this.holding = false; this.holdK = 1; }
  /** how far the current hold's programs have got, 0..1 (the boot splash shows it) */
  holdK = 1;
  /**
   * The driver compiles programs in the background and says when each is done (KHR_parallel_shader_compile). Without
   * it (Firefox) a program is finished only when something asks about it, and that waits: see compileInTurns.
   */
  private parallel: boolean;
  /** resize() found the canvas due a new size during a hold: it takes it in the frame that draws again (render) */
  private canvasDue = false;
  /** the store probe has been taken (prepare(), or the first frame of a view drawn without it: the dev harnesses) */
  private probed = false;
  private holdId = 0;
  private holdP: Promise<void> = Promise.resolve();
  private seeded = false;
  private prepared: Promise<void> | null = null;
  /**
   * Hold timings, for the look tools: when prepare() ran and the ms from it to the hold's end and to the probe taken
   * (boot); the ms the latest hold (boot or tier change) took to issue its programs, to compile them and to bake;
   * and where it compiled in turns (no parallel compile), how many turns the page got and its longest wait for one.
   */
  bootInfo = { at: 0, issued: 0, ready: 0, probe: 0, programs: 0, compiled: 0, horizon: 0, parallel: true, turns: 0, longest: 0 };
  private fxPass: ShaderPass | null = null;
  /** key light, the Demo Court's show lights and the store probe (gfx/lighting.ts) */
  rig: LightRig;
  map: StoreMap;
  store: StoreGfx;
  studio!: StudioGfx;
  items: ItemsGfx | null = null;
  actors: ActorsGfx | null = null;
  /** the cast whose materials liftActors has marked, and how many children its group had then */
  private litActors: ActorsGfx | null = null;
  private litCount = 0;
  fx: FxGfx | null = null;
  show: ShowGfx | null = null;
  stands: StandsGfx | null = null;
  /** nobody is drawn as the stand-in for a model that is on its way (ActorsGfx.offstage), and how many of those there are */
  offstage = false;
  get arriving() { return this.actors?.arriving ?? 0; }
  /** Hit-stop: while true the shoppers, props and effects hold their pose; the camera, shake and studio keep running. */
  hold = false;
  private heldT = 0; // animation time lost to hit-stops and slow motion, so poses resume where they froze
  /** tiered hits, hit-stop requests and the knockout slow-motion beat (see impact.ts) */
  impact = new Impacts(() => this.settings.reduceMotion);
  /** camera feel on top of the rig: shake, kicks, FOV punches, landing dips, idle drift, speed lines (see camfeel.ts) */
  feel = new CamFeel(() => this.settings);
  /** The match on the screen has other people in it, and stops for nobody: a blow is held, and somebody going down is
   *  slowed, for the two of them and on the picture only (held.ts) */
  live = false; readonly held = new Held();
  /** real time → sim time, for the shell's fixed-step loop */
  get timeScale() { return this.impact.timeScale; }
  interp = new Interp();
  private mirror = new FloorMirror(4, 4);
  quality: Quality = 'high';
  /** what the renderer runs on; a software rasterizer makes 'auto' start on low */
  gpu: GpuInfo;
  width = 1; height = 1;
  private dpr = 1;
  private hard: { x0: number; y0: number; x1: number; y1: number; top: number }[] = [];

  // ----- camera state -----
  mode: CamMode = 'orbit';
  camYaw = 0; // sim yaw the camera looks along
  camPitch = 0.15; // radians below the horizon
  shoulder = 1;
  private shoulderK = 1;
  private dist = 3.2;
  private pitchBoost = 0;
  private tgt = new THREE.Vector3(42, 1.5, 42);
  private fovK = 0;
  private tgtV = new THREE.Vector3(); // pivot velocity (critically damped follow)
  private lead = { x: 0, y: 0, vx: 0, vy: 0 }; // look-ahead into the direction of travel
  private speedK = 0; // 0..1 for the speed lines
  private lastHit = -9; // view time of the last hit dealt or taken by the followed shopper (no idle drift soon after)
  private airK = 0; // wheels off the floor
  private airDip = 0; // the lens ducking a hanging sign
  private crowdK = 0; // how many of them there are: a pile of kids needs a wider picture than a duel
  private fightK = 0; // in a scrap at arm's length: a little more boom and lens so both fighters stay in the picture
  /** ground speed the followed shopper really makes (the sim keeps the commanded velocity while a wall holds them) */
  private real = { id: -1, t: 0, x: 0, y: 0, v: 0 };
  private flash = 0;
  private danger = 0;
  private sat = 1.08;
  private fade = 0; fadeTarget = 0;
  private blendT = 0; private blendDur = 0;
  private fromPos = new THREE.Vector3(); private fromLook = new THREE.Vector3(); private fromFov = 72;
  private lastPos = new THREE.Vector3(42, 12, 60); private lastLook = new THREE.Vector3(42, 2, 42); private lastFov = 72;
  /** span (with sight): `a` is the way the subject faces and the shot lasts about this many seconds; the turn is
   *  then laid out to cross their face half way through (pickOrbit). 0: `a` is where the lens starts. */
  orbit = { x: 42, y: 42, z: 4.5, r: 30, h: 9, speed: 0.05, a: 0.6, fov: 58, collide: false, sight: false, span: 0 };
  private orbitK = 1;
  /** the orbit was cut to: its pull-in starts where it belongs instead of easing there in shot */
  private orbitSnap = false;
  // a winner's orbit keeps its subject in sight: shelves and standing build pieces count too (set orbit.sight before
  // setMode('orbit'); the flag is taken by that call)
  private orbitSight = false;
  private lens: { x0: number; y0: number; x1: number; y1: number; top: number }[] = [];
  private tall: { x0: number; y0: number; x1: number; y1: number; top: number }[] = [];
  private near: { x0: number; y0: number; x1: number; y1: number; top: number }[] = [];
  // whoever goes down is gunked from the ceiling (fx.ts): for a second and a half a column of it stands over their
  // head. The winner's orbit starts clear of the last few (x, y: where they fell; hx, hy: where the pour lands, for
  // they land on their back with the head a pace behind where they faced; t: seconds of pour left)
  private pours = [0, 1, 2].map(() => ({ x: 0, y: 0, hx: 0, hy: 0, t: 0 }));
  still = { px: 42, py: 60, pz: 6, lx: 42, ly: 42, lz: 2, fov: 60 };
  idleLook = 0;
  // ----- set by the HUD (see ViewApi) -----
  hudRects: { x0: number; y0: number; x1: number; y1: number }[] = [];
  threatened: (id: number) => boolean = () => false;
  // aim solution for the local player (sim space)
  aim = { yaw: 0, x: 0, y: 0, bx: 0, by: 0 };
  // ----- controller help (set by the match shell every frame) -----
  lockId = -1; // rival the camera is locked on: the camera frames them and the aim tracks them
  projSpeed = 0; // speed of whatever the hand throws or fires, for leading a moving target (0 for melee)
  assist = 0; // aim assist strength without a lock: 0 off, 1 light, 2 strong (never set for a mouse)
  assistRanged = false; // the weapon in hand is thrown or fired, so the assist cone is narrow and long
  assistId = -1; // rival the assist is pulling toward this frame, or -1
  autoCentre = false; // controller / touch: the camera drifts behind the shopper when the look stick rests
  private squeeze = 0;
  private tubeEl: HTMLElement | null = null;
  settings: Settings;
  time = 0;

  constructor(private host: HTMLElement, settings: Settings) {
    this.settings = settings;
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', stencil: false });
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.info.autoReset = false; // counted per frame across every pass, see render()
    // photometric scene units and a camera exposed for the floor: see gfx/lighting.ts
    r.toneMapping = LOOK.toneMapping;
    r.toneMappingExposure = LOOK.exposure;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    // release builds skip three's per-program status and log reads at first use: each one waits for the driver to
    // finish compiling, a stall in the middle of a frame. Dev builds keep them, so shader errors are reported.
    r.debug.checkShaderErrors = typeof DEV !== 'undefined' && DEV;
    r.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
    this.parallel = this.bootInfo.parallel = r.extensions.has('KHR_parallel_shader_compile');
    this.gpu = probeGpu(r.getContext());
    host.appendChild(r.domElement);
    // an 84 m hall holds a little air: a faint neutral veil over distance, not an outdoor haze
    this.scene.background = new THREE.Color(LOOK.fogColor);
    this.scene.fog = new THREE.FogExp2(LOOK.fogColor, LOOK.fogDensity);
    this.rig = new LightRig(this.scene);

    this.map = buildMap();
    const aniso = r.capabilities.getMaxAnisotropy();
    const maxTex = r.capabilities.maxTextureSize;
    this.store = buildStore(this.map, aniso, maxTex >= 4096 ? 4096 : 2048, this.mirror);
    this.scene.add(this.store.group);
    MT.attach(r, this.scene, this.camera, () => !!(this.composer && this.fxPass)); // env: texture upgrades compile for the main pass
    this.studio = new StudioGfx(this.map, aniso);
    this.scene.add(this.studio.group);
    this.survey();
    // the fixtures' glow panels at their real luminance; props hung high stop casting the key's shadow
    this.rig.calibrateEmissives(this.store.group); this.rig.calibrateEmissives(this.studio.group);
    this.rig.liftHighCasters(this.store.group); this.rig.liftHighCasters(this.studio.group);
    // every lit surface takes the light of the fixtures over it: buildStore baked the field (gfx/lighting.ts)
    // look development (tools/looktune.cjs): the tunables, live
    if (typeof DEV !== 'undefined' && DEV) (window as unknown as { __look: unknown }).__look = { LOOK, fixture: updateFixtureLight, view: this };

    this.setQuality(settings.quality === 'auto' ? autoStartQuality(this.gpu) : settings.quality);
    // the store lights itself (gfx/lighting.ts), with the tier's lights in place, so no material compiles twice
    this.bootProbe();
    this.resize();
  }

  /** what the camera, the lenses and the floor's reflections have to know about where things stand */
  private survey() {
    this.hard.length = this.tall.length = this.lens.length = 0;
    // what stands on the floor hides the lamps' worked-out reflections in it (gfx/mirror.ts)
    this.mirror.setOccluders([...storeOccluders(this.map), ...studioOccluders()]);
    this.mirror.setHeaders(storeHeaders(this.map), HEADER.y0, HEADER.y1);
    for (const s of this.map.solids) if (s.kind === 'outer' || s.kind === 'partition' || s.kind === 'boards') this.hard.push({ x0: s.x0 - 0.3, y0: s.y0 - 0.3, x1: s.x1 + 0.3, y1: s.y1 + 0.3, top: s.kind === 'outer' ? 99 : 4.2 });
    for (const s of this.map.solids) if (s.top >= 1.1) this.tall.push({ x0: s.x0 - 0.15, y0: s.y0 - 0.15, x1: s.x1 + 0.15, y1: s.y1 + 0.15, top: s.kind === 'outer' ? 99 : s.kind === 'partition' ? 4.2 : s.top + 0.1 });

    // what stands between a replay's camera and the play, with the toys that are heaped on it (gfx/toybox.ts)
    const heaped: Record<string, number> = { softbin: 0.65, pallet: 0.7, table: 1.05, season: 1.7 };
    for (const s of this.map.solids) if (s.kind !== 'outer' && s.kind !== 'partition' && s.kind !== 'boards' && s.top > 0.5) this.lens.push({ x0: s.x0 - 0.1, y0: s.y0 - 0.1, x1: s.x1 + 0.1, y1: s.y1 + 0.1, top: s.top + (heaped[s.kind] ?? 0.12) });
  }

  private dressed: Night | null = null;
  /** What tonight looks like: the banners round the walls, and the color of the light (none: as always). */
  night(n: Night | null) {
    if (n === this.dressed) return; this.dressed = n; this.store.night(n);
    const [r, g, b] = n?.tint ?? [1, 1, 1], l = r * 0.2126 + g * 0.7152 + b * 0.0722; this.tint.set(r / l, g / l, b / l); // (it is no brighter for it)
    this.dimK = -1; this.dim(0); this.rig.invalidateProbe(this.time);
  }
  private tint = new THREE.Vector3(1, 1, 1);

  /** which floor the store is built on (sim/floor.ts) */
  get floor() { return this.map.floor; }
  /**
   * The departments change places: the store is built again, and nothing is drawn until its programs are compiled, its
   * texture sets are in and the lamps' horizon is baked. The old one's materials live until then, so that what both of
   * them use compiles once; its geometry and its floor, most of the memory, go before the new ones arrive on the card.
   */
  private furnish(floor: number) {
    const old = this.store, r = this.renderer, t = tierRender(this.quality);
    this.scene.remove(old.group); old.thin();
    this.map = buildMap(floor);
    const store = this.store = buildStore(this.map, r.capabilities.getMaxAnisotropy(), r.capabilities.maxTextureSize >= 4096 ? 4096 : 2048, this.mirror);
    this.scene.add(store.group); this.survey(); if (this.dressed) store.night(this.dressed);
    this.rig.calibrateEmissives(store.group); this.rig.liftHighCasters(store.group); store.setShadows(t.shadows);
    const id = ++this.holdId; this.holding = true; this.holdK = 0; this.holdAt = performance.now();
    // (whatever is slow to arrive is let in later, as it is at the start of the page)
    const inTime = Promise.race([store.ready(), new Promise<void>(res => setTimeout(res, 2500))]);
    void inTime.then(() => (this.holdId === id ? this.holdFor(!t.post) : undefined)).then(() => {
      old.dispose(); if (this.store !== store) return;
      this.rig.watch(store.group, this.studio.group); this.rig.invalidateProbe(this.time); this.captureProbe(t.post ? 2 : 1);
    });
  }

  /**
   * A seed environment the size of the probe, then the store's, the studio's and the post chain's programs issued at
   * once, so the driver compiles them while the title is set up; prepare() issues the rest and takes the probe.
   */
  private bootProbe() {
    this.seeded = this.rig.seedEnvironment(this.renderer);
    // (only where the driver compiles on its own: elsewhere the next call that needs an answer from the driver, in
    // the rest of the boot, waits for all of them; prepare() takes them in turns instead)
    if (this.parallel) {
      if (this.seeded) this.issuePrograms(!tierRender(this.quality).post);
      this.post?.issuePrograms(this.renderer);
    }
    this.mirror.bakeIfDue(); // in its worker
  }

  /**
   * issuePrograms' set a mesh at a time: one call each, for a caller that asks the driver for the programs between
   * them. rt: a half-float target standing for the ones the scene is drawn into; each call leaves the renderer's
   * target set.
   */
  private issueJobs(canvas: boolean, drawn: boolean, rt: THREE.WebGLRenderTarget): (() => void)[] {
    const r = this.renderer, jobs: (() => void)[] = [];
    const one = (o: THREE.Object3D, target: boolean) => jobs.push(() => { r.setRenderTarget(target ? rt : null); r.compile(o, this.camera, this.scene); });
    const all = drawables(this.scene, drawn);
    if (!canvas) for (const o of all) one(o, true);
    else {
      for (const g of [this.store.group, this.studio.group]) for (const o of drawables(g, drawn)) one(o, true);
      for (const o of all) one(o, false);
    }
    return jobs;
  }

  /**
   * First light, behind the boot splash, once the title has filled the scene (main.ts boot): every program its first
   * frames use is issued in one go and compiled by the driver side by side (KHR_parallel_shader_compile) while the
   * page stays free, and the floor's horizon bakes in its worker meanwhile (holdFor); then the store probe is taken,
   * two passes (one on low), and the scene is drawn from the next frame. The probe is retaken whenever the store or
   * the studio changes (see render()). main.ts holds the splash on the promise; store.ready() waits for it too.
   */
  prepare(): Promise<void> {
    if (this.prepared) return this.prepared;
    const post = tierRender(this.quality).post, B = this.bootInfo, t0 = B.at = performance.now();
    const held = this.holdFor(!post, this.seeded);
    this.prepared = held.then(() => {
      B.ready = performance.now() - t0;
      this.probed = true;
      this.captureProbe(post ? 2 : 1);
      this.rig.watch(this.store.group, this.studio.group);
      B.probe = performance.now() - t0;
    });
    const storeReady = this.store.ready, prepared = this.prepared;
    this.store.ready = () => storeReady().then(() => prepared);
    return this.prepared;
  }

  /**
   * Stop drawing until the scene's programs (for the post chain's target and, with canvas, the canvas) and the post
   * chain's are compiled and the lamps' horizon is in. issue: issue the scene's programs first (they need the probe's
   * seed in place; drawn: only what is drawn now, see issuePrograms). A later hold supersedes an earlier one; neither
   * waits on the driver past STALL_MS without a program finishing, or HOLD_MAX_MS in all.
   */
  private holdFor(canvas: boolean, issue = true, drawn = false): Promise<void> {
    const id = ++this.holdId, live = () => this.holdId === id;
    this.holding = true; this.holdK = 0;
    const B = this.bootInfo, t0 = this.holdAt = performance.now();
    // whatever fails on the way (a lost context makes the driver throw), the hold is let go: held for good, the
    // picture stayed black and the match's clock stopped
    const done = () => { if (live()) { this.holding = false; this.holdK = 1; } };
    let compiled: Promise<void>;
    try {
      if (this.parallel) {
        if (issue) this.issuePrograms(canvas, [this.scene], drawn);
        this.post?.issuePrograms(this.renderer);
        for (const t of this.newTextures()) { try { this.renderer.initTexture(t); } catch { /* at its first draw instead */ } }
        B.issued = performance.now() - t0; B.programs = programsOf(this.renderer).length;
        compiled = programsReady(this.renderer, (k) => { if (live()) this.holdK = k; });
      } else compiled = this.compileInTurns(canvas, issue, drawn, live);
    } catch (e) { done(); throw e; }
    return this.holdP = Promise.all([
      compiled.then(() => { B.compiled = performance.now() - t0; }),
      this.mirror.horizonReady().then(() => { B.horizon = performance.now() - t0; }),
    ]).then(done, done);
  }

  /**
   * The hold's compile where the driver does not say when a program is done (no KHR_parallel_shader_compile:
   * Firefox). There a program is finished when something first asks about it, and the question waits for it and for
   * every program issued before the question: asked once, as a first draw does, the page stops for the whole compile
   * (7 s and more behind the splash, with the horizon worker's answer and every timer queued behind it). So the same
   * programs are issued a few at a time (TURN_PROGRAMS) and asked for at once (getUniforms: what a first draw would
   * ask), with a turn for the page in between: its longest wait is those few programs' compile. Then the textures go
   * up a few ms at a time. live: false once a later hold has taken over.
   */
  private async compileInTurns(canvas: boolean, issue: boolean, drawn: boolean, live: () => boolean) {
    const r = this.renderer, B = this.bootInfo, t0 = performance.now();
    let slice = t0;
    B.turns = 0; B.longest = 0;
    const rest = async () => {
      const now = performance.now();
      if (now - slice < 8) return true;
      B.longest = Math.max(B.longest, now - slice); B.turns++;
      await turn();
      slice = performance.now();
      return live();
    };
    const done = new WeakSet<Prog>();
    let asked = 0;
    const finish = () => {
      const all = programsOf(r);
      for (const p of all) if (!done.has(p)) { done.add(p); try { p.getUniforms(); } catch { /* at its first draw */ } }
      asked = all.length;
    };
    const prev = r.getRenderTarget(), rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    try {
      const jobs = issue ? this.issueJobs(canvas, drawn, rt) : [];
      if (this.post) jobs.push(...this.post.issueSteps(r, rt));
      for (let i = 0; i < jobs.length; i++) {
        try { jobs[i](); } catch { /* compiled at first draw instead */ }
        r.setRenderTarget(prev);
        if (programsOf(r).length - asked >= TURN_PROGRAMS) finish();
        this.holdK = 0.9 * (i + 1) / jobs.length;
        if (!await rest()) return;
      }
      finish();
      B.issued = performance.now() - t0; B.programs = programsOf(r).length;
      const tex = this.newTextures();
      for (let i = 0; i < tex.length; i++) {
        try { r.initTexture(tex[i]); } catch { /* at its first draw instead */ }
        this.holdK = 0.9 + 0.1 * (i + 1) / tex.length;
        if (!await rest()) return;
      }
    } finally { r.setRenderTarget(prev); rt.dispose(); }
  }

  /** Resolves when the view draws again after its latest hold (the capture tools wait on it after a tier change). */
  settled(): Promise<void> {
    const h = this.holdP;
    return h.then(() => (this.holdP === h ? undefined : this.settled()));
  }

  /**
   * Issue the programs of every material under `roots`, lit by the scene's lights, without waiting for them: for
   * drawing into a target (the probe's passes, and the main pass on medium and up) and, with `canvas`, straight to
   * the canvas (low). On low only the probe's subjects (the store and the studio) are issued for a target too: nothing
   * else is drawn into one there (the probe hides the contestants, the items and the effects), and their target
   * programs would only lengthen the boot hold on the slowest machines. The driver compiles them side by side in the
   * background; nothing stalls unless a program is used before it is ready. drawn (a tier change): only what is shown
   * now; boot issues everything, hidden or not, behind the splash.
   */
  private issuePrograms(canvas: boolean, roots: THREE.Object3D[] = [this.scene], drawn = false) {
    const r = this.renderer, prev = r.getRenderTarget(), rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    const issue = (list: THREE.Object3D[]) => {
      for (const o of list) if (drawn) visibleParts(o, x => r.compile(x, this.camera, this.scene)); else r.compile(o, this.camera, this.scene);
    };
    try {
      r.setRenderTarget(rt); issue(canvas ? [this.store.group, this.studio.group] : roots);
      if (canvas) { r.setRenderTarget(null); issue(roots); }
      // a tier change: the skinned kids' hidden LOD too (the main pass's target is still set: see ActorsGfx.kidRoots)
      if (drawn) for (const k of this.actors?.kidRoots() ?? []) r.compile(k, this.camera, this.scene);
    } catch { /* compiled at first draw instead */ }
    r.setRenderTarget(prev); rt.dispose();
  }

  /**
   * Every texture the scene's materials use that has pixels to give: a hold hands them to the GPU (initTexture; one
   * it already has costs nothing), so it takes them in and makes their mips while the programs compile, instead of at
   * the first frame that draws them.
   */
  private newTextures(): THREE.Texture[] {
    const seen = new Set<THREE.Texture>(), out: THREE.Texture[] = [];
    const take = (v: unknown) => {
      const t = v as THREE.Texture & { isRenderTargetTexture?: boolean };
      if (!t || !t.isTexture || seen.has(t)) return;
      seen.add(t);
      if (t.isRenderTargetTexture || !t.image || t.version === 0) return;
      out.push(t);
    };
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (m) for (const x of Array.isArray(m) ? m : [m]) {
        for (const v of Object.values(x)) take(v);
        const u = (x as THREE.ShaderMaterial).uniforms;
        if (u) for (const k in u) take(u[k]?.value);
      }
    });
    return out;
  }

  /** Capture the store probe without the shoppers, carts and effects in it. */
  private captureProbe(passes: number) {
    const hide = [this.items?.group, this.actors?.group, this.fx?.group].filter((g): g is THREE.Group => !!g);
    if (this.rig.captureProbe(this.renderer, hide, passes)) this.mirror.setProbe(LOOK.probePos, LOOK.boxMin, LOOK.boxMax);
  }

  /**
   * The contestants, their carts and rides are lit no darker than LOOK.fixture.actorFloor of the store's mean
   * (gfx/lighting.ts markActor): their rigid meshes' materials are marked before anything draws them - the cast's as
   * it is built (setWorld), a cart's trim and flag as the cart joins (each frame, after the cast's update, if its
   * group has grown). Skinned meshes need no mark (the shader knows them by USE_SKINNING), so a skinned kid's
   * material is left alone.
   */
  private liftActors() {
    const a = this.actors;
    if (a === this.litActors && (!a || a.group.children.length === this.litCount)) return;
    this.litActors = a; this.litCount = a ? a.group.children.length : 0;
    a?.group.traverse(o => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || (o as THREE.SkinnedMesh).isSkinnedMesh) return;
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) markActor(m, this.renderer);
    });
  }

  /** The store's look changed in a way the probe watch cannot see (it watches the store and studio groups): retake it. */
  invalidateProbe() { this.rig.invalidateProbe(this.time); }

  setQuality(q: Quality) {
    const was = tierRender(this.quality);
    this.studio.setQuality(q);
    MT.setTier(q); // env: store materials, props and packaging follow the tier
    this.quality = q;
    this.actors?.setQuality(q); // chars: skinned kids' LOD and pose rate follow the tier
    const t = tierRender(q);
    this.renderer.shadowMap.enabled = t.shadows;
    this.rig.setQuality(q);
    { const k = Math.max(0, this.dimK); this.dimK = -1; this.dim(k); } // (tonight's color is in the light on the one tier, and in the grade on the others)
    this.store.setShadows(t.shadows);
    this.mirror.enabled = t.mirror > 0;
    this.mirror.setLamps(t.floorLamps);
    // post tiers tone-map in OutputPass (scene programs render to a target, untone-mapped); low's own curve, above
    this.renderer.toneMapping = t.post ? LOOK.toneMapping : THREE.CustomToneMapping;
    // the probe saw the store with the old tier's shadows and show lights: retake it on the next broadcast shot.
    // Its programs for the new light set are issued after this tier's first frame, so they are ready by then.
    if (was.shadows !== t.shadows || was.showLights !== t.showLights) { this.rig.invalidateProbe(this.time); this.issueProbe = true; }
    // the old chain's buffers go now, its materials after the new chain's first frame (end of render()): the
    // programs both chains use are then shared, and only what the tier really changes compiles
    if (this.post) { this.post.releaseTargets(); this.retired?.dispose(); this.retired = this.post; }
    this.post = null; this.composer = null; this.fxPass = null;
    // the new tier's programs compile, and the horizon bakes on the first step up from low, while the last frame
    // stays up: on the canvas at the size it has, whatever size the tier wants (a canvas given a new size goes blank,
    // so resize() leaves that to the frame that draws again; the new chain's buffers are their new size at once)
    const hold = !!this.prepared;
    if (hold) { this.holding = true; this.holdAt = performance.now(); }
    try {
      this.resize();
      if (t.post && t.aa !== 'fxaa' && !this.warmAA) this.warmAA = warmFxaa(this.renderer);
      if (hold) void this.holdFor(!t.post, true, true);
    } catch (e) {
      // (a throw here, as a lost context gives, must not leave the picture held: see holdFor)
      if (hold) this.dropHold();
      throw e;
    }
  }

  private buildComposer() {
    const w = Math.max(2, Math.round(this.width * this.dpr)), h = Math.max(2, Math.round(this.height * this.dpr));
    const post = this.post = new PostChain(this.renderer, this.scene, this.camera, this.quality, w, h, FxShader);
    post.fx.uniforms.uVig.value = LOOK.vignette; post.fx.uniforms.uCon.value = LOOK.contrast;
    this.composer = post.composer; this.fxPass = post.fx;
  }

  resize() {
    const w = this.host.clientWidth || window.innerWidth, h = this.host.clientHeight || window.innerHeight;
    this.width = w; this.height = h;
    const t = tierRender(this.quality);
    let dpr = Math.min(window.devicePixelRatio || 1, t.dprCap);
    if (w * h * dpr * dpr > t.maxPixels) dpr = Math.sqrt(t.maxPixels / (w * h));
    // (setting a canvas to the size it already has still clears it, and so does any new size: while the picture is
    // held the canvas keeps the size and the frame it has, and takes the new size in the frame that draws again)
    const was = this.renderer.getSize(_size);
    this.canvasDue = dpr !== this.renderer.getPixelRatio() || was.x !== w || was.y !== h;
    this.dpr = dpr;
    if (!this.holding) this.sizeCanvas();
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    const ms = t.mirror || 0.5;
    this.mirror.setSize(Math.round(w * dpr * ms), Math.round(h * dpr * ms));
    if (t.post) {
      if (!this.post) this.buildComposer();
      else this.post.setSize(Math.round(w * dpr), Math.round(h * dpr));
    }
  }

  /** Give the canvas the size resize() worked out, if it is due one (this clears it: draw in the same frame). */
  private sizeCanvas() {
    if (!this.canvasDue) return;
    this.canvasDue = false;
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(this.width, this.height, false);
  }

  // ---------- match lifecycle ----------
  setWorld(w: World | null, me: number, profile: Profile) {
    if (this.items) { this.scene.remove(this.items.group); this.items.dispose(); this.items = null; }
    if (this.actors) { this.scene.remove(this.actors.group); this.actors.dispose(); this.actors = null; }
    if (this.fx) { this.scene.remove(this.fx.group); this.fx.dispose(); this.fx = null; }
    if (this.show) { this.scene.remove(this.show.group); this.show.dispose(); this.show = null; this.dim(0); }
    if (this.stands) { this.scene.remove(this.stands.group); this.stands.dispose(); this.stands = null; }
    this.studio.setWorld(w, me);
    this.stagedK = false; this.rate = 1; this.podium(false); this.doors(false); this.studio.seal(false);
    if (!w) return;
    if (w.map.floor !== this.map.floor) this.furnish(w.map.floor);
    this.interp.reset(w); this.held.reset();
    this.items = new ItemsGfx(w, this.renderer.capabilities.getMaxAnisotropy()); this.scene.add(this.items.group);
    this.actors = new ActorsGfx(w, me, this.settings, profile); this.scene.add(this.actors.group); this.actors.setQuality(this.quality);
    this.fx = new FxGfx(w, this.actors); this.scene.add(this.fx.group);
    this.show = new ShowGfx(w, this.actors); this.scene.add(this.show.group);
    this.stands = new StandsGfx(w, this.actors); this.scene.add(this.stands.group);
    this.flash = 0; this.danger = 0; this.sat = 1.08;
    this.impact.reset(); this.feel.reset(); this.tgtV.set(0, 0, 0); this.lead.x = this.lead.y = this.lead.vx = this.lead.vy = 0;
    this.liftActors();
  }

  event(ev: SimEvent, w: World, me: number) {
    this.impact.note(ev, w, this.stagedK ? -1 : me); // (the ending's replay is slowed by its own clock)
    this.actors?.tags.note(ev, w, me);
    if (ev.felt && ev.type === 'evade') this.held.free(ev.a!);
    // landings: the lens drops with the shopper (or the cart they ride) and springs back
    if (me >= 0 && this.mode === 'chase') {
      if (ev.type === 'land' && ev.a === me) this.feel.dip(ev.n ?? 0);
      else if (ev.type === 'cartLand' && w.shoppers[me] && (ev.b === me || (w.shoppers[me].state === 'cart' && w.shoppers[me].cartId === ev.a))) this.feel.dip((ev.n ?? 0) > 40 ? 13 : 7.5);
      else if (ev.type === 'launch' && ev.a === me && w.shoppers[me]) { const s = w.shoppers[me]; this.feel.kick(Math.cos(s.yaw), Math.sin(s.yaw), 0.9, this.camera); this.feel.punch(3); }
      else if (ev.type === 'cartCrash' && (ev.n ?? 0) > 4 && w.shoppers[me]) {
        // our own cart or ride hitting something hard: the lens lurches on into it and springs back
        const s = w.shoppers[me];
        const ours = (s.state === 'cart' && s.cartId === ev.a) || (s.state === 'ride' && ev.a === -1 && Math.hypot(s.x - (ev.x ?? 1e9), s.y - (ev.y ?? 1e9)) < 2.5);
        if (ours) {
          const k = clamp(((ev.n ?? 0) - 4) / 6, 0, 1), yaw = s.state === 'cart' && w.carts[s.cartId] ? w.carts[s.cartId].yaw : s.yaw;
          this.feel.kick(Math.cos(yaw), Math.sin(yaw), 0.7 + 1.5 * k, this.camera);
          this.feel.punch(-(1 + 2.5 * k));
          const stop = this.impact.crash(ev.n ?? 0);
          if (this.live) this.held.stop(w, this.interp, me, stop);
        }
      }
    }
    if ((ev.type === 'ko' || ev.type === 'eliminated') && ev.b !== undefined && w.shoppers[ev.b]) {
      const s = w.shoppers[ev.b];
      let slot = this.pours[0];
      for (const p of this.pours) { if (p.t > 0 && Math.hypot(p.x - s.x, p.y - s.y) < 1.5) { slot = p; break; } if (p.t < slot.t) slot = p; }
      slot.x = s.x; slot.y = s.y; slot.hx = s.x - Math.cos(s.yaw) * 0.95; slot.hy = s.y - Math.sin(s.yaw) * 0.95; slot.t = 1.9;
    }
    this.actors?.event(ev, w, me);
    this.fx?.event(ev, w, this.interp, me, this);
    this.stands?.event(ev, w);
    this.studio.event(ev, w, me);
  }

  // ---------- camera control ----------
  look(dx: number, dy: number) {
    this.camYaw = wrapAngle(this.camYaw + dx);
    this.camPitch = clamp(this.camPitch + dy, -0.42, 1.25);
    if (dx || dy) this.idleLook = 0;
  }
  shake(amount: number) { this.feel.addTrauma(amount); }
  hitFlash(amount: number) { if (!this.settings.reduceMotion) this.flash = Math.max(this.flash, amount); }
  setMode(m: CamMode, blend = 0) {
    // a winner far across the store is cut to, as a broadcast would: a blend drags the lens over the floor and
    // through the shelves between for a second
    if (m === 'orbit' && this.orbit.sight && Math.hypot(this.lastPos.x - this.orbit.x, this.lastPos.z - this.orbit.y) > ORBIT_CUT) blend = 0;
    if (blend > 0) { this.fromPos.copy(this.lastPos); this.fromLook.copy(this.lastLook); this.fromFov = this.lastFov; this.blendT = 0; this.blendDur = blend; } else this.blendDur = 0;
    this.orbitSnap = m === 'orbit' && blend <= 0;
    this.mode = m;
    this.orbitSight = m === 'orbit' && this.orbit.sight; this.orbit.sight = false;
    if (this.orbitSight) this.pickOrbit(blend);
    this.orbit.span = 0;
  }
  /** The winner's orbit starts where it can see them for the next several seconds, turning whichever way stays clear
   *  (near the requested angle, which faces them). */
  private pickOrbit(blend = 0) {
    const o = this.orbit, R = o.r + 1;
    this.near.length = 0;
    for (const b of this.tall) if (b.x1 > o.x - R && b.x0 < o.x + R && b.y1 > o.y - R && b.y0 < o.y + R) this.near.push(b);
    let bestA = o.a, bestS = -1e9, bestDir = 1;
    const sp = Math.abs(o.speed);
    // The winner's shot (span): the turn starts half of it before their face and crosses the face mid-shot, so the
    // lens is in front of them from the cut to the results. Started just off the face it was behind them in two
    // seconds, and showed their back as the PA named them.
    const face = o.a, half = sp * o.span / 2;
    for (let i = 0; i < 24; i++) {
      for (let dir = -1; dir <= 1; dir += 2) {
        const want = face - dir * half, a0 = want + (i / 24) * Math.PI * 2;
        let clear = 0, n = 0, front = 0, m = 0;
        for (let t = 0; t <= 6; t += 0.5, n++) if (this.sightT(null, a0 + dir * sp * t) >= 0.999) clear++;
        // (a pour counts for what is left of it when the lens arrives: a blend takes its time getting there)
        for (const p of this.pours) for (let t = blend; t < p.t; t += 0.2) if (this.pourBlocks(p, a0 + dir * sp * t)) clear -= 2;
        if (o.span > 0) for (let t = 0; t <= o.span; t += 0.4, m++) if (Math.abs(wrapAngle(a0 + dir * sp * t - face)) < 1.25) front++;
        const sc = clear / n + (m ? 0.8 * front / m : 0) - Math.abs(wrapAngle(a0 - want)) / Math.PI * 0.3;
        if (sc > bestS) { bestS = sc; bestA = a0; bestDir = dir; }
      }
    }
    o.a = bestA; o.speed = sp * bestDir;
  }
  /** Whether a gunk pour stands between the orbit's lens at angle a and its subject (wider the nearer the lens). */
  private pourBlocks(p: { x: number; y: number; hx: number; hy: number }, a: number): boolean {
    const o = this.orbit, c = Math.cos(a), s = Math.sin(a);
    for (let i = 0; i < 2; i++) {
      const dx = (i ? p.hx : p.x) - o.x, dy = (i ? p.hy : p.y) - o.y, along = dx * c + dy * s;
      if (along > 0.3 && along < o.r + 0.5 && Math.abs(dy * c - dx * s) < 0.75 + 0.5 * along / o.r) return true;
    }
    return false;
  }
  /** How far out along the orbit's line of sight at angle a the first tall fixture or standing piece sits (0..1). */
  private sightT(w: World | null, a: number): number {
    const o = this.orbit, c = Math.cos(a), s = Math.sin(a), L = o.r + 0.3;
    const x0 = o.x + c * 0.6, y0 = o.y + s * 0.6, z0 = o.z + (o.h - o.z) * 0.6 / o.r, x1 = o.x + c * L, y1 = o.y + s * L, z1 = o.h;
    let best = 1;
    for (const b of this.near) { const t = segAabb(x0, y0, x1, y1, b.x0, b.y0, b.x1, b.y1); if (t >= 0 && t < best && z0 + (z1 - z0) * t < b.top) best = t; }
    if (w) for (const p of w.pieces) {
      if (!p.alive) continue;
      const t = segAabb(x0, y0, x1, y1, p.x0, p.y0, p.x1, p.y1);
      if (t >= 0 && t < best && z0 + (z1 - z0) * t < p.top + 0.1) best = t;
    }
    return best;
  }
  snapBehind(yaw: number) { this.camYaw = yaw; this.camPitch = 0.15; }
  /** The staged ending drives the picture itself: its own clock (rate: how fast poses and effects run), its own
   *  cameras (`still`), no name tags, no show rigging, no hit-stop and no knockout beats. */
  rate = 1;
  private stagedK = false;
  get staged() { return this.stagedK; }
  set staged(on: boolean) {
    this.stagedK = on; this.rate = 1;
    if (this.actors) this.actors.staged = on;
    if (this.fx) this.fx.staged = on;
    if (this.show) { this.show.group.visible = !on; if (on) { this.dim(0); this.show.dark.k = 0; } }
    if (on) this.impact.reset();
  }
  /** A jump cut to another time and place: nothing in motion carries over. */
  cutTo(w: World) { this.actors?.cut(); this.fx?.cut(); this.impact.reset(); this.feel.reset(); this.interp.reset(w); this.held.reset(); this.setMode('still', 0); }
  /** The sets for the staged ending and for the line-up, each built the first time it is wanted. */
  private set: Podium | null = null; private front: Doors | null = null;
  podium(on: boolean) {
    if (on && !this.set) { this.set = new Podium(); this.scene.add(this.set.group); }
    if (this.set) this.set.group.visible = on;
  }
  doors(on: boolean) {
    if (on && !this.front) { this.front = new Doors(); this.scene.add(this.front.group); }
    if (this.front) this.front.group.visible = on;
  }
  direct(id: number, clip: string, mood = '', hand = false) { this.actors?.direct(id, clip, mood, hand); }
  /** One contestant has been moved to another mark between two shots. */
  moved(id: number) { this.actors?.cut(id); }
  /** the studio scoreboard keeps the result to itself */
  seal(on: boolean) { this.studio.seal(on); }
  coat(id: number, seconds: number) { this.actors?.coat(id, seconds); }
  cannon(x: number, y: number, z: number, ux: number, uy: number, n?: number) { this.fx?.cannon(x, y, z, ux, uy, n); }
  rain(x: number, y: number, z: number, r: number, n: number) { this.fx?.rain(x, y, z, r, n); }
  /** How much of the straight line between two points is clear of walls, tall fixtures and anything built, 0..1. */
  sight(w: World, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number {
    let best = this.hardHit(x0, y0, z0, x1, y1, z1);
    const under = (t: number, x0b: number, y0b: number, x1b: number, y1b: number, top: number) => { // the line is lowest at one end of the box or the other
      if (t < 0 || t >= best) return;
      const back = segAabb(x1, y1, x0, y0, x0b, y0b, x1b, y1b), u = back < 0 ? t : Math.max(t, 1 - back);
      if (Math.min(z0 + (z1 - z0) * t, z0 + (z1 - z0) * u) < top) best = t;
    };
    for (const b of this.lens) under(segAabb(x0, y0, x1, y1, b.x0, b.y0, b.x1, b.y1), b.x0, b.y0, b.x1, b.y1, b.top);
    for (const c of w.carts) if (c.z > -1 && Math.hypot(c.x - x1, c.y - y1) > 1.1) under(segAabb(x0, y0, x1, y1, c.x - 0.45, c.y - 0.45, c.x + 0.45, c.y + 0.45), c.x - 0.45, c.y - 0.45, c.x + 0.45, c.y + 0.45, c.z + 0.95 + c.items.length * 0.04);
    for (const p of w.pieces) if (p.alive) { const t = segAabb(x0, y0, x1, y1, p.x0, p.y0, p.x1, p.y1); if (t >= 0 && t < best && z0 + (z1 - z0) * t < p.top + 0.1) best = t; }
    return best;
  }
  /** Whether a camera can stand here: not inside or up against a wall, a fixture or a piece. */
  roomFor(w: World, x: number, y: number, z: number, r = 0.35): boolean {
    for (const c of w.carts) if (Math.hypot(c.x - x, c.y - y) < 0.95) return false;
    for (const l of [this.hard, this.lens]) for (const b of l) if (x > b.x0 - r && x < b.x1 + r && y > b.y0 - r && y < b.y1 + r && z < b.top + 0.3) return false;
    for (const p of w.pieces) if (p.alive && x > p.x0 - r && x < p.x1 + r && y > p.y0 - r && y < p.y1 + r && z < p.top + 0.3) return false;
    return true;
  }
  /** A cut to a fixed wide shot of the centre court from its south side, under the scoreboard: the Last Shopper
   *  fast-forward is watched from here (main.ts), where the red carpet's last stand is played out. */
  courtShot() {
    const s = this.still;
    s.px = 42; s.py = 53; s.pz = 4; s.lx = 42; s.ly = 42; s.lz = 1; s.fov = 62;
    this.setMode('still', 0);
  }

  private hardHit(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number {
    let best = 1;
    for (const s of this.hard) {
      const t = segAabb(x0, y0, x1, y1, s.x0, s.y0, s.x1, s.y1);
      if (t >= 0 && t < best && z0 + (z1 - z0) * t < s.top) best = t;
    }
    return best;
  }

  private chase(w: World, watch: number, dt: number, pos: THREE.Vector3, look: THREE.Vector3): number {
    const s = w.shoppers[watch], p = this.interp.shoppers[watch];
    const driving = s.state === 'cart', riding = s.state === 'ride';
    const aiming = s.aiming || !!s.preview;
    // real ground speed over two ticks or more, never above what the sim says (so a teleport cannot spike it)
    const rs = this.real;
    if (rs.id !== watch || w.time < rs.t || w.time - rs.t > 0.5) { rs.id = watch; rs.t = w.time; rs.x = s.x; rs.y = s.y; rs.v = s.speed; }
    else if (w.time - rs.t >= 1 / 30 - 1e-6) { rs.v = Math.hypot(s.x - rs.x, s.y - rs.y) / (w.time - rs.t); rs.t = w.time; rs.x = s.x; rs.y = s.y; }
    const speed = Math.min(s.speed, rs.v);
    // a sprint on foot is only 7 m/s, so the sprint itself counts for half the lens and the lines; real speed
    // (dodges, tackles, carts, rides) takes them the rest of the way
    const sprinting = s.state === 'foot' && s.cmd.sprint && speed > 6.2 ? 0.5 : 0;
    const sprintK = Math.max(sprinting, clamp((speed - 5.6) / 5, 0, 1));
    // sprint lens: widens over a third of a second, snaps back twice as fast
    this.fovK += (sprintK - this.fovK) * Math.min(1, dt * (sprintK > this.fovK ? 3.2 : 6.5));
    const down = s.state === 'ko' || s.state === 'out';
    // speed lines are an on-foot cue (sprints, tackles, dodges). In a cart or on a ride the post chain's radial blur
    // and colour fringe already carry the speed, and lines on top of them were clutter.
    this.speedK = down || driving || riding ? 0 : Math.max(sprinting * 0.9, clamp((speed - 5.8) / 5, 0, 1));
    const head = riding ? 1.1 : 1.52;
    // follow target: a critically damped spring on the shopper, so starts, stops and turns ease in and out, led a
    // little into the direction of travel (mostly sideways: leading straight ahead would only shorten the boom).
    // Softer vertically so vaults and stairs do not jolt.
    const leadT = down ? 0 : driving || riding ? 0.1 : 0.09, leadMax = driving || riding ? 0.9 : 0.6;
    const leadK = s.speed > 0.1 ? speed / s.speed : 0;
    let lx = s.vx * leadT * leadK, ly = s.vy * leadT * leadK;
    const ll = Math.hypot(lx, ly); if (ll > leadMax) { lx *= leadMax / ll; ly *= leadMax / ll; }
    const cfx = Math.cos(this.camYaw), cfy = Math.sin(this.camYaw), along = lx * cfx + ly * cfy;
    lx -= cfx * along * 0.7; ly -= cfy * along * 0.7;
    const kl = 1 - Math.exp(-dt * 4);
    const ld = this.lead; ld.x += (lx - ld.x) * kl; ld.y += (ly - ld.y) * kl;
    const gx = p.x + ld.x, gy = p.y + ld.y, gz = p.z + head;
    if (Math.abs(this.tgt.x - gx) + Math.abs(this.tgt.z - gy) > 6) { this.tgt.set(gx, gz, gy); this.tgtV.set(0, 0, 0); }
    let c = crit(this.tgt.x, this.tgtV.x, gx, FOLLOW_H, dt); this.tgt.x = c.x; this.tgtV.x = c.v;
    c = crit(this.tgt.z, this.tgtV.z, gy, FOLLOW_H, dt); this.tgt.z = c.x; this.tgtV.z = c.v;
    c = crit(this.tgt.y, this.tgtV.y, gz, FOLLOW_V, dt); this.tgt.y = c.x; this.tgtV.y = c.v;
    // a long drop (or a launch) must not carry the shopper out of frame: the height lag is capped
    const vmax = FOLLOW_VMAX * clamp(this.dist / 2.9, 0.35, 1.2);
    if (Math.abs(this.tgt.y - gz) > vmax) { this.tgt.y = gz + Math.sign(this.tgt.y - gz) * vmax; this.tgtV.y = s.vz; }
    this.shoulderK += (this.shoulder - this.shoulderK) * Math.min(1, dt * 9);
    // lock-on: the camera turns to keep the rival on the reticle; the right stick only switches targets
    const lt = this.lockId >= 0 && this.lockId !== watch ? w.shoppers[this.lockId] : null;
    const lp = lt ? this.interp.shoppers[this.lockId] : null;
    if (lt && lp) {
      const sx = -Math.sin(this.camYaw) * 0.72 * this.shoulderK, sy = Math.cos(this.camYaw) * 0.72 * this.shoulderK;
      const dxl = lp.x - (p.x + sx), dyl = lp.y - (p.y + sy), dl = Math.hypot(dxl, dyl);
      if (dl > 0.6) this.camYaw = wrapAngle(this.camYaw + wrapAngle(Math.atan2(dyl, dxl) - this.camYaw) * (1 - Math.exp(-dt * 9)));
      const wantPitch = clamp(Math.atan2(p.z + head + 0.55 - (lp.z + 1.0), dl + this.dist), 0.06, 0.55);
      this.camPitch += (wantPitch - this.camPitch) * (1 - Math.exp(-dt * 5));
      this.idleLook = 0;
    } else if (this.autoCentre && !aiming && this.idleLook > 1.1 && s.state !== 'ko' && s.state !== 'out') {
      // no hand on the look stick: settle behind the direction of travel, slowly enough that a strafe still reads as a strafe
      const ramp = clamp((this.idleLook - 1.1) / 0.9, 0, 1) * dt;
      const vehicle = driving || riding;
      if (speed > (vehicle ? 1.5 : 2.6)) {
        const diff = wrapAngle((vehicle ? s.yaw : s.moveYaw) - this.camYaw);
        // running or reversing toward the lens is a choice, not something to correct
        if (Math.abs(diff) < (vehicle ? 2.5 : 2.1)) this.camYaw = wrapAngle(this.camYaw + clamp(diff * (vehicle ? 2.4 : 1.5), -1.6, 1.6) * ramp);
        const rest = vehicle ? 0.24 : 0.15;
        if (this.idleLook > 2.2) this.camPitch += clamp((rest - this.camPitch) * 1.2, -0.5, 0.5) * ramp;
      }
    }
    // over the shoulder: close enough that the shopper is a character, not a token
    let near = 99, crowd = 0;
    const scrap = this.time - this.lastHit < 3.2 || w.shoppers.some(o => this.threatened(o.id));
    if (s.state === 'foot' && scrap) for (const o of w.shoppers) if (o.id !== watch && o.state !== 'ko' && o.state !== 'out') { const d = Math.hypot(o.x - s.x, o.y - s.y); near = Math.min(near, d); if (d < 5.5) crowd++; }
    const fightT = near < 3.8 ? 1 : 0, crowdT = clamp((crowd - 1) / 3, 0, 1);
    this.crowdK += (crowdT - this.crowdK) * Math.min(1, dt * (crowdT > this.crowdK ? 2 : 0.8));
    this.fightK += (fightT - this.fightK) * Math.min(1, dt * (fightT > this.fightK ? 2.5 : 1.2));
    // off a ramp the lens hangs back and looks down a little: the driver, the drop and where it ends all in one frame
    const wheels = driving ? w.carts[s.cartId] : riding ? w.rides[s.rideId] : null;
    this.airK += ((wheels && wheels.fly > 0 ? 1 : 0) - this.airK) * (1 - Math.exp(-dt * (wheels && wheels.fly > 0 ? 7 : 3)));
    const wantDist = (driving ? 3.7 : riding ? 4.2 : aiming ? 2.3 : 2.9) + this.airK * 0.5 + sprintK * 0.6 + (s.state === 'ko' ? 1.4 : 0) + this.fightK * 0.55 + (aiming ? 0 : this.crowdK * 1.05);
    const rx = -Math.sin(this.camYaw), rz = Math.cos(this.camYaw);
    let so = (driving ? 0.62 : aiming ? 0.8 : 0.72) * this.shoulderK;
    // keep the shoulder pivot out of walls
    const ts = this.hardHit(this.tgt.x, this.tgt.z, this.tgt.y, this.tgt.x + rx * so * 1.6, this.tgt.z + rz * so * 1.6, this.tgt.y);
    if (ts < 1) so *= Math.max(0, ts * 1.6 - 0.35);
    const px = this.tgt.x + rx * so, pz = this.tgt.z + rz * so, py = this.tgt.y + 0.22;
    let fx = 0, fy = 0, fz = 0;
    const solve = (pitch: number): number => {
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      fx = Math.cos(this.camYaw) * cp; fz = Math.sin(this.camYaw) * cp; fy = -sp;
      let d = wantDist;
      const t = this.hardHit(px, pz, py, px - fx * (d + 0.4), pz - fz * (d + 0.4), py - fy * (d + 0.4));
      if (t < 1) d = Math.max(0.7, t * (d + 0.4) - 0.4);
      // floor and ceiling
      if (py - fy * d > CEIL - 1.6) d = Math.min(d, (CEIL - 1.6 - py) / Math.max(1e-3, -fy));
      if (py - fy * d < 0.35) d = Math.min(d, (py - 0.35) / Math.max(1e-3, fy));
      return d;
    };
    // backed against a wall: the camera slides up it and looks down rather than pressing into the shopper's back
    let want = 0;
    // (only when really squeezed: at this range pulling in close is normal and reads fine)
    if (solve(this.camPitch) < wantDist * 0.4) {
      let bestD = 0;
      for (let b = 0.2; b <= 0.5; b += 0.15) {
        const p2 = Math.min(1.36, this.camPitch + b);
        const d2 = solve(p2);
        if (d2 > bestD + 0.05) { bestD = d2; want = p2 - this.camPitch; }
        if (d2 >= wantDist * 0.6) break;
      }
    }
    this.pitchBoost += (want - this.pitchBoost) * Math.min(1, dt * (want > this.pitchBoost ? 7 : 3));
    const pitch = Math.min(1.4, this.camPitch + this.pitchBoost + (aiming ? 0 : this.crowdK * 0.09) + this.airK * 0.1);
    // a jump carries the lens up to where the department signs hang: it ducks under them
    let dip = 0;
    if (this.airK > 0.02 && wheels) for (const ahead of [0, 0.4]) {
      const cx = px - Math.cos(this.camYaw) * this.dist + wheels.vx * ahead, cz = pz - Math.sin(this.camYaw) * this.dist + wheels.vy * ahead, off = (v: number) => Math.abs(((v % FIX_SIGNS.d) + FIX_SIGNS.d) % FIX_SIGNS.d - FIX_SIGNS.d / 2);
      if (off(cx) < FIX_SIGNS.w / 2 + 2.2 && off(cz) < FIX_SIGNS.w / 2 + 2.2) dip = Math.min(dip, Math.asin(clamp((FIX_SIGNS.y - FIX_SIGNS.h / 2 - FIX_SIGNS.rail - 0.3 - py) / wantDist, -0.1, 1)) - pitch);
    }
    this.airDip += (dip - this.airDip) * (1 - Math.exp(-dt * (dip < this.airDip ? 9 : 4)));
    const d = solve(pitch + this.airDip);
    this.dist += (d - this.dist) * Math.min(1, dt * (d < this.dist ? 30 : 5));
    pos.set(px - fx * this.dist, py - fy * this.dist, pz - fz * this.dist);
    look.set(pos.x + fx * 10, pos.y + fy * 10, pos.z + fz * 10);

    // --- aim solution ---
    const a = this.aim;
    const hAim = p.z + 1.0;
    let ok = false;
    if (fy < -0.02) {
      const tt = (hAim - pos.y) / fy;
      const ax = pos.x + fx * tt, ay = pos.z + fz * tt;
      const dd = Math.hypot(ax - p.x, ay - p.y);
      const fwd = (ax - p.x) * Math.cos(this.camYaw) + (ay - p.y) * Math.sin(this.camYaw);
      if (dd < 7.5 && fwd > -0.6) { a.x = ax; a.y = ay; ok = true; }
      else if (fwd > 0) { a.x = p.x + (ax - p.x) / dd * 7.5; a.y = p.y + (ay - p.y) / dd * 7.5; ok = true; }
    }
    if (!ok) { a.x = p.x + Math.cos(this.camYaw) * 3.2 + rx * so * 0.5; a.y = p.y + Math.sin(this.camYaw) * 3.2 + rz * so * 0.5; }
    if (fy < -0.02) { const tt = (p.z + 0.02 - pos.y) / fy; a.bx = pos.x + fx * tt; a.by = pos.z + fz * tt; } else { a.bx = p.x + Math.cos(this.camYaw) * 4.5; a.by = p.y + Math.sin(this.camYaw) * 4.5; }
    // shots converge on the reticle a dozen metres out
    const far = this.dist + 13;
    a.yaw = Math.atan2(pos.z + fz * far - p.y, pos.x + fx * far - p.x);
    if (Math.hypot(a.x - p.x, a.y - p.y) < 0.5) a.yaw = this.camYaw;
    this.assistId = -1;
    if (lt && lp) {
      // locked: swing, throw and guard all face the rival, leading a moving target for thrown and fired toys
      const lead = this.projSpeed > 0 ? Math.min(0.8, Math.hypot(lp.x - p.x, lp.y - p.y) / this.projSpeed) : 0;
      const tx = lp.x + lt.vx * lead, ty = lp.y + lt.vy * lead;
      a.x = tx; a.y = ty; a.yaw = Math.atan2(ty - p.y, tx - p.x);
    } else if (this.assist > 0 && !s.preview && s.state !== 'ko' && s.state !== 'out') {
      // aim assist: pull the facing toward the rival nearest the reticle. Wide and close for fists and bats, narrow and long for anything that flies.
      const strong = this.assist > 1, ranged = this.assistRanged;
      const reach = ranged ? 17 : 3.4, cone = ranged ? (strong ? 0.17 : 0.11) : (strong ? 0.95 : 0.65);
      let best = -1, bs = 1e9, bYaw = 0, bx = 0, by = 0;
      for (const t of w.shoppers) {
        if (t.id === watch || t.state === 'ko' || t.state === 'out' || Math.abs(t.z - s.z) > 1.5) continue;
        const q = this.interp.shoppers[t.id];
        const dx = q.x - p.x, dy = q.y - p.y, dd = Math.hypot(dx, dy);
        if (dd > reach || dd < 0.2) continue;
        const lead = ranged && this.projSpeed > 0 ? Math.min(0.8, dd / this.projSpeed) : 0;
        const yw = Math.atan2(dy + t.vy * lead, dx + t.vx * lead), off = Math.abs(wrapAngle(yw - a.yaw));
        if (off > cone) continue;
        const sc = off / cone + dd / reach * 0.6;
        if (sc < bs && (dd < 1 || w.los(p.x, p.y, q.x, q.y))) { bs = sc; best = t.id; bYaw = yw; bx = q.x + t.vx * lead; by = q.y + t.vy * lead; }
      }
      if (best >= 0) {
        const pull = ranged ? (strong ? 0.8 : 0.5) : (strong ? 0.95 : 0.7);
        a.yaw = wrapAngle(a.yaw + wrapAngle(bYaw - a.yaw) * pull);
        // a lob lands where the aim point is: carry it out to the rival, not just along their bearing
        if (ranged) { a.x += (bx - a.x) * pull; a.y += (by - a.y) * pull; }
        this.assistId = best;
      }
    }

    // knockout beat (impact.ts): push in on the one we knocked out, or turn a little toward whoever got us.
    // Only the picture moves: the aim above is already solved.
    let beatFov = 0;
    const bk = this.impact.beatK();
    if (bk > 0.001) {
      const b = this.impact.beat, dealt = b.kind === 'dealt', drained = b.kind === 'drained';
      if (dealt) { const push = Math.max(0, Math.min(0.45, this.dist - 1.2)) * bk; pos.set(pos.x + fx * push, pos.y + fy * push, pos.z + fz * push); }
      const smash = b.kind === 'smash';
      beatFov = (dealt ? -6 : drained ? -2 : smash ? -4 : -3) * bk;
      // (drained: nobody did it, so there is nobody to turn toward)
      const fid = dealt || smash ? b.id : drained ? -1 : b.by;
      if (fid >= 0 && fid !== watch && w.shoppers[fid]) {
        const q = this.interp.shoppers[fid];
        _v.set(q.x - pos.x, q.z + 0.9 - pos.y, q.y - pos.z);
        const dd = _v.length();
        if (dd > 0.6 && dd < 14) {
          _v.multiplyScalar(1 / dd);
          if (_v.x * fx + _v.y * fy + _v.z * fz > 0.25) {
            const kk = (dealt ? 0.4 : 0.45) * bk;
            look.set(pos.x + (fx + (_v.x - fx) * kk) * 10, pos.y + (fy + (_v.y - fy) * kk) * 10, pos.z + (fz + (_v.z - fz) * kk) * 10);
          }
        }
      }
    }

    cutUniforms.uCutR.value = driving ? 1.55 : 1.2;
    // squeezed against a wall the lens widens a little, so the shopper stays a figure rather than a back
    const sq = clamp(1 - this.dist / wantDist, 0, 1);
    this.squeeze += (sq - this.squeeze) * Math.min(1, dt * 5);
    // (8 degrees of sprint lens on foot; vehicles keep the original 7, the blur already sells their speed)
    const lens = this.settings.reduceMotion ? 3 : driving || riding ? 7 : 8;
    return this.settings.fov + this.fovK * lens - (aiming ? 8 : 0) + this.squeeze * 10 + beatFov + this.fightK * 4;
  }

  /** The lens side of tiered hits (fx draws the flash, sparks and squash from the same list). */
  private hitCam(hits: Hit[], w: World, watch: number, cam: THREE.Camera) {
    if (this.mode !== 'chase') return;
    const s = w.shoppers[watch];
    for (const h of hits) {
      const f = TIERS[h.tier];
      if (!f || !h.tier) continue;
      if (!h.contact) {
        // nothing struck them (closing time, a hazard): the lens settles with the fall, softly, and only for them
        if (h.b === watch) { this.lastHit = this.time; this.feel.addTrauma(f.trauma * NO_CONTACT.trauma); this.feel.dip(NO_CONTACT.dip + f.kick); this.feel.punch(f.fov * NO_CONTACT.fov); }
        continue;
      }
      let ux = h.ux, uy = h.uy;
      if (!ux && !uy && h.a >= 0 && h.a !== h.b) { const a = w.shoppers[h.a], b = w.shoppers[h.b], d = Math.hypot(b.x - a.x, b.y - a.y) || 1; ux = (b.x - a.x) / d; uy = (b.y - a.y) / d; }
      if (h.b === watch) {
        this.lastHit = this.time;
        this.feel.addTrauma(f.trauma);
        if (ux || uy) this.feel.kick(ux, uy, f.kick, cam); else this.feel.dip(5 + f.kick * 2);
        this.feel.punch(f.fov);
      } else if (h.a === watch) {
        this.lastHit = this.time;
        this.feel.addTrauma(f.trauma * ATTACKER.trauma);
        if (ux || uy) this.feel.kick(ux, uy, f.kick * ATTACKER.kick, cam);
        this.feel.punch(f.fov * ATTACKER.fov);
      } else if (h.tier >= HEAVY && s) {
        // a big hit close by still rattles the lens a little
        const v = w.shoppers[h.b], d = Math.hypot(v.x - s.x, v.y - s.y);
        if (d < 10) this.feel.addTrauma(f.trauma * 0.3 * (1 - d / 10));
      }
    }
  }

  /** Whoever is in a blow that asked for it is held on it. One that has only been seen to land may turn out to be a big one,
   *  and whoever took that reels until it is known. (Not this player: they still have the controls) */
  private holdOn(hits: Hit[], w: World, me: number) {
    if (this.settings.reduceMotion) return;
    for (const h of hits) {
      if (h.felt) this.held.free(h.b);
      if (!h.stop || !h.tier) continue;
      if (h.a >= 0) this.held.stop(w, this.interp, h.a, h.stop);
      this.held.stop(w, this.interp, h.b, h.stop, h.touch && h.tier >= HEAVY && h.b !== me ? UNSURE : 0);
    }
  }

  /** The house lights, for a department with its breaker pulled on the low tier (no post chain to black out one room). */
  private dimK = 0;
  private dim(k: number) {
    if (k === this.dimK) return;
    this.dimK = k; const m = 1 - 0.9 * k;
    this.rig.house(m); this.rig.tone(tierRender(this.quality).post ? null : this.tint); // (without a post chain there is no grade: the light itself has tonight's color)
    (this.scene.fog as THREE.FogExp2).color.set(LOOK.fogColor).multiplyScalar(m); (this.scene.background as THREE.Color).set(LOOK.fogColor).multiplyScalar(m);
    for (const c of [(this.scene.fog as THREE.FogExp2).color, this.scene.background as THREE.Color]) { c.r *= this.tint.x; c.g *= this.tint.y; c.b *= this.tint.z; }
  }

  // ---------- the locker ----------
  private table: Turntable | null = null;
  /** made when it is first asked for */
  get turntable(): Turntable { return this.table ??= new Turntable(this.renderer, this.scene, this.rig); }

  // ---------- frame ----------
  render(w: World | null, watch: number, me: number, dt: number, paused: boolean) {
    // (before anything looks at where they are: the lens follows them too)
    if (w && this.live && !this.stagedK) { const b = this.impact.beat; this.held.step(dt, w, this.interp, b.by >= 0 && b.by !== me ? [b.id, b.by] : [b.id], this.impact.timeScale); }
    this.renderer.info.reset();
    this.time += dt;
    const time = this.time;
    for (const p of this.pours) if (p.t > 0) p.t -= dt;
    this.idleLook += dt;
    const pos = _p, look = _q;
    let fov = this.settings.fov;
    let cut = 0;
    if (this.mode === 'chase' && w && w.shoppers[watch]) { fov = this.chase(w, watch, dt, pos, look); cut = 1; }
    else if (this.mode === 'orbit') {
      const o = this.orbit; o.a += o.speed * dt;
      let k = 1;
      if (o.collide) {
        // room-level broadcast camera: never leaves the room its subject is in
        const t = this.hardHit(o.x, o.y, o.z, o.x + Math.cos(o.a) * (o.r + 0.5), o.y + Math.sin(o.a) * (o.r + 0.5), o.h);
        k = t < 1 ? Math.max(0.22, t - 0.5 / o.r) : 1;
        if (this.orbitSight) {
          // a shelf between the lens and the winner: come in past it
          const ts = this.sightT(w, o.a);
          if (ts < 1) k = Math.min(k, Math.max(0.22, (0.6 + ts * (o.r - 0.3) - 0.45) / o.r));
        }
        if (this.orbitSnap) this.orbitK = k; else this.orbitK += (k - this.orbitK) * Math.min(1, dt * (k < this.orbitK ? 12 : 1.5));
        this.orbitSnap = false;
        k = this.orbitK;
      } else this.orbitK = 1;
      pos.set(o.x + Math.cos(o.a) * o.r * k, o.z + (o.h - o.z) * (0.35 + 0.65 * k), o.y + Math.sin(o.a) * o.r * k); look.set(o.x, o.z, o.y); fov = o.fov;
      if (this.actors) pos.y = this.actors.camClear(pos, dt); // no kid's head nearer than about 2.5 m: the camera rises instead
    } else { const s = this.still; pos.set(s.px, s.pz, s.py); look.set(s.lx, s.lz, s.ly); fov = s.fov; }
    if (this.blendDur > 0) {
      this.blendT += dt;
      let k = clamp(this.blendT / this.blendDur, 0, 1);
      k = k * k * k * (k * (k * 6 - 15) + 10);
      pos.lerpVectors(this.fromPos, pos, k); look.lerpVectors(this.fromLook, look, k); fov = this.fromFov + (fov - this.fromFov) * k;
      if (this.blendT >= this.blendDur) this.blendDur = 0; else cut = 0;
    }
    this.lastPos.copy(pos); this.lastLook.copy(look); this.lastFov = fov;
    const cam = this.camera;
    cam.position.copy(pos); cam.lookAt(look); cam.updateMatrixWorld();
    // feel (camfeel.ts): tiered hits kick and punch the lens; trauma shake, landing dips, idle drift and speed lines
    const hits = this.impact.drain();
    if (hits.length && w && w.shoppers[watch]) this.hitCam(hits, w, watch, cam);
    if (w && this.live && !this.stagedK) this.holdOn(hits, w, me);
    // (paused, the knockout beat waits behind the menu: its slow motion and push-in resume with the game)
    this.impact.update(paused ? 0 : dt, this.hold);
    const subj = w ? w.shoppers[watch] : null;
    const still = !!subj && subj.state === 'foot' && subj.speed < 0.4 && this.lockId < 0 && time - this.lastHit > 3;
    this.feel.attach(this.scene, cam);
    this.feel.linesAllowed = this.quality !== 'low';
    this.feel.update(dt, this.mode === 'chase' && !!subj, this.idleLook, still, this.mode === 'chase' ? this.speedK : 0);
    fov += this.feel.fov;
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
    this.feel.apply(cam, time);

    // cut-out towards the watched shopper
    const local = w ? w.shoppers[watch] : null;
    if (cut && local) {
      const p = this.interp.shoppers[watch];
      _v.set(p.x, p.z + 0.95, p.y).applyMatrix4(cam.matrixWorldInverse);
      cutUniforms.uCutView.value.copy(_v); cutUniforms.uCutOn.value = 1;
    } else cutUniforms.uCutOn.value = 0;

    if (this.table?.on) this.table.draw(dt, !!(this.composer && this.fxPass)); // (before anything of this frame is on the canvas)

    // key light follows the action; snapped to shadow texels in light space so edges do not crawl
    this.rig.follow(cut ? this.tgt.x : look.x, cut ? this.tgt.z : look.z);
    // the store probe is retaken when the store has changed (texture sets arriving, a tier's material set) and
    // settled, on a broadcast shot where one longer frame goes unseen
    if (!this.holding && !this.dimK && this.rig.probeDue(time, this.mode !== 'chase')) this.captureProbe(1);

    this.store.update(w, time, dt);
    this.studio.update(w, time, paused ? 0 : dt, cam);
    if (w) {
      // hit-stop holds poses and effects; slow motion runs them at the sim's pace. heldT is the animation time
      // lost to both, so poses resume where they left off.
      const frozen = paused || this.hold, ts = (this.live ? 1 : this.impact.timeScale) * this.rate;
      if (!paused) this.heldT += this.hold ? dt : dt * (1 - ts);
      const at = time - this.heldT, adt = frozen ? 0 : dt * ts;
      if (this.actors) {
        const chase = this.mode === 'chase', rigs = this.actors.rigs; this.actors.chase = chase;
        this.actors.tags.update(w, this.interp, this.camera, chase ? watch : me, chase, chase ? this.lockId : -1, this.assistId, id => this.threatened(id), id => (w.shoppers[id].state === 'ko' ? 1.25 : rigs[id]?.tagY ?? 2.2), paused ? 0 : dt);
      }
      if (this.actors) { this.actors.offstage = this.offstage; this.actors.update(w, this.interp, at, adt, cam, me, watch); }
      this.items?.update(w, this.interp, this.actors!, at, cam);
      if (this.fx) { this.fx.calm = this.settings.reduceMotion; this.fx.screen.w = this.width; this.fx.screen.h = this.height; this.fx.screen.rects = this.hudRects; if (hits.length) this.fx.impacts(hits, w, this.interp, me, cam, this.mode === 'chase' ? watch : -1); this.fx.update(w, this.interp, at, adt, cam, me, paused ? 0 : dt); }
      this.stands?.update(at, adt);
      if (this.show && !this.stagedK) {
        this.show.beam = this.post ? 1 : 0.4;
        this.show.update(this.interp, at, adt, me, this.settings.reduceMotion, this.camera);
        const dk = this.show.dark;
        const low = (1 - (w.rules.house ?? 1)) / 0.9; // (tonight's house lights, everywhere: sim/rules.ts)
        if (this.post) { this.post.scenePass.dark = dk; this.dim(low); }
        // no post chain on the low tier: turn the house lights down while the camera is in the room instead
        else { const b = dk.box, p = cam.position; this.dim(Math.max(low, p.x > b.x && p.x < b.z && p.z > b.y && p.z < b.w ? dk.k : 0)); }
      }
    }
    this.liftActors(); // a cart that joined this frame

    // screen feedback
    const calm = this.settings.reduceMotion;
    this.flash = Math.max(0, this.flash - dt * 2.4);
    let danger = 0, sat = 1.08, blur = 0;
    if (local && cut) {
      if (local.state !== 'ko' && local.state !== 'out' && local.comp < 35) danger = (1 - local.comp / 35) * (0.5 + (calm ? 0 : 0.2 * Math.sin(time * 6)));
      if (local.state === 'ko' || local.state === 'out') sat = 0.25;
      if (!calm) blur = clamp((local.speed - 7.2) / 5.5, 0, 1) * 0.55 + (local.dodgeT > 0 ? 0.5 : 0);
    }
    this.danger += (danger - this.danger) * Math.min(1, dt * 5);
    this.sat += (sat - this.sat) * Math.min(1, dt * 4);
    this.fade += (this.fadeTarget - this.fade) * Math.min(1, dt * 5);
    // nothing is drawn while holding (holdFor): the canvas keeps its last frame
    if (!this.holding) {
      this.sizeCanvas(); // a size it was due during the hold, taken with the frame that replaces the held one
      // a view drawn without prepare() (the dev harnesses) bakes and takes the probe at its first frame, as it draws
      if (!this.prepared && !this.probed) {
        this.probed = true; this.mirror.bakeNow();
        this.captureProbe(tierRender(this.quality).post ? 2 : 1); this.rig.watch(this.store.group, this.studio.group);
      }
      { const on = cutUniforms.uCutOn.value; cutUniforms.uCutOn.value = 0; this.mirror.render(this.renderer, this.scene, cam, this.store.mirrorHide); cutUniforms.uCutOn.value = on; }
      if (this.composer && this.fxPass) {
        const u = this.fxPass.uniforms;
        u.uTime.value = time % 100; u.uBlur.value = blur; u.uDanger.value = this.danger; u.uFlash.value = this.flash * 0.35; u.uSat.value = this.sat; (u.uTint.value as THREE.Vector3).copy(this.tint); u.uFade.value = this.fade;
        u.uCA.value = calm ? 0 : 0.012;
        u.uTube.value = this.settings.tube ? 1 : 0; (u.uRes.value as THREE.Vector2).set(this.width * this.dpr, this.height * this.dpr);
        this.composer.render(dt);
      } else this.renderer.render(this.scene, cam);
      if (this.retired) { this.retired.dispose(); this.retired = null; }
      // the probe draws only the store and the studio (captureProbe hides the rest)
      if (this.issueProbe) { this.issueProbe = false; this.issuePrograms(false, [this.store.group, this.studio.group]); }
    }
    // the low tier has no post chain: the tube look falls back to a flat overlay of scanlines and soft corners
    const flat = this.settings.tube && !(this.composer && this.fxPass);
    if (flat && !this.tubeEl) {
      const e = this.tubeEl = document.createElement('div');
      e.style.cssText = 'position:absolute;inset:0;pointer-events:none;background:repeating-linear-gradient(to bottom,rgba(0,0,0,.17) 0 1px,rgba(0,0,0,0) 1px 3px),radial-gradient(ellipse at center,rgba(0,0,0,0) 62%,rgba(0,0,0,.5) 100%)';
      this.host.appendChild(e);
    }
    if (this.tubeEl) this.tubeEl.style.display = flat ? 'block' : 'none';
  }

  // ---------- ViewApi ----------
  project(x: number, y: number, z: number, out: { x: number; y: number }): boolean {
    _f.set(x, z, y).applyMatrix4(this.camera.matrixWorldInverse);
    const behind = _f.z > -0.05;
    _f.applyMatrix4(this.camera.projectionMatrix);
    out.x = (_f.x * 0.5 + 0.5) * this.width; out.y = (-_f.y * 0.5 + 0.5) * this.height;
    if (behind) { out.x = this.width - out.x; out.y = this.height - out.y; }
    return !behind;
  }

  info() { const i = this.renderer.info; return { calls: i.render.calls, tris: i.render.triangles }; }
}

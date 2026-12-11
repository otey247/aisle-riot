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
import { buildStore, StoreGfx, CEIL } from './store';
import * as MT from './materials';
import { cutUniforms } from './batch';
import { Interp } from './interp';
import { ItemsGfx } from './items';
import { ActorsGfx } from './actors';
import { FxGfx } from './fx';
import { FloorMirror } from './mirror';
import { PostChain, warmFxaa } from './post';
import { LightRig, LOOK } from './lighting';
import { tierRender } from './quality';
import { StudioGfx } from './studio';
import { Quality, atLeast, probeGpu, autoStartQuality, GpuInfo } from './quality';

export type { Quality } from './quality';
export type CamMode = 'chase' | 'orbit' | 'still';

const FxShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uBlur: { value: 0 }, uVig: { value: 0.55 }, uCA: { value: 0.012 }, uTime: { value: 0 }, uSat: { value: 1.08 },
    uDanger: { value: 0 }, uFlash: { value: 0 }, uFade: { value: 0 }, uTube: { value: 0 }, uRes: { value: new THREE.Vector2(1280, 720) },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uBlur, uVig, uCA, uTime, uSat, uDanger, uFlash, uFade, uTube; uniform vec2 uRes;
    varying vec2 vUv;
    void main(){
      vec2 uv = vUv;
      vec2 c = uv - 0.5; float r2 = dot(c, c);
      // tube picture: the glass bulges a little, so the image bows out toward the corners
      if (uTube > 0.5) { uv = 0.5 + c * (0.972 + r2 * 0.085); c = uv - 0.5; r2 = dot(c, c); }
      vec3 col;
      if (uBlur > 0.002) {
        vec3 acc = vec3(0.0);
        for (int i = 0; i < 8; i++) { float t = float(i) / 7.0; acc += texture2D(tDiffuse, uv - c * uBlur * t * r2 * 3.2).rgb; }
        col = acc / 8.0;
      } else col = texture2D(tDiffuse, uv).rgb;
      // lateral colour: a broadcast zoom shows a pixel or two at the corners, not a smear
      float ca = uCA * r2 * 0.35;
      // fringes are mixed in a compressed range, so a lamp 50x brighter than the floor does not throw a 50x fringe
      vec3 cc = col / (1.0 + col);
      float fr = texture2D(tDiffuse, uv + c * ca).r, fb = texture2D(tDiffuse, uv - c * ca).b;
      cc.r = mix(cc.r, fr / (1.0 + fr), 0.6); cc.b = mix(cc.b, fb / (1.0 + fb), 0.6);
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
      col = mix(vec3(l), col, uSat);
      // grade: cool shadows, warm highlights, a gentle shoulder
      col *= mix(vec3(0.93, 0.98, 1.08), vec3(1.05, 1.0, 0.94), smoothstep(0.05, 0.9, l));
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

const _v = new THREE.Vector3(), _f = new THREE.Vector3(), _p = new THREE.Vector3(), _q = new THREE.Vector3();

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
  private fxPass: ShaderPass | null = null;
  /** key light, the Demo Court's show lights and the store probe (gfx/lighting.ts) */
  rig: LightRig;
  map: StoreMap;
  store: StoreGfx;
  studio!: StudioGfx;
  items: ItemsGfx | null = null;
  actors: ActorsGfx | null = null;
  fx: FxGfx | null = null;
  /** Hit-stop: while true the shoppers, props and effects hold their pose; the camera, shake and studio keep running. */
  hold = false;
  private heldT = 0; // animation time lost to hit-stops, so poses resume where they froze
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
  private trauma = 0;
  private flash = 0;
  private danger = 0;
  private sat = 1.08;
  private fade = 0; fadeTarget = 0;
  private blendT = 0; private blendDur = 0;
  private fromPos = new THREE.Vector3(); private fromLook = new THREE.Vector3(); private fromFov = 72;
  private lastPos = new THREE.Vector3(42, 12, 60); private lastLook = new THREE.Vector3(42, 2, 42); private lastFov = 72;
  orbit = { x: 42, y: 42, z: 4.5, r: 30, h: 9, speed: 0.05, a: 0.6, fov: 58, collide: false };
  private orbitK = 1;
  still = { px: 42, py: 60, pz: 6, lx: 42, ly: 42, lz: 2, fov: 60 };
  idleLook = 0;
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
    r.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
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
    for (const s of this.map.solids) if (s.kind === 'outer' || s.kind === 'partition') this.hard.push({ x0: s.x0 - 0.3, y0: s.y0 - 0.3, x1: s.x1 + 0.3, y1: s.y1 + 0.3, top: s.kind === 'outer' ? 99 : 4.2 });

    // the fixtures' glow panels at their real luminance; props hung high stop casting the key's shadow
    this.rig.calibrateEmissives(this.store.group); this.rig.calibrateEmissives(this.studio.group);
    this.rig.liftHighCasters(this.store.group); this.rig.liftHighCasters(this.studio.group);

    this.setQuality(settings.quality === 'auto' ? autoStartQuality(this.gpu) : settings.quality);
    // the store lights itself (gfx/lighting.ts), with the tier's lights in place, so no material compiles twice
    this.bootProbe();
    this.resize();
  }

  /**
   * First light, behind the boot splash: a seed environment the size of the probe, then every material's program
   * issued in one go (the driver compiles them side by side instead of one at each first draw), then the store
   * probe: two passes, one on low. The probe is retaken whenever the store or the studio changes (see render()).
   */
  private bootProbe() {
    const post = tierRender(this.quality).post;
    if (this.rig.seedEnvironment(this.renderer)) this.issuePrograms(!post);
    this.captureProbe(post ? 2 : 1);
    this.rig.watch(this.store.group, this.studio.group);
  }

  /**
   * Issue the programs of every material under `roots`, lit by the scene's lights, without waiting for them: for
   * drawing into a target (the probe's passes, and the main pass on medium and up) and, with `canvas`, straight to
   * the canvas (low). The driver compiles them side by side in the background; nothing stalls unless a program is
   * used before it is ready.
   */
  private issuePrograms(canvas: boolean, roots: THREE.Object3D[] = [this.scene]) {
    const r = this.renderer, prev = r.getRenderTarget(), rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    try {
      r.setRenderTarget(rt); for (const o of roots) r.compile(o, this.camera, this.scene);
      if (canvas) { r.setRenderTarget(null); for (const o of roots) r.compile(o, this.camera, this.scene); }
    } catch { /* compiled at first draw instead */ }
    r.setRenderTarget(prev); rt.dispose();
  }

  /** Capture the store probe without the shoppers, carts and effects in it. */
  private captureProbe(passes: number) {
    const hide = [this.items?.group, this.actors?.group, this.fx?.group].filter((g): g is THREE.Group => !!g);
    if (this.rig.captureProbe(this.renderer, hide, passes)) this.mirror.setProbe(LOOK.probePos, LOOK.boxMin, LOOK.boxMax);
  }

  /** The store's look changed in a way the probe watch cannot see (it watches the store and studio groups): retake it. */
  invalidateProbe() { this.rig.invalidateProbe(this.time); }

  setQuality(q: Quality) {
    const was = tierRender(this.quality);
    this.studio.setQuality(q);
    MT.setTier(q); // env: store materials, props and packaging follow the tier
    this.quality = q;
    const t = tierRender(q);
    this.renderer.shadowMap.enabled = t.shadows;
    this.rig.setQuality(q);
    this.store.setShadows(t.shadows);
    this.mirror.enabled = t.mirror > 0;
    // the probe saw the store with the old tier's shadows and show lights: retake it on the next broadcast shot.
    // Its programs for the new light set are issued after this tier's first frame, so they are ready by then.
    if (was.shadows !== t.shadows || was.showLights !== t.showLights) { this.rig.invalidateProbe(this.time); this.issueProbe = true; }
    // the old chain's buffers go now, its materials after the new chain's first frame (end of render()): the
    // programs both chains use are then shared, and only what the tier really changes compiles
    if (this.post) { this.post.releaseTargets(); this.retired?.dispose(); this.retired = this.post; }
    this.post = null; this.composer = null; this.fxPass = null;
    this.resize();
    if (t.post && t.aa !== 'fxaa' && !this.warmAA) this.warmAA = warmFxaa(this.renderer);
  }

  private buildComposer() {
    const w = Math.max(2, Math.round(this.width * this.dpr)), h = Math.max(2, Math.round(this.height * this.dpr));
    const post = this.post = new PostChain(this.renderer, this.scene, this.camera, this.quality, w, h, FxShader);
    post.fx.uniforms.uVig.value = LOOK.vignette;
    this.composer = post.composer; this.fxPass = post.fx;
  }

  resize() {
    const w = this.host.clientWidth || window.innerWidth, h = this.host.clientHeight || window.innerHeight;
    this.width = w; this.height = h;
    const t = tierRender(this.quality);
    let dpr = Math.min(window.devicePixelRatio || 1, t.dprCap);
    if (w * h * dpr * dpr > t.maxPixels) dpr = Math.sqrt(t.maxPixels / (w * h));
    this.dpr = dpr;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    const ms = t.mirror || 0.5;
    this.mirror.setSize(Math.round(w * dpr * ms), Math.round(h * dpr * ms));
    if (t.post) {
      if (!this.post) this.buildComposer();
      else this.post.setSize(Math.round(w * dpr), Math.round(h * dpr));
    }
  }

  // ---------- match lifecycle ----------
  setWorld(w: World | null, me: number, profile: Profile) {
    if (this.items) { this.scene.remove(this.items.group); this.items.dispose(); this.items = null; }
    if (this.actors) { this.scene.remove(this.actors.group); this.actors.dispose(); this.actors = null; }
    if (this.fx) { this.scene.remove(this.fx.group); this.fx.dispose(); this.fx = null; }
    this.studio.setWorld(w, me);
    if (!w) return;
    this.interp.reset(w);
    this.items = new ItemsGfx(w, this.renderer.capabilities.getMaxAnisotropy()); this.scene.add(this.items.group);
    this.actors = new ActorsGfx(w, me, this.settings, profile); this.scene.add(this.actors.group);
    this.fx = new FxGfx(w, this.actors); this.scene.add(this.fx.group);
    this.trauma = 0; this.flash = 0; this.danger = 0; this.sat = 1.08;
  }

  event(ev: SimEvent, w: World, me: number) {
    this.actors?.event(ev, w, me);
    this.fx?.event(ev, w, this.interp, me, this);
    this.studio.event(ev, w, me);
  }

  // ---------- camera control ----------
  look(dx: number, dy: number) {
    this.camYaw = wrapAngle(this.camYaw + dx);
    this.camPitch = clamp(this.camPitch + dy, -0.42, 1.25);
    if (dx || dy) this.idleLook = 0;
  }
  shake(amount: number) { this.trauma = Math.min(1, this.trauma + amount * this.settings.shake * (this.settings.reduceMotion ? 0 : 1)); }
  hitFlash(amount: number) { if (!this.settings.reduceMotion) this.flash = Math.max(this.flash, amount); }
  setMode(m: CamMode, blend = 0) {
    if (blend > 0) { this.fromPos.copy(this.lastPos); this.fromLook.copy(this.lastLook); this.fromFov = this.lastFov; this.blendT = 0; this.blendDur = blend; } else this.blendDur = 0;
    this.mode = m;
  }
  snapBehind(yaw: number) { this.camYaw = yaw; this.camPitch = 0.15; }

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
    const speed = s.speed;
    const sprintK = clamp((speed - 5.6) / 5, 0, 1);
    this.fovK += (sprintK - this.fovK) * Math.min(1, dt * 4);
    const head = riding ? 1.1 : 1.52;
    // follow target: tight horizontally, softer vertically so vaults and stairs do not jolt
    const k = 1 - Math.exp(-dt * 22), kz = 1 - Math.exp(-dt * 9);
    if (Math.abs(this.tgt.x - p.x) + Math.abs(this.tgt.z - p.y) > 6) this.tgt.set(p.x, p.z + head, p.y);
    this.tgt.x += (p.x - this.tgt.x) * k; this.tgt.z += (p.y - this.tgt.z) * k; this.tgt.y += (p.z + head - this.tgt.y) * kz;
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
    const wantDist = (driving ? 3.7 : riding ? 4.2 : aiming ? 2.3 : 2.9) + sprintK * 0.6 + (s.state === 'ko' ? 1.4 : 0);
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
    const d = solve(Math.min(1.4, this.camPitch + this.pitchBoost));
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

    cutUniforms.uCutR.value = driving ? 1.55 : 1.2;
    // squeezed against a wall the lens widens a little, so the shopper stays a figure rather than a back
    const sq = clamp(1 - this.dist / wantDist, 0, 1);
    this.squeeze += (sq - this.squeeze) * Math.min(1, dt * 5);
    return this.settings.fov + this.fovK * 7 - (aiming ? 8 : 0) + this.squeeze * 10;
  }

  // ---------- frame ----------
  render(w: World | null, watch: number, me: number, dt: number, paused: boolean) {
    this.renderer.info.reset();
    this.time += dt;
    const time = this.time;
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
        this.orbitK += (k - this.orbitK) * Math.min(1, dt * (k < this.orbitK ? 12 : 1.5));
        k = this.orbitK;
      } else this.orbitK = 1;
      pos.set(o.x + Math.cos(o.a) * o.r * k, o.z + (o.h - o.z) * (0.35 + 0.65 * k), o.y + Math.sin(o.a) * o.r * k); look.set(o.x, o.z, o.y); fov = o.fov;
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
    cam.position.copy(pos); cam.lookAt(look);
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
    // shake
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    if (this.trauma > 0.001) {
      const tr = this.trauma * this.trauma;
      cam.rotation.x += Math.sin(time * 71.3) * 0.018 * tr; cam.rotation.y += Math.sin(time * 59.1 + 2) * 0.018 * tr; cam.rotation.z += Math.sin(time * 83.7 + 4) * 0.03 * tr;
      cam.position.y += Math.sin(time * 97) * 0.05 * tr;
    }
    cam.updateMatrixWorld();

    // cut-out towards the watched shopper
    const local = w ? w.shoppers[watch] : null;
    if (cut && local) {
      const p = this.interp.shoppers[watch];
      _v.set(p.x, p.z + 0.95, p.y).applyMatrix4(cam.matrixWorldInverse);
      cutUniforms.uCutView.value.copy(_v); cutUniforms.uCutOn.value = 1;
    } else cutUniforms.uCutOn.value = 0;

    // key light follows the action; snapped to shadow texels in light space so edges do not crawl
    this.rig.follow(cut ? this.tgt.x : look.x, cut ? this.tgt.z : look.z);
    // the store probe is retaken when the store has changed (texture sets arriving, a tier's material set) and
    // settled, on a broadcast shot where one longer frame goes unseen
    if (this.rig.probeDue(time, this.mode !== 'chase')) this.captureProbe(1);

    this.store.update(w, time, dt);
    this.studio.update(w, time, paused ? 0 : dt, cam);
    if (w) {
      const still = paused || this.hold;
      if (this.hold && !paused) this.heldT += dt;
      const at = time - this.heldT, adt = still ? 0 : dt;
      this.actors?.update(w, this.interp, at, adt, cam, me, watch);
      this.items?.update(w, this.interp, this.actors!, at);
      this.fx?.update(w, this.interp, at, adt, cam, me);
    }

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
    { const on = cutUniforms.uCutOn.value; cutUniforms.uCutOn.value = 0; this.mirror.render(this.renderer, this.scene, cam, this.store.mirrorHide); cutUniforms.uCutOn.value = on; }
    if (this.composer && this.fxPass) {
      const u = this.fxPass.uniforms;
      u.uTime.value = time % 100; u.uBlur.value = blur; u.uDanger.value = this.danger; u.uFlash.value = this.flash * 0.35; u.uSat.value = this.sat; u.uFade.value = this.fade;
      u.uCA.value = calm ? 0 : 0.012 + blur * 0.03;
      u.uTube.value = this.settings.tube ? 1 : 0; (u.uRes.value as THREE.Vector2).set(this.width * this.dpr, this.height * this.dpr);
      this.composer.render(dt);
    } else this.renderer.render(this.scene, cam);
    if (this.retired) { this.retired.dispose(); this.retired = null; }
    // the probe draws only the store and the studio (captureProbe hides the rest)
    if (this.issueProbe) { this.issueProbe = false; this.issuePrograms(false, [this.store.group, this.studio.group]); }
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

// Camera feel: everything that moves the lens on top of where the camera rig puts it. All of it runs on real
// time (it keeps moving through a hit-stop and at full speed through slow motion), all of it is scaled by the
// shake slider, and reduce motion turns all of it off.
//   trauma    squared into smooth noise shake (rotation and a little translation), decays 1.4 per second
//   kick      a spring-damped shove along the hit direction plus a roll and nod away from the blow: the lens is
//             knocked, overshoots a touch and settles in about a quarter of a second
//   fov       a punch in degrees, instant attack, decays with tau 0.16 s
//   dip       landing: the lens drops with the shopper and springs back
//   drift     a slow "camera operator" sway after a few seconds of standing still without touching the camera
//   lines     screen-edge speed lines while sprinting, tackling, dodging or boosting (medium tier and up)
// The view calls update() once a frame, adds `fov` to the lens, places the camera, then calls apply().
import * as THREE from 'three';
import type { Settings } from '../settings';

// ---- tuning ----
const SHAKE = { decay: 1.4, rot: 0.028, roll: 0.042, pos: 0.06, freq: 15 };
const KICK = { omega: 27, zeta: 0.42, rotPerMs: 0.55, max: 0.22 };
const DIP = { omega: 15, zeta: 0.55, max: 0.16 };
const FOV_TAU = 0.16, FOV_MAX = 9;
const DRIFT = { after: 3.2, ramp: 2.2, rot: 0.0055, pos: 0.022, freq: 0.23 };
const LINES_MAX = 0.24; // peak opacity of one streak

// 1D gradient noise in [-1, 1], smooth in value and slope
const grad = (i: number) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return (x - Math.floor(x)) * 2 - 1; };
function noise(t: number): number {
  const i = Math.floor(t), f = t - i, u = f * f * f * (f * (f * 6 - 15) + 10);
  const a = grad(i) * f, b = grad(i + 1) * (f - 1);
  return (a + (b - a) * u) * 2.2;
}

const _r = new THREE.Vector3(), _f = new THREE.Vector3(), _u = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4();

const LINES_VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
// radial streaks that only live near the frame edge; dashes run outward and each streak blinks on and off
const LINES_FS = `
  uniform float uK, uT, uAspect; varying vec2 vUv;
  float h(float n){ return fract(sin(n * 91.345) * 47453.5453); }
  void main(){
    vec2 e = (vUv - 0.5) * 2.0; // -1..1 across the frame: 1 at the middle of each edge
    float r = length(e);
    float edge = smoothstep(0.62, 1.12, r);
    if (edge * uK <= 0.002) discard;
    vec2 c = e * vec2(uAspect, 1.0);
    float a = atan(c.y, c.x) / 6.2831853 + 0.5;
    float n = 140.0, id = floor(a * n), fa = fract(a * n);
    float seed = h(id);
    float on = step(0.5, h(id * 1.7 + floor(uT * 8.0 + seed * 5.0)));
    float w = 0.08 + 0.18 * seed;
    float line = (1.0 - smoothstep(0.0, w, abs(fa - 0.5))) * on;
    float run = fract(r * 1.6 - uT * (2.2 + seed * 1.4) - seed);
    line *= smoothstep(0.0, 0.2, run) * (1.0 - smoothstep(0.55, 1.0, run));
    float k = line * edge * uK;
    if (k <= 0.002) discard;
    gl_FragColor = vec4(vec3(1.0), k * ${LINES_MAX.toFixed(2)});
  }`;

export class CamFeel {
  trauma = 0;
  /** FOV punch in degrees, to add to the lens this frame */
  fov = 0;
  private kp = new THREE.Vector3(); private kv = new THREE.Vector3(); // shove (render space) and its velocity
  private rp = new THREE.Vector3(); private rv = new THREE.Vector3(); // pitch, yaw, roll and their velocities
  private dp = 0; private dv = 0; // landing dip
  private drift = 0;
  private lineK = 0;
  /** speed lines overlay: lives on layer 1, which only the main camera renders (not the floor mirror, not shadows).
   *  Built by the first attach(), not at boot: three draws Math.random for every new object's uuid, and anything
   *  built before the title world's seed is drawn would move that seed (and every parity capture with it). */
  private lines: THREE.Mesh | null = null;
  private linesMat: THREE.ShaderMaterial | null = null;
  /** set by the view from the quality tier */
  linesAllowed = false;
  private primed = false; // the lines draw once, invisibly, on the first frame they are allowed: their program compiles then, not on the first sprint

  constructor(private getSettings: () => Settings) {}

  /**
   * Hook the speed-lines overlay into the scene and let `cam` (the view's main camera) see layer 1. Idempotent: the
   * view calls it every frame from its camera block, so nothing in the renderer set-up has to know about the lines.
   * Layer 1 is seen by this camera only: the floor mirror, the shadow cameras and the store probe keep layer 0.
   */
  attach(scene: THREE.Scene, cam: THREE.Camera) {
    if (!this.lines) {
      this.linesMat = new THREE.ShaderMaterial({
        uniforms: { uK: { value: 0 }, uT: { value: 0 }, uAspect: { value: 1.6 } },
        vertexShader: LINES_VS, fragmentShader: LINES_FS,
        transparent: true, depthTest: false, depthWrite: false, fog: false,
      });
      this.lines = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.linesMat);
      this.lines.frustumCulled = false; this.lines.renderOrder = 50; this.lines.visible = false;
      this.lines.layers.set(1); this.lines.matrixAutoUpdate = false;
    }
    if (this.lines.parent !== scene) scene.add(this.lines);
    cam.layers.enable(1);
  }

  /** 0 with reduce motion, else the shake slider */
  private get gain() { const s = this.getSettings(); return s.reduceMotion ? 0 : s.shake; }

  reset() {
    this.trauma = 0; this.fov = 0; this.kp.set(0, 0, 0); this.kv.set(0, 0, 0); this.rp.set(0, 0, 0); this.rv.set(0, 0, 0);
    this.dp = this.dv = 0; this.drift = 0; this.lineK = 0; if (this.lines) this.lines.visible = false;
  }

  addTrauma(a: number) { this.trauma = Math.min(1, this.trauma + a * this.gain); }
  /**
   * A shove of the lens: `dx, dz` is the hit direction in render space (unit, horizontal), `speed` the initial
   * velocity in m/s. The camera basis turns the sideways part into a roll and the depth part into a nod.
   */
  kick(dx: number, dz: number, speed: number, cam: THREE.Camera) {
    const g = this.gain; if (!g || !speed) return;
    const s = speed * g;
    this.kv.x += dx * s; this.kv.z += dz * s; this.kv.y += s * 0.18;
    cam.matrixWorld.extractBasis(_r, _u, _f); // _f is the camera's +Z: pointing back out of the lens
    const side = dx * _r.x + dz * _r.z, back = dx * _f.x + dz * _f.z;
    this.rv.z -= side * s * KICK.rotPerMs; // the top of the frame is knocked the way the blow travels
    this.rv.y -= side * s * KICK.rotPerMs * 0.25; // and the head turns with it
    this.rv.x += back * s * KICK.rotPerMs * 0.45; // driven back toward the lens: the view snaps up; from behind: a nod
  }
  /** drop with a landing: v is the fall speed in m/s */
  dip(v: number) {
    const g = this.gain; if (!g) return;
    const k = Math.max(0, v - 4.5);
    this.dv -= Math.min(2.4, k * 0.36) * g;
    this.rv.x -= Math.min(0.32, k * 0.045) * g;
  }
  /** widen (+) or tighten (-) the lens for a moment */
  punch(deg: number) {
    const g = this.gain; if (!g) return;
    const d = deg * g;
    this.fov = Math.max(-FOV_MAX, Math.min(FOV_MAX, Math.abs(d) > Math.abs(this.fov) ? d : this.fov + d * 0.35));
  }

  /**
   * Advance on real time. chase: the over-the-shoulder rig is live; idle: seconds since the last look input;
   * still: the followed shopper is standing about with nothing happening; speed: 0..1 for the speed lines.
   */
  update(dt: number, chase: boolean, idle: number, still: boolean, speed: number) {
    const g = this.gain;
    // springs, sub-stepped so a long frame cannot blow them up
    const w = KICK.omega, k = w * w, c = 2 * KICK.zeta * w;
    const dw = DIP.omega, dk = dw * dw, dc = 2 * DIP.zeta * dw;
    let left = Math.min(dt, 0.1);
    while (left > 1e-6) {
      const h = Math.min(left, 1 / 240); left -= h;
      this.kv.x += (-k * this.kp.x - c * this.kv.x) * h; this.kv.y += (-k * this.kp.y - c * this.kv.y) * h; this.kv.z += (-k * this.kp.z - c * this.kv.z) * h;
      this.kp.addScaledVector(this.kv, h);
      this.rv.x += (-k * this.rp.x - c * this.rv.x) * h; this.rv.y += (-k * this.rp.y - c * this.rv.y) * h; this.rv.z += (-k * this.rp.z - c * this.rv.z) * h;
      this.rp.addScaledVector(this.rv, h);
      this.dv += (-dk * this.dp - dc * this.dv) * h; this.dp += this.dv * h;
    }
    if (this.kp.lengthSq() > KICK.max * KICK.max) this.kp.setLength(KICK.max);
    this.dp = Math.max(-DIP.max, Math.min(DIP.max, this.dp));
    this.trauma = Math.max(0, this.trauma - dt * SHAKE.decay);
    this.fov *= Math.exp(-dt / FOV_TAU);
    if (Math.abs(this.fov) < 0.01) this.fov = 0;
    if (!g) { this.trauma = 0; this.fov = 0; this.kp.set(0, 0, 0); this.kv.set(0, 0, 0); this.rp.set(0, 0, 0); this.rv.set(0, 0, 0); this.dp = this.dv = 0; }
    // idle camera operator: eases in after a few still seconds, out at once
    const idleOn = chase && still && idle > DRIFT.after && g > 0;
    this.drift = idleOn ? Math.min(1, this.drift + dt / DRIFT.ramp) : Math.max(0, this.drift - dt * 4);
    // speed lines ease in quickly and out a little slower. They are not shake: only reduce motion turns them off
    const want = this.linesAllowed && !this.getSettings().reduceMotion && chase ? speed : 0;
    this.lineK += (want - this.lineK) * Math.min(1, dt * (want > this.lineK ? 6 : 4));
  }

  /** Put the feel on top of the camera the rig just placed (position, orientation and lens set). */
  apply(cam: THREE.PerspectiveCamera, time: number) {
    const g = this.gain;
    cam.position.add(this.kp);
    cam.position.y += this.dp;
    let px = this.rp.x, py = this.rp.y, pz = this.rp.z;
    if (this.trauma > 0.001) {
      const tr = this.trauma * this.trauma, t = time * SHAKE.freq;
      px += noise(t) * SHAKE.rot * tr; py += noise(t + 31.7) * SHAKE.rot * tr; pz += noise(t + 63.1) * SHAKE.roll * tr;
      cam.matrixWorld.extractBasis(_r, _u, _f);
      const a = noise(t * 1.2 + 97.3) * SHAKE.pos * tr, b = noise(t * 1.2 + 11.9) * SHAKE.pos * tr;
      cam.position.addScaledVector(_r, a).addScaledVector(_u, b);
    }
    if (this.drift > 0.001) {
      const e = this.drift * this.drift * (3 - 2 * this.drift) * g, t = time * DRIFT.freq;
      px += noise(t + 5.3) * DRIFT.rot * e; py += noise(t * 0.8 + 17.1) * DRIFT.rot * 1.4 * e; pz += noise(t * 0.6 + 41.9) * DRIFT.rot * 0.5 * e;
      cam.position.y += noise(t * 0.9 + 71.2) * DRIFT.pos * e;
    }
    if (px || py || pz) { _e.set(px, py, pz, 'YXZ'); _q.setFromEuler(_e); cam.quaternion.multiply(_q); }
    cam.updateMatrixWorld();

    // speed lines: a camera-locked quad just past the near plane, sized to fill the frame. They draw once, invisibly,
    // on the first frame of a tier that allows them (low never compiles their program)
    const L = this.lines, M = this.linesMat;
    if (!L || !M) return;
    const prime = !this.primed && this.linesAllowed;
    if (prime) this.primed = true;
    const on = this.lineK > 0.02 || prime;
    L.visible = on;
    if (on) {
      const d = cam.near * 1.5, hgt = 2 * d * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
      L.matrix.copy(cam.matrixWorld).multiply(_m.makeTranslation(0, 0, -d)).multiply(_m2.makeScale(hgt * cam.aspect * 1.02, hgt * 1.02, 1));
      L.matrixWorld.copy(L.matrix);
      const u = M.uniforms; u.uK.value = this.lineK; u.uT.value = time % 1000; u.uAspect.value = cam.aspect;
    }
  }

  dispose() { this.lines?.geometry.dispose(); this.linesMat?.dispose(); }
}

// The hardware of the show segments: the golden box and its winch, the prize boxes over a wanted head, glow boxes
// in a blacked-out department, the pull-cord under the rocket, the Big Jump's set (jumpset.ts), and the follow-spots that tell the whole store where to look.
import * as THREE from 'three';
import type { World } from '../../sim/world';
import { T, D } from '../../sim/defs';
import { clamp } from '../../sim/util';
import { FOOT, LIP, course } from '../../sim/bigjump';
import { Batch } from './batch';
import { CEIL } from './store';
import { softDot, DISPLAY_FONT } from './textures';
import type { Interp } from './interp';
import type { ActorsGfx } from './actors';
import { JumpSet } from './jumpset';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _a = new THREE.Vector3(), _d = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const HIDE = new THREE.Matrix4().makeScale(0, 0, 0);
const GLOWS = 12, HELD = 24, MINIS = 6;
const CORD_TOP = 5.1; // the tail of the rocket
export const GOLD = 0xffc21a, GLOW = 0x49e6ff;

/** What the post pass needs to black out one department: how dark, which room, and what still gives light in it. */
export interface DarkRoom { k: number; box: THREE.Vector4; n: number; lights: THREE.Vector4[]; }

// A wrapped present, unit cube centred on the origin: body, crossed ribbon, bow.
function present(body: THREE.ColorRepresentation, ribbon: THREE.ColorRepresentation): THREE.BufferGeometry {
  const b = new Batch(), r = 0.012;
  b.box(-0.5, -0.5, -0.5, 0.5, 0.34, 0.5, body, { bottom: true, shade: 0.92 });
  b.box(-0.54, 0.3, -0.54, 0.54, 0.5, 0.54, body, { bottom: true, shade: 0.9 });
  b.box(-0.11, -0.5 - r, -0.5 - r, 0.11, 0.34, 0.5 + r, ribbon, { shade: 0.96 }); b.box(-0.5 - r, -0.5 - r, -0.11, 0.5 + r, 0.34, 0.11, ribbon, { shade: 0.96 });
  b.box(-0.11, 0.3, -0.54 - r, 0.11, 0.5 + r, 0.54 + r, ribbon, { shade: 0.96 }); b.box(-0.54 - r, 0.3, -0.11, 0.54 + r, 0.5 + r, 0.11, ribbon, { shade: 0.96 });
  for (const sg of [-1, 1]) {
    const lp = new THREE.TorusGeometry(0.15, 0.055, 6, 12);
    b.add(lp, new THREE.Matrix4().compose(new THREE.Vector3(sg * 0.17, 0.62, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, sg * 0.5)), new THREE.Vector3(1.15, 0.8, 1.3)), ribbon); lp.dispose();
  }
  const kn = new THREE.SphereGeometry(0.075, 8, 6); b.add(kn, new THREE.Matrix4().makeTranslation(0, 0.55, 0), ribbon); kn.dispose();
  return b.geometry();
}

function pullSign(): THREE.Texture {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#0b0c0f'; g.fillRect(0, 0, 256, 128);
  g.fillStyle = '#f5c400'; g.fillRect(8, 8, 240, 112);
  g.fillStyle = '#0b0c0f'; g.font = `96px ${DISPLAY_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('PULL', 128, 69);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// A beam of light is brightest where you look through the most of it: soft at the rim, gone when it is in your face.
const BEAM_VS = `varying float vV; varying vec3 vN; varying vec3 vW;
void main() { vV = uv.y; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const BEAM_FS = `uniform vec3 uCol; uniform float uK; varying float vV; varying vec3 vN; varying vec3 vW;
void main() {
  vec3 v = cameraPosition - vW; float d = length(v); float f = abs(dot(normalize(vN), v / d));
  float a = pow(f, 2.4) * (0.16 + 0.84 * vV * vV) * smoothstep(1.2, 5.0, d) * uK;
  gl_FragColor = vec4(uCol * a, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

interface Spot { cone: THREE.Mesh; mat: THREE.ShaderMaterial; ox: number; oz: number; }

export class ShowGfx {
  group = new THREE.Group();
  dark: DarkRoom = { k: 0, box: new THREE.Vector4(), n: 0, lights: Array.from({ length: GLOWS }, () => new THREE.Vector4()) };
  private gold: THREE.Mesh; private winch: THREE.Mesh; private goldY = 0; private halo: THREE.Sprite;
  private minis: THREE.InstancedMesh;
  private glow: THREE.InstancedMesh;
  private spots: Spot[] = []; private pool: THREE.Mesh; private spotK = 0; private spotAt = new THREE.Vector3();
  private cord = new THREE.Group(); private rope: THREE.Mesh; private handle = new THREE.Group(); private hp = new THREE.Vector3(42, CORD_TOP, 42); private cordK = 0;
  private junk: { dispose(): void }[] = [];
  private jump = new JumpSet();

  constructor(private w: World, private actors: ActorsGfx) {
    this.group.add(this.jump.group);
    const keep = <X extends { dispose(): void }>(x: X) => { this.junk.push(x); return x; };
    // the golden box: polished, with enough light of its own to read in any corner of the store
    const goldGeo = keep(present(0xffc928, 0xc4122a));
    const goldMat = keep(new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.35, roughness: 0.2, envMapIntensity: 1.6 }));
    // it glows its own colours: gold stays gold and the ribbon stays red, whatever light it is standing in
    goldMat.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = vColor.rgb * 0.55;'); };
    this.gold = new THREE.Mesh(goldGeo, goldMat); this.gold.castShadow = true; this.gold.visible = false; this.group.add(this.gold);
    this.halo = new THREE.Sprite(keep(new THREE.SpriteMaterial({ map: keep(softDot()), color: 0xffcf4a, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })));
    this.halo.visible = false; this.group.add(this.halo);
    this.winch = new THREE.Mesh(keep(new THREE.CylinderGeometry(0.018, 0.018, 1, 6).translate(0, 0.5, 0)), keep(new THREE.MeshStandardMaterial({ color: 0x2a2f38, roughness: 0.5, metalness: 0.6 })));
    this.winch.visible = false; this.group.add(this.winch);
    this.minis = new THREE.InstancedMesh(goldGeo, goldMat, MINIS); this.minis.frustumCulled = false; this.minis.count = 0; this.group.add(this.minis);
    // glow boxes: unlit, so they are the brightest thing in a dark room
    this.glow = new THREE.InstancedMesh(keep(present(new THREE.Color(0.16, 1.35, 1.7), new THREE.Color(1.6, 1.9, 2.0))), keep(new THREE.MeshBasicMaterial({ vertexColors: true, fog: false })), HELD);
    this.glow.frustumCulled = false; this.glow.count = 0; this.group.add(this.glow);
    // follow-spots: two crossed cones from the roof and a pool of light where they meet
    {
      const L = CEIL - 0.4, geo = keep(new THREE.CylinderGeometry(0.12, 1.25, L, 28, 6, true).translate(0, -L / 2, 0));
      for (const [ox, oz] of [[4.2, 2.4], [-3.4, 3.4]]) {
        const mat = keep(new THREE.ShaderMaterial({ vertexShader: BEAM_VS, fragmentShader: BEAM_FS, uniforms: { uCol: { value: new THREE.Color(0xffe0a0) }, uK: { value: 0 } }, transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthWrite: false, side: THREE.DoubleSide }));
        const cone = new THREE.Mesh(geo, mat); cone.frustumCulled = false; cone.visible = false; cone.renderOrder = 4; this.group.add(cone);
        this.spots.push({ cone, mat, ox, oz });
      }
      this.pool = new THREE.Mesh(keep(new THREE.PlaneGeometry(4.6, 4.6).rotateX(-Math.PI / 2)), keep(new THREE.MeshBasicMaterial({ map: this.halo.material.map, color: 0xffd98a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2 })));
      this.pool.visible = false; this.pool.renderOrder = 3; this.group.add(this.pool);
    }
    // the cord: a fat striped rope, a ring to hang off, and a sign for the slow readers
    {
      const rb = new Batch();
      for (let i = 0; i < 16; i++) { const c = new THREE.CylinderGeometry(0.036, 0.036, 1 / 16, 8, 1, true); rb.add(c, new THREE.Matrix4().makeTranslation(0, (i + 0.5) / 16, 0), i & 1 ? 0xf5c400 : 0xf4f1e6); c.dispose(); }
      this.rope = new THREE.Mesh(keep(rb.geometry()), keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }))); this.rope.castShadow = true;
      const ring = new THREE.Mesh(keep(new THREE.TorusGeometry(0.2, 0.042, 10, 28)), keep(new THREE.MeshStandardMaterial({ color: 0xd5202c, roughness: 0.3, emissive: 0x5a0408, emissiveIntensity: 0.8 })));
      ring.position.y = -0.2; ring.castShadow = true;
      const sign = new THREE.Mesh(keep(new THREE.BoxGeometry(0.62, 0.31, 0.03)), (() => { const m = keep(new THREE.MeshStandardMaterial({ map: keep(pullSign()), roughness: 0.6 })); return m; })());
      sign.position.y = 0.42;
      this.handle.add(ring, sign);
      this.cord.add(this.rope, this.handle); this.cord.visible = false; this.group.add(this.cord);
    }
  }

  /** Beams add to the canvas after its tone curve on the low tier, where they need far less to read. */
  beam = 1;
  // Runs after the shoppers are posed, so anything carried sits in the hands of this frame, not the last one.
  update(rs: Interp, time: number, dt: number, me: number, calm: boolean, cam: THREE.Camera) {
    const w = this.w, seg = w.ms.seg, live = !!seg && seg.phase === 'live', warn = !!seg && seg.phase === 'warn';
    // ---------- golden box ----------
    const g = this.gold;
    const goldOn = !!seg && seg.kind === 'golden' && seg.phase !== 'done';
    g.visible = this.halo.visible = goldOn; this.winch.visible = false;
    if (goldOn && seg) {
      if (seg.holder >= 0) {
        this.actors.handsPos(seg.holder, _p);
        const own = seg.holder === me; // your own load rides higher and smaller, so you can still see who is coming
        // it sits past the palms, in line with the arms: straight up on the carry, out in front at the end of a slam
        const h = rs.shoppers[seg.holder];
        _d.set(_p.x - h.x, _p.y - h.z - 1.0, _p.z - h.y).normalize();
        g.position.copy(_p).addScaledVector(_d, own ? 0.36 : 0.34);
        g.quaternion.setFromUnitVectors(UP, _d).multiply(_q.setFromAxisAngle(UP, -h.yaw));
        g.scale.setScalar(own ? 0.5 : 0.62);
      } else {
        const k = seg.tokens[0];
        if (k) {
          const bob = k.rest ? 0.1 + 0.07 * Math.sin(time * 3) : 0;
          if (dt > 0) this.goldY = k.z + 0.36 + bob;
          g.position.set(k.x, this.goldY, k.y); g.rotation.set(0, time * 1.4, warn ? Math.sin(time * 1.7) * 0.05 : 0); g.scale.setScalar(0.66);
          if (warn) { this.winch.visible = true; this.winch.position.set(k.x, this.goldY + 0.3, k.y); this.winch.scale.y = Math.max(0.1, CEIL - this.goldY - 0.3); }
        }
      }
      this.halo.position.copy(g.position); this.halo.scale.setScalar(1.9 + 0.2 * Math.sin(time * 5)); (this.halo.material as THREE.SpriteMaterial).opacity = seg.holder === me ? 0.22 : 0.5;
    }
    // ---------- a bounty: the prize boxes hang over the wanted head ----------
    let n = 0;
    if (seg && seg.kind === 'bounty' && seg.phase !== 'done') {
      const p = rs.shoppers[seg.holder], grow = warn ? clamp(seg.t / 0.6, 0, 1) : 1;
      for (let i = 0; i < seg.pool && n < MINIS; i++) {
        const a = time * 1.6 + (i / Math.max(1, seg.pool)) * 6.283;
        _p.set(p.x + Math.cos(a) * 0.42, p.z + 2.55 + 0.06 * Math.sin(time * 3 + i), p.y + Math.sin(a) * 0.42); _e.set(0, -a, 0); _q.setFromEuler(_e); _s.setScalar(0.26 * grow);
        this.minis.setMatrixAt(n++, _m.compose(_p, _q, _s));
      }
    }
    this.minis.count = n; if (n) this.minis.instanceMatrix.needsUpdate = true;
    // ---------- lights out ----------
    this.updateDark(rs, time, dt, me, calm);
    // ---------- the cord ----------
    const cordOn = !!seg && seg.kind === 'cord' && seg.phase !== 'done';
    this.cordK += ((cordOn ? (warn ? clamp((seg!.t - 1.5) / 4, 0, 1) : 1) : 0) - this.cordK) * Math.min(1, dt * (cordOn ? 6 : 3.5));
    this.cord.visible = this.cordK > 0.01;
    if (this.cord.visible) {
      const pull = cordOn ? clamp(seg!.pull / T.cordHold, 0, 1) : 0;
      _p.set(42 + Math.sin(time * 1.1) * 0.05, CORD_TOP - (CORD_TOP - 1.78 + pull * 0.3) * this.cordK, 42 + Math.cos(time * 0.9) * 0.05);
      if (live && seg!.holder >= 0) { this.actors.handsPos(seg!.holder, _a); _p.set(_a.x, _a.y + 0.16, _a.z); }
      if (dt > 0) this.hp.lerp(_p, 1 - Math.exp(-dt * 16));
      this.handle.position.copy(this.hp);
      // it turns on the rope until somebody grabs it, then it faces them
      this.handle.rotation.y = live && seg!.holder >= 0 ? Math.PI / 2 - rs.shoppers[seg!.holder].yaw : time * 0.5;
      _a.set(42, CORD_TOP, 42); _d.subVectors(_a, this.hp); const L = Math.max(0.05, _d.length());
      this.rope.position.copy(this.hp); this.rope.quaternion.setFromUnitVectors(UP, _d.divideScalar(L)); this.rope.scale.set(1, L, 1);
    } else this.hp.set(42, CORD_TOP, 42);
    this.jump.update(w, seg, time, dt, calm);
    // ---------- follow-spots ----------
    let want = 0;
    if (seg && seg.phase !== 'done' && !(seg.kind === 'lights' && live)) {
      want = 1;
      let x = seg.x, y = seg.y, z = 0;
      const who = seg.kind === 'bounty' || (seg.kind === 'golden' && seg.holder >= 0) ? seg.holder : -1;
      if (seg.jump) {
        // on the ramp until somebody leaves it, then on them
        const j = seg.jump, up = (o: { fly: number; ramp: number; driver: number }) => o.fly > 0 && o.ramp === j.piece && o.driver >= 0, o = warn ? null : w.carts.find(up) ?? w.rides.find(up);
        const p = o ? rs.shoppers[o.driver] : null, q = course(j.dir, (FOOT + LIP) / 2);
        x = p ? p.x : q.x; y = p ? p.y : q.y; z = p ? p.z : 0.4; if (o && o.driver === me) want = 0.4;
      }
      if (who >= 0) { const p = rs.shoppers[who]; x = p.x; y = p.y; z = p.z; if (who === me) want = 0.4; }
      _p.set(x, z, y);
      if (this.spotK < 0.03 || this.spotAt.distanceTo(_p) > 30) this.spotAt.copy(_p); else if (dt > 0) this.spotAt.lerp(_p, 1 - Math.exp(-dt * 7));
    }
    this.spotK += (want - this.spotK) * Math.min(1, dt * 5);
    const on = this.spotK > 0.02;
    // standing in the beam yourself: it lights you up, it does not white you out
    const inside = clamp((Math.hypot(cam.position.x - this.spotAt.x, cam.position.z - this.spotAt.z) - 1.4) / 3, 0.15, 1);
    for (const s of this.spots) {
      s.cone.visible = on;
      if (!on) continue;
      _a.set(this.spotAt.x + s.ox, CEIL - 0.3, this.spotAt.z + s.oz); _d.subVectors(_a, this.spotAt); const L = _d.length();
      s.cone.position.copy(_a); s.cone.quaternion.setFromUnitVectors(UP, _d.divideScalar(L)); s.cone.scale.set(1, L / (CEIL - 0.4), 1);
      s.mat.uniforms.uK.value = 0.3 * this.spotK * inside * this.beam;
    }
    this.pool.visible = on;
    if (on) { this.pool.position.set(this.spotAt.x, w.groundAt(this.spotAt.x, this.spotAt.z, this.spotAt.y + 0.3, false) + 0.045, this.spotAt.z); (this.pool.material as THREE.MeshBasicMaterial).opacity = 0.34 * this.spotK * this.beam; }
  }

  private updateDark(rs: Interp, time: number, dt: number, me: number, calm: boolean) {
    const w = this.w, seg = w.ms.seg, dk = this.dark;
    let want = 0, snap = 0;
    if (seg && seg.kind === 'lights') {
      const x0 = (seg.dept % 3) * D, z0 = Math.floor(seg.dept / 3) * D; dk.box.set(x0, z0, x0 + D, z0 + D);
      if (seg.phase === 'live') want = 1;
      // the breaker goes: a few stutters, then nothing
      else if (seg.phase === 'warn' && seg.len - seg.t < 1.8) { const u = 1.8 - (seg.len - seg.t); want = calm ? clamp(u / 1.8, 0, 1) * 0.6 : [0.15, 0.7, 0.1, 0.8, 0.25, 0.9][Math.min(5, Math.floor(u / 0.3))]; }
      else if (seg.phase === 'done' && seg.t < 0.55 && !calm) want = [0.8, 0.2, 0.7, 0][Math.min(3, Math.floor(seg.t / 0.14))];
      if (!calm) snap = 1;
    }
    dk.k += (want - dk.k) * (snap ? Math.min(1, dt * 26) : Math.min(1, dt * 5));
    if (dk.k < 0.004) dk.k = 0;
    let n = 0, li = 0;
    const light = (x: number, y: number, z: number, i: number) => { if (li < GLOWS) dk.lights[li++].set(x, y, z, i); };
    if (seg && seg.kind === 'lights' && seg.phase !== 'warn') {
      // just enough of your own light to see your hands
      const mp = me >= 0 ? rs.shoppers[me] : null;
      if (mp) light(mp.x, mp.z + 1.1, mp.y, 0.34);
      for (const k of seg.tokens) {
        if (n >= HELD) break;
        const y = k.z + 0.24 + (k.rest ? 0.05 + 0.05 * Math.sin(time * 2.6 + k.id) : 0);
        _p.set(k.x, y, k.y); _e.set(0, time * 0.9 + k.id, 0); _q.setFromEuler(_e); _s.setScalar(0.4);
        this.glow.setMatrixAt(n++, _m.compose(_p, _q, _s)); light(k.x, y + 0.3, k.y, 1.05);
      }
      // worn like a belt: greed is easy to spot in the dark
      for (const s of w.shoppers) {
        if (s.glow <= 0) continue;
        const p = rs.shoppers[s.id];
        light(p.x, p.z + 1.3, p.y, 0.5 + 0.12 * Math.min(4, s.glow));
        for (let i = 0; i < s.glow && n < HELD; i++) {
          const a = -p.yaw + 0.6 + (i / Math.max(4, s.glow)) * 6.283;
          _p.set(p.x + Math.cos(a) * 0.4, p.z + 0.92 + 0.02 * Math.sin(time * 9 + i), p.y - Math.sin(a) * 0.4); _e.set(0, a, 0); _q.setFromEuler(_e); _s.setScalar(0.23);
          this.glow.setMatrixAt(n++, _m.compose(_p, _q, _s));
        }
      }
    }
    dk.n = li;
    for (let i = n; i < this.glow.count; i++) this.glow.setMatrixAt(i, HIDE);
    this.glow.count = n; this.glow.instanceMatrix.needsUpdate = true;
  }

  dispose() { this.jump.dispose(); for (const d of this.junk) d.dispose(); this.minis.dispose(); this.glow.dispose(); }
}

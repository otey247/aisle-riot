// Particle pools for impacts and debris. Each pool is one InstancedMesh (one draw call while anything in it is
// alive, none when it is empty), filled compactly every frame from flat arrays.
//   GlowPool      additive sprites from a four-cell atlas: soft dots, spark streaks, glints, impact flashes.
//                 Colours are HDR: past the bloom threshold on medium and up, tone-mapped to a hot white core on low.
//   RingPool      shock rings: soft-edged bands that thin as they spread, on the floor or facing the lens.
//   CardboardPool lit, tumbling chunks and flaps of corrugated board for bursting boxes.
//   litPuffMaterial  shading for the dust puffs: each soft billboard is lit like a little sphere, so dust has a
//                 bright top and a shaded underside instead of reading as a flat grey disc.
import * as THREE from 'three';

const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
const _r = new THREE.Vector3(), _u = new THREE.Vector3(), _f = new THREE.Vector3(), _d = new THREE.Vector3(), _c = new THREE.Color();
const _zero = new THREE.Matrix4().makeScale(0, 0, 0);
/**
 * The first frame a pool is in the scene it draws one empty (zero-sized) instance, so three compiles its program
 * then, with the real lights, passes and targets, and not on the first hit of the match, where it would hitch.
 * Returns the instance count to draw.
 */
function prime(mesh: THREE.InstancedMesh, n: number): number {
  if (n) return n;
  mesh.setMatrixAt(0, _zero); mesh.instanceMatrix.needsUpdate = true;
  return 1;
}

// ---------- glow atlas: 0 soft dot, 1 streak, 2 four-point glint, 3 impact burst ----------
let atlas: THREE.Texture | null = null, atlasUsers = 0;
function glowAtlas(): THREE.Texture {
  if (atlas) { atlasUsers++; return atlas; }
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const soft = (x: number, y: number, r: number, a = 1) => {
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(255,255,255,${a})`); gr.addColorStop(0.25, `rgba(255,255,255,${a * 0.6})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  };
  // 0: soft dot
  soft(64, 64, 62);
  // 1: streak, bright along its middle, soft at both ends
  g.save(); g.translate(192, 64); g.scale(1, 0.13); soft(0, 0, 62); g.restore();
  g.save(); g.translate(192, 64); g.scale(1, 0.05); soft(0, 0, 46); g.restore();
  // 2: glint, a four-point flare
  for (const [sx, sy] of [[1, 0.06], [0.06, 1]]) { g.save(); g.translate(64, 192); g.scale(sx, sy); soft(0, 0, 60); g.restore(); }
  for (const a of [Math.PI / 4, -Math.PI / 4]) { g.save(); g.translate(64, 192); g.rotate(a); g.scale(0.55, 0.04); soft(0, 0, 60, 0.7); g.restore(); }
  soft(64, 192, 16);
  // 3: impact burst, an uneven ring of spikes around a hot core
  {
    const cx = 192, cy = 192, n = 11;
    g.save(); g.translate(cx, cy);
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, 62);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.85)'); gr.addColorStop(0.75, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.beginPath();
    for (let i = 0; i < n * 2; i++) {
      const a = (i / (n * 2)) * Math.PI * 2 + 0.2, r = i % 2 ? 15 + (i * 7) % 6 : 40 + ((i * 37) % 22);
      if (i) g.lineTo(Math.cos(a) * r, Math.sin(a) * r); else g.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    g.closePath(); g.fill(); g.restore();
    soft(cx, cy, 30);
  }
  const t = new THREE.CanvasTexture(c);
  // rows as drawn: cell (i % 2, i / 2) counts from the canvas top
  t.flipY = false;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  atlas = t; atlasUsers = 1;
  return t;
}
function releaseAtlas() { if (--atlasUsers <= 0 && atlas) { atlas.dispose(); atlas = null; atlasUsers = 0; } }

const FOG_ADD = `
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      float fogF = 1.0 - exp(- fogDensity * fogDensity * vFogDepth * vFogDepth);
    #else
      float fogF = smoothstep(fogNear, fogFar, vFogDepth);
    #endif
    col *= 1.0 - fogF;
  #endif`;

export const SPARK = 1, DOT = 0, GLINT = 2, FLASH = 3;

export class GlowPool {
  mesh: THREE.InstancedMesh;
  private N: number;
  private primed = false;
  private pos: Float32Array; private vel: Float32Array; private col: Float32Array;
  private life: Float32Array; private max: Float32Array; private size: Float32Array; private rot: Float32Array; private grav: Float32Array; private drag: Float32Array;
  private pull: Float32Array;
  private kind: Uint8Array;
  private cell: THREE.InstancedBufferAttribute;
  private head = 0;
  live = 0;

  constructor(n = 320) {
    this.N = n;
    this.pos = new Float32Array(n * 3); this.vel = new Float32Array(n * 3); this.col = new Float32Array(n * 3);
    this.life = new Float32Array(n); this.max = new Float32Array(n); this.size = new Float32Array(n); this.rot = new Float32Array(n); this.grav = new Float32Array(n); this.drag = new Float32Array(n);
    this.pull = new Float32Array(n);
    this.kind = new Uint8Array(n);
    const geo = new THREE.PlaneGeometry(1, 1);
    this.cell = new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2); this.cell.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aCell', this.cell);
    const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog]);
    uniforms.map = { value: glowAtlas() };
    const mat = new THREE.ShaderMaterial({
      uniforms, fog: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `
        attribute vec2 aCell; varying vec2 vUv; varying vec3 vCol; varying float vA;
        #include <fog_pars_vertex>
        void main(){
          vUv = vec2(mod(aCell.x, 2.0), floor(aCell.x / 2.0)) * 0.5 + uv * 0.5;
          vA = aCell.y;
          #ifdef USE_INSTANCING_COLOR
            vCol = instanceColor;
          #else
            vCol = vec3(1.0);
          #endif
          vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `
        uniform sampler2D map; varying vec2 vUv; varying vec3 vCol; varying float vA;
        #include <fog_pars_fragment>
        void main(){
          float a = texture2D(map, vUv).a * vA;
          vec3 col = vCol * a;
          ${FOG_ADD}
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, n);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 6; this.mesh.count = 0; this.mesh.visible = false;
  }

  /**
   * kind: SPARK (stretched along its velocity), DOT, GLINT or FLASH (billboards). r, g, b may exceed 1 (bloom).
   * grav: m/s² pulled down; drag: per-second velocity loss. pull (billboards): metres it is drawn toward the lens,
   * keeping its place and size on screen, so a body in front of the point does not hide it. A flash always gets 0.4.
   */
  spawn(kind: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, r: number, g: number, b: number, grav = 0, drag = 0, pull = 0) {
    const i = this.head; this.head = (this.head + 1) % this.N;
    const k = i * 3;
    this.pos[k] = x; this.pos[k + 1] = y; this.pos[k + 2] = z; this.vel[k] = vx; this.vel[k + 1] = vy; this.vel[k + 2] = vz;
    this.col[k] = r; this.col[k + 1] = g; this.col[k + 2] = b;
    this.life[i] = life; this.max[i] = life; this.size[i] = size; this.rot[i] = Math.random() * 6.283; this.grav[i] = grav; this.drag[i] = drag;
    this.pull[i] = kind === FLASH ? Math.max(0.4, pull) : pull;
    this.kind[i] = kind;
  }

  /** dt moves the particles (0 while the world holds still); impact flashes age on real time, rdt */
  update(dt: number, rdt: number, cam: THREE.Camera) {
    cam.matrixWorld.extractBasis(_r, _u, _f); // _f: toward the viewer
    const cp = cam.position;
    let n = 0;
    const cellA = this.cell.array as Float32Array;
    for (let i = 0; i < this.N; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= this.kind[i] === FLASH ? rdt : dt;
      if (this.life[i] <= 0) continue;
      const k = i * 3, kind = this.kind[i], u = 1 - this.life[i] / this.max[i];
      if (dt > 0) {
        const dr = Math.exp(-this.drag[i] * dt);
        this.vel[k] *= dr; this.vel[k + 1] = this.vel[k + 1] * dr - this.grav[i] * dt; this.vel[k + 2] *= dr;
        this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt;
        if (this.pos[k + 1] < 0.02 && this.vel[k + 1] < 0) { this.pos[k + 1] = 0.02; this.vel[k + 1] *= -0.3; this.vel[k] *= 0.5; this.vel[k + 2] *= 0.5; }
      }
      let alpha = 1, sz = this.size[i];
      _p.set(this.pos[k], this.pos[k + 1], this.pos[k + 2]);
      if (kind === SPARK) {
        _d.set(this.vel[k], this.vel[k + 1], this.vel[k + 2]);
        const sp = _d.length();
        if (sp > 1e-3) _d.multiplyScalar(1 / sp); else _d.copy(_u);
        const len = sz * 2.2 + sp * 0.028;
        _s.subVectors(cp, _p).normalize();
        _u.crossVectors(_d, _s); if (_u.lengthSq() < 1e-6) _u.set(0, 1, 0); _u.normalize();
        alpha = 1 - u * u;
        const wdt = sz * (1 - 0.5 * u);
        _m.makeBasis(_d.multiplyScalar(len), _u.multiplyScalar(wdt), _s);
        _m.setPosition(_p.x - _d.x * 0.35, _p.y - _d.y * 0.35, _p.z - _d.z * 0.35);
        cam.matrixWorld.extractBasis(_r, _u, _f);
      } else {
        let a = this.rot[i];
        if (kind === FLASH) {
          const e = 1 - (1 - u) * (1 - u);
          sz *= 0.55 + 0.6 * e; alpha = Math.pow(1 - u, 1.6);
        } else if (kind === GLINT) { const s = Math.sin(u * Math.PI); sz *= s; alpha = s; a += u * 1.4; }
        else { sz *= 1 - 0.45 * u; alpha = 1 - u; }
        // drawn nearer the lens along its own sight line, scaled to match: the same place and size on screen, but in
        // front of a body at the contact point (a flash) or of the shopper the camera looks over (see fx.impacts)
        const pl = this.pull[i];
        if (pl > 0) { _s.subVectors(cp, _p); const dd = _s.length(), m = Math.min(pl, dd - 0.45); if (m > 0) { _p.addScaledVector(_s, m / dd); sz *= (dd - m) / dd; } }
        const ca = Math.cos(a) * sz, sa = Math.sin(a) * sz;
        _m.set(
          _r.x * ca + _u.x * sa, -_r.x * sa + _u.x * ca, _f.x, _p.x,
          _r.y * ca + _u.y * sa, -_r.y * sa + _u.y * ca, _f.y, _p.y,
          _r.z * ca + _u.z * sa, -_r.z * sa + _u.z * ca, _f.z, _p.z,
          0, 0, 0, 1);
      }
      this.mesh.setMatrixAt(n, _m);
      this.mesh.setColorAt(n, _c.setRGB(this.col[k], this.col[k + 1], this.col[k + 2]));
      cellA[n * 2] = kind; cellA[n * 2 + 1] = alpha;
      n++;
    }
    this.live = n;
    if (!this.primed) { this.primed = true; if (!n) { cellA[1] = 0; this.cell.needsUpdate = true; } n = prime(this.mesh, n); }
    this.mesh.count = n; this.mesh.visible = n > 0;
    if (n) { this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor!.needsUpdate = true; this.cell.needsUpdate = true; }
  }

  dispose() { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); this.mesh.dispose(); releaseAtlas(); }
}

// ---------- shock rings ----------
export class RingPool {
  mesh: THREE.InstancedMesh;
  private N: number;
  private primed = false;
  private at: Float32Array; private t: Float32Array; private life: Float32Array; private r0: Float32Array; private r1: Float32Array; private col: Float32Array; private floor: Uint8Array; private wid: Float32Array; private pull: Float32Array;
  private prm: THREE.InstancedBufferAttribute;
  private head = 0;

  constructor(n = 16) {
    this.N = n;
    this.at = new Float32Array(n * 3); this.t = new Float32Array(n).fill(9); this.life = new Float32Array(n).fill(1); this.r0 = new Float32Array(n); this.r1 = new Float32Array(n); this.col = new Float32Array(n * 3); this.floor = new Uint8Array(n); this.wid = new Float32Array(n); this.pull = new Float32Array(n);
    const geo = new THREE.PlaneGeometry(2, 2);
    this.prm = new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2); this.prm.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aRing', this.prm);
    const mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog]), fog: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: `
        attribute vec2 aRing; varying vec2 vUv; varying vec3 vCol; varying vec2 vR;
        #include <fog_pars_vertex>
        void main(){
          vUv = uv * 2.0 - 1.0; vR = aRing;
          #ifdef USE_INSTANCING_COLOR
            vCol = instanceColor;
          #else
            vCol = vec3(1.0);
          #endif
          vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `
        varying vec2 vUv; varying vec3 vCol; varying vec2 vR;
        #include <fog_pars_fragment>
        void main(){
          float r = length(vUv);
          float th = vR.y, inner = 1.0 - th;
          float band = smoothstep(inner - 0.04, inner + th * 0.45, r) * (1.0 - smoothstep(1.0 - th * 0.25, 1.0, r));
          float a = band * vR.x;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vCol, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, n);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 6; this.mesh.count = 0; this.mesh.visible = false;
  }

  /** a ring from r0 to r1 metres over `life` seconds; floor rings lie flat, the others face the lens (and can be
   *  drawn `pull` metres nearer it, same place and size on screen, like GlowPool's billboards) */
  spawn(x: number, y: number, z: number, r0: number, r1: number, life: number, col: THREE.ColorRepresentation, floor: boolean, width = 0.3, pull = 0) {
    const i = this.head; this.head = (this.head + 1) % this.N;
    this.at[i * 3] = x; this.at[i * 3 + 1] = y; this.at[i * 3 + 2] = z;
    this.t[i] = 0; this.life[i] = life; this.r0[i] = r0; this.r1[i] = r1; this.floor[i] = floor ? 1 : 0; this.wid[i] = width; this.pull[i] = floor ? 0 : pull;
    _c.set(col); this.col[i * 3] = _c.r; this.col[i * 3 + 1] = _c.g; this.col[i * 3 + 2] = _c.b;
  }

  update(dt: number, cam: THREE.Camera) {
    let n = 0;
    const pa = this.prm.array as Float32Array;
    for (let i = 0; i < this.N; i++) {
      if (this.t[i] >= this.life[i]) continue;
      this.t[i] += dt;
      if (this.t[i] >= this.life[i]) continue;
      const u = this.t[i] / this.life[i], e = 1 - Math.pow(1 - u, 3);
      let r = this.r0[i] + (this.r1[i] - this.r0[i]) * e;
      _p.set(this.at[i * 3], this.at[i * 3 + 1], this.at[i * 3 + 2]);
      const pl = this.pull[i];
      if (pl > 0) { _s.subVectors(cam.position, _p); const dd = _s.length(), m = Math.min(pl, dd - 0.45); if (m > 0) { _p.addScaledVector(_s, m / dd); r *= (dd - m) / dd; } }
      if (this.floor[i]) _q.setFromAxisAngle(_s.set(1, 0, 0), -Math.PI / 2); else _q.copy(cam.quaternion);
      _m.compose(_p, _q, _s.set(r, r, r));
      this.mesh.setMatrixAt(n, _m);
      this.mesh.setColorAt(n, _c.setRGB(this.col[i * 3], this.col[i * 3 + 1], this.col[i * 3 + 2]));
      pa[n * 2] = 0.9 * Math.pow(1 - u, 1.3); pa[n * 2 + 1] = Math.max(0.05, this.wid[i] * (1 - 0.75 * e));
      n++;
    }
    if (!this.primed) { this.primed = true; if (!n) pa[0] = 0; n = prime(this.mesh, n); }
    this.mesh.count = n; this.mesh.visible = n > 0;
    if (n) { this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor!.needsUpdate = true; this.prm.needsUpdate = true; }
  }

  dispose() { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); this.mesh.dispose(); }
}

// ---------- cardboard ----------
function kraftTex(): THREE.Texture {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#e9e4da'; g.fillRect(0, 0, 64, 64);
  // corrugation flutes and fibre speckle; the colour comes from the instance. The speckle has its own little
  // generator: drawing a texture at start-up must not move Math.random (parity captures seed it, and the match
  // seed is drawn from it later)
  let sd = 0x6b72a1;
  const rnd = () => { sd = (sd + 0x6d2b79f5) | 0; let t = Math.imul(sd ^ (sd >>> 15), 1 | sd); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (let x = 0; x < 64; x += 4) { g.fillStyle = 'rgba(90,70,40,0.10)'; g.fillRect(x, 0, 1.5, 64); }
  for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(${rnd() < 0.5 ? '80,55,25' : '255,250,235'},${0.06 + rnd() * 0.08})`; g.fillRect(rnd() * 64, rnd() * 64, 1 + rnd() * 3, 1); }
  // a torn, darker rim
  g.strokeStyle = 'rgba(70,45,20,0.35)'; g.lineWidth = 3; g.strokeRect(1.5, 1.5, 61, 61);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const KRAFT = [0xc9a26f, 0xb58a57, 0xd6b585, 0xa97f4f];

export class CardboardPool {
  mesh: THREE.InstancedMesh;
  private N: number;
  private primed = false;
  private p: Float32Array; private v: Float32Array; private ax: Float32Array; private ang: Float32Array; private w: Float32Array;
  private sz: Float32Array; private life: Float32Array; private flap: Uint8Array; private col: Float32Array;
  private head = 0;
  private tex: THREE.Texture;

  constructor(n = 72) {
    this.N = n;
    this.p = new Float32Array(n * 3); this.v = new Float32Array(n * 3); this.ax = new Float32Array(n * 3); this.ang = new Float32Array(n); this.w = new Float32Array(n);
    this.sz = new Float32Array(n * 3); this.life = new Float32Array(n); this.flap = new Uint8Array(n); this.col = new Float32Array(n * 3);
    this.tex = kraftTex();
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ map: this.tex, roughness: 0.92, metalness: 0 }), n);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false; this.mesh.count = 0; this.mesh.visible = false;
  }

  /** n pieces of board bursting from (x, y, z) render space; flaps are big and flutter, chunks are small and drop */
  burst(x: number, y: number, z: number, n: number, speed: number, flaps = 0, print: THREE.ColorRepresentation | null = null) {
    for (let j = 0; j < n + flaps; j++) {
      const i = this.head; this.head = (this.head + 1) % this.N;
      const k = i * 3, fl = j < flaps, a = Math.random() * 6.283, sp = speed * (0.35 + Math.random() * 0.65);
      this.p[k] = x + Math.cos(a) * 0.1; this.p[k + 1] = y; this.p[k + 2] = z + Math.sin(a) * 0.1;
      this.v[k] = Math.cos(a) * sp; this.v[k + 1] = 1.8 + Math.random() * speed * 0.7; this.v[k + 2] = Math.sin(a) * sp;
      _d.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      this.ax[k] = _d.x; this.ax[k + 1] = _d.y; this.ax[k + 2] = _d.z;
      this.ang[i] = Math.random() * 6.283; this.w[i] = (fl ? 5 : 9) + Math.random() * 8;
      const s = fl ? 0.2 + Math.random() * 0.12 : 0.05 + Math.random() * 0.08;
      this.sz[k] = s * (0.8 + Math.random() * 0.5); this.sz[k + 1] = fl ? 0.012 : 0.02 + Math.random() * 0.02; this.sz[k + 2] = s * (0.6 + Math.random() * 0.5);
      this.life[i] = (fl ? 2.4 : 1.7) + Math.random() * 0.8; this.flap[i] = fl ? 1 : 0;
      _c.set(print !== null && Math.random() < 0.35 ? print : KRAFT[(Math.random() * KRAFT.length) | 0]);
      this.col[k] = _c.r; this.col[k + 1] = _c.g; this.col[k + 2] = _c.b;
    }
  }

  update(dt: number) {
    let n = 0;
    for (let i = 0; i < this.N; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) continue;
      const k = i * 3, fl = this.flap[i] === 1;
      if (dt > 0) {
        const drag = Math.exp(-(fl ? 2.4 : 0.6) * dt);
        this.v[k] *= drag; this.v[k + 2] *= drag;
        this.v[k + 1] -= (fl ? 7 : 13) * dt;
        if (fl && this.v[k + 1] < -1.6) this.v[k + 1] = -1.6; // a flap sails down
        this.p[k] += this.v[k] * dt; this.p[k + 1] += this.v[k + 1] * dt; this.p[k + 2] += this.v[k + 2] * dt;
        const rest = this.sz[k + 1] * 0.5 + 0.004;
        if (this.p[k + 1] < rest) {
          this.p[k + 1] = rest;
          if (this.v[k + 1] < -1) { this.v[k + 1] *= -0.28; this.w[i] *= 0.5; } else { this.v[k + 1] = 0; this.w[i] *= Math.max(0, 1 - dt * 8); }
          this.v[k] *= Math.max(0, 1 - dt * 6); this.v[k + 2] *= Math.max(0, 1 - dt * 6);
          // settle flat: ease the tumble toward lying on the floor
          if (Math.abs(this.v[k + 1]) < 0.5) { const a = this.ang[i] % Math.PI; this.ang[i] -= a * Math.min(1, dt * 6); }
        }
        this.ang[i] += this.w[i] * dt;
      }
      const shrink = Math.min(1, this.life[i] / 0.35);
      _q.setFromAxisAngle(_d.set(this.ax[k], this.ax[k + 1], this.ax[k + 2]), this.ang[i]);
      _m.compose(_p.set(this.p[k], this.p[k + 1], this.p[k + 2]), _q, _s.set(this.sz[k] * shrink, this.sz[k + 1], this.sz[k + 2] * shrink));
      this.mesh.setMatrixAt(n, _m);
      this.mesh.setColorAt(n, _c.setRGB(this.col[k], this.col[k + 1], this.col[k + 2]));
      n++;
    }
    if (!this.primed) { this.primed = true; n = prime(this.mesh, n); }
    this.mesh.count = n; this.mesh.visible = n > 0;
    if (n) { this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor!.needsUpdate = true; }
  }

  dispose() { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); this.tex.dispose(); this.mesh.dispose(); }
}

// ---------- lit puffs ----------
/**
 * Material for the dust-puff InstancedMesh (camera-facing quads). Per-instance `aPuff` = (alpha, seed).
 * The quad is shaded as a sphere lit by the store's key light from above, with a soft ragged edge.
 */
export function litPuffMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uLight: { value: new THREE.Vector3(-0.28, 0.93, -0.2).normalize() } }]),
    fog: true, transparent: true, depthWrite: false,
    vertexShader: `
      attribute vec2 aPuff; uniform vec3 uLight; varying vec2 vUv; varying vec3 vCol; varying vec2 vP; varying vec3 vL;
      #include <fog_pars_vertex>
      void main(){
        vUv = uv * 2.0 - 1.0; vP = aPuff;
        #ifdef USE_INSTANCING_COLOR
          vCol = instanceColor;
        #else
          vCol = vec3(1.0);
        #endif
        vL = normalize((viewMatrix * vec4(uLight, 0.0)).xyz);
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      varying vec2 vUv; varying vec3 vCol; varying vec2 vP; varying vec3 vL;
      #include <fog_pars_fragment>
      void main(){
        float r2 = dot(vUv, vUv);
        if (r2 >= 1.0) discard;
        // ragged rim: a few lobes, turned by the seed
        float ang = atan(vUv.y, vUv.x) + vP.y * 6.2831;
        float rim = 1.0 - 0.16 * (0.5 + 0.5 * sin(ang * 3.0)) - 0.1 * (0.5 + 0.5 * sin(ang * 5.0 + 1.7));
        float a = 1.0 - smoothstep(rim * 0.35, rim, sqrt(r2));
        vec3 n = vec3(vUv, sqrt(1.0 - r2));
        float lit = 0.58 + 0.42 * max(dot(n, vL), 0.0) + 0.12 * n.y;
        gl_FragColor = vec4(vCol * lit, a * vP.x);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}

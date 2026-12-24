// Scene pass with screen-space ambient occlusion.
// Renders the scene into a multisampled target that keeps its depth, estimates occlusion from that depth alone
// (at half or full resolution), blurs it edge-aware, and composites the result for the post chain.
// The estimator works at two scales in one pass: alternate taps reach `contact` metres (the dark line where a
// carton meets a shelf, a wheel meets the floor, a kid stands on the court) and `radius` metres (the soft shade
// under a gondola's base deck and between stacked boxes); the two are multiplied.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { DarkRoom } from './show';

/** What an opaque kid material writes to the colour buffer's alpha (everything else writes 1): see COMP_FRAG. */
export const KID_MARK = '0.5';

const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// The tap count is a uniform, not a constant: medium, high and ultra then share one AO program, so a tier change
// compiles nothing here (the loop's bound is uniform across the frame, so the break costs nothing measurable).
const MAX_TAPS = 16;
const AO_FRAG = `
  uniform sampler2D tDepth; uniform mat4 uProjInv; uniform vec2 uTexel; uniform float uRadius, uContact, uIntensity, uProjScale, uAspectInv, uFar, uThick, uVertMin; uniform vec3 uUpV; uniform int uTaps;
  varying vec2 vUv;
  // (a depth texel is read, and placed, at its own centre)
  vec3 viewPos(vec2 uv){ uv = (floor(uv / uTexel) + 0.5) * uTexel; float d = texture2D(tDepth, uv).x; vec4 c = uProjInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); return c.xyz / c.w; }
  void main(){
    // At half resolution a pixel's centre is the corner between four depth texels: which of them a lookup there gets
    // is down to rounding, and where the rows above and below round differently the normal is wrong (it showed as a
    // band of dark lines across the floor). So start from the centre of one of the four, always the same one.
    vec2 at = (floor(vUv / uTexel + 0.25) + 0.5) * uTexel;
    float d0 = texture2D(tDepth, at).x;
    if (d0 >= 0.99995) { gl_FragColor = vec4(1.0, 1.0, 0.0, 1.0); return; }
    vec3 P = viewPos(at);
    // normal from the nearer depth neighbour on each axis, so silhouettes do not smear
    vec3 Pr = viewPos(at + vec2(uTexel.x, 0.0)), Pl = viewPos(at - vec2(uTexel.x, 0.0));
    vec3 Pu = viewPos(at + vec2(0.0, uTexel.y)), Pd = viewPos(at - vec2(0.0, uTexel.y));
    vec3 dx = abs(Pr.z - P.z) < abs(P.z - Pl.z) ? Pr - P : P - Pl;
    vec3 dy = abs(Pu.z - P.z) < abs(P.z - Pd.z) ? Pu - P : P - Pd;
    vec3 nrm = normalize(cross(dx, dy));
    float z = max(0.05, -P.z);
    float radL = min(uRadius * uProjScale / z, 0.11), radS = min(uContact * uProjScale / z, 0.05);
    float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float biasL = 0.012 + 0.0022 * z, biasS = 0.004 + 0.0009 * z;
    float r2L = uRadius * uRadius, r2S = uContact * uContact, sumL = 0.0, sumS = 0.0;
    float pairs = float(max(1, uTaps / 2));
    for (int i = 0; i < ${MAX_TAPS}; i++) {
      if (i >= uTaps) break;
      bool near = (i - (i / 2) * 2) == 1;
      float a = (float(i / 2) + 0.5) / pairs;
      float ang = a * 6.2831853 * 3.0 + noise * 6.2831853 + (near ? 2.4 : 0.0);
      float rad = near ? radS : radL, r2 = near ? r2S : r2L, bias = near ? biasS : biasL;
      vec2 o = vec2(cos(ang) * uAspectInv, sin(ang)) * a * rad;
      vec3 v = viewPos(at + o) - P;
      float vv = dot(v, v), vn = dot(v, nrm);
      float f = max(r2 - vv, 0.0) / r2;
      // f^3 falloff, cosine-weighted; scaled by the reach so the two scales are comparable
      float c = f * f * f * max((vn - bias) / (vv + 0.06 * r2), 0.0) * sqrt(r2);
      // the broad term counts an occluder only as deep as things in a store are: a contestant (or a cart) a metre in
      // front of a wall shades the wall at its feet, not in a halo around its silhouette
      if (near) sumS += c; else sumL += c * (1.0 - smoothstep(uThick, 2.0 * uThick + 1e-3, v.z));
    }
    float k = uIntensity * 10.0 / float(max(1, uTaps));
    // a side face keeps at least uVertMin of its light from the broad term: what crowds a kick plate or a deck's
    // underside is mostly the lit floor, whose bounce the probe's lower half already holds (the contact term is kept)
    float aoL = max(max(0.0, 1.0 - sumL * k), uVertMin * (1.0 - abs(dot(nrm, uUpV))));
    float ao = aoL * max(0.0, 1.0 - sumS * k);
    // the estimate gets noisy where a pixel covers a lot of ground: fade it out with distance
    ao = mix(ao, 1.0, smoothstep(45.0, 80.0, z));
    gl_FragColor = vec4(ao, -P.z / uFar, 0.0, 1.0);
  }`;

const BLUR_FRAG = `
  uniform sampler2D tAo; uniform vec2 uDir;
  varying vec2 vUv;
  void main(){
    vec2 c = texture2D(tAo, vUv).rg;
    float sum = c.r * 0.227, wsum = 0.227;
    for (int i = 1; i <= 4; i++) {
      float g = i == 1 ? 0.194 : i == 2 ? 0.121 : i == 3 ? 0.054 : 0.016;
      for (int s = -1; s <= 1; s += 2) {
        vec2 t = texture2D(tAo, vUv + uDir * float(i * s)).rg;
        float w = g / (1.0 + abs(t.g - c.g) / max(c.g, 1e-4) * 60.0);
        sum += t.r * w; wsum += w;
      }
    }
    gl_FragColor = vec4(sum / wsum, c.g, 0.0, 1.0);
  }`;

const COMP_FRAG = `
  uniform sampler2D tColor, tAo, tDepth; uniform mat4 uProjInv, uCamWorld; uniform vec2 uAoRes; uniform float uFar, uStrength, uKidKeep, uDark; uniform vec3 uTint;
  uniform vec4 uDarkBox, uGlow[12]; uniform int uGlowN;
  varying vec2 vUv;
  void main(){
    vec4 col = texture2D(tColor, vUv);
    #ifdef USE_AO
      float d = texture2D(tDepth, vUv).x;
      vec4 c = uProjInv * vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
      float z = -(c.z / c.w) / uFar;
      // depth-aware upsample from the AO buffer
      vec2 f = vUv * uAoRes - 0.5, base = (floor(f) + 0.5) / uAoRes, fr = fract(f);
      float sum = 0.0, wsum = 0.0;
      for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) {
        vec2 t = texture2D(tAo, base + vec2(float(i), float(j)) / uAoRes).rg;
        float wb = (i == 0 ? 1.0 - fr.x : fr.x) * (j == 0 ? 1.0 - fr.y : fr.y);
        float w = (wb + 0.01) / (1.0 + abs(t.g - z) / max(z, 1e-4) * 80.0);
        sum += t.r * w; wsum += w;
      }
      float ao = mix(1.0, sum / wsum, uStrength);
      // light sources do not occlude themselves: lamp lenses and lit panels keep their edges
      float l = dot(col.rgb, vec3(0.2126, 0.7152, 0.0722));
      ao = mix(ao, 1.0, smoothstep(2.5, 8.0, l));
      // a contestant's body and clothes mark their pixels (alpha ${KID_MARK}, gfx/kids/look.ts) and keep only uKidKeep
      // of the occlusion: the crease where two legs meet, or a seat meets the legs, is not drawn as a dark line.
      // The floor under a kid is not a kid's pixel: the contact shade at the feet stays
      float kid = clamp((1.0 - col.a) / (1.0 - ${KID_MARK}), 0.0, 1.0);
      ao = mix(ao, 1.0, kid * (1.0 - uKidKeep));
      col.rgb *= mix(uTint, vec3(1.0), ao);
      #ifdef DEBUG_AO
        col.rgb = vec3(ao);
      #endif
      #ifdef DEBUG_KID
        col.rgb = vec3(kid);
      #endif
    #endif
    // one department with the breaker pulled: everything in the room falls to a blue murk except what stands near a light
    if (uDark > 0.0) {
      vec4 dp = uProjInv * vec4(vUv * 2.0 - 1.0, texture2D(tDepth, vUv).x * 2.0 - 1.0, 1.0);
      vec3 wp = (uCamWorld * vec4(dp.xyz / dp.w, 1.0)).xyz;
      float inside = min(min(wp.x - uDarkBox.x, uDarkBox.z - wp.x), min(wp.z - uDarkBox.y, uDarkBox.w - wp.z));
      float k = uDark * smoothstep(0.12, 0.46, inside);
      if (k > 0.0) {
        float g = 0.0;
        for (int i = 0; i < 12; i++) { if (i >= uGlowN) break; vec3 v = wp - uGlow[i].xyz; float d2 = dot(v, v); g += uGlow[i].w / (1.0 + d2 * (1.1 + 0.12 * d2)); }
        vec3 lit = vec3(0.016, 0.022, 0.042) + vec3(0.36, 0.8, 0.92) * g;
        // the lamps in the room are off too: their lenses are thousands of times brighter than anything they light
        col.rgb = mix(col.rgb, min(col.rgb, vec3(1.1)), k) * mix(vec3(1.0), min(lit, vec3(1.1)), k);
      }
    }
    gl_FragColor = vec4(col.rgb, 1.0);
  }`;

export class ScenePass extends Pass {
  private rt: THREE.WebGLRenderTarget;
  private aoA: THREE.WebGLRenderTarget | null = null;
  private aoB: THREE.WebGLRenderTarget | null = null;
  private aoMat: THREE.ShaderMaterial | null = null;
  private blurMat: THREE.ShaderMaterial | null = null;
  private compMat: THREE.ShaderMaterial;
  private fsq = new FullScreenQuad();
  /** set while a department has its lights out */
  dark: DarkRoom | null = null;
  /**
   * Keeps the kid mark (the colour buffer's alpha) through the blended part of the frame. A light beam, a glow or a
   * ring drawn over a kid adds its own alpha to the buffer's and the mark is gone, so the first thing in the
   * transparent list is this empty mesh, and what it does before it is drawn is switch alpha writes off for the rest
   * of this pass's own scene render (not a mirror's or a probe's: those go to other targets). render() switches
   * them back on.
   */
  private alphaGuard: THREE.Mesh;
  private guarding = false;
  /** world-space reach of the broad occlusion, metres */
  radius = 1.3;
  /** world-space reach of the contact occlusion, metres */
  contact = 0.28;
  // with the fixture light (lighting.ts) the open floor and the stock facing the aisle keep their light, and what
  // the AO darkens is what a sky of lamps cannot reach: shelf undersides, cubbies, the toe of every fixture
  intensity = 0.8;
  /** how deep an occluder of the broad term is taken to be, metres (view depth in front of the shaded point) */
  thickness = 0.45;
  /**
   * the least light the broad term leaves a vertical face (scaled down to 0 as the face turns up or down): at 0 the
   * kick plates and the backs of the cubbies went to black (pixels at or under 6/255: shelf view 3.1%, studio 0.47%
   * on high; 1.2% and 0.20% at 0.5, where the old even light had 3.0% and 0.10%)
   */
  vertMin = 0.5;
  strength = 0.95;
  /** how much of the occlusion a contestant's own body and clothes keep (0 none, 1 all of it) */
  kidKeep = 0.2;

  /** `aoScale`: the AO buffer's size relative to the frame (0.5 or 1). */
  constructor(private scene: THREE.Scene, private camera: THREE.PerspectiveCamera, w: number, h: number, msaa: number, private taps: number, private aoScale = 0.5) {
    super();
    this.needsSwap = true;
    this.rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: msaa });
    this.rt.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    this.rt.depthTexture.minFilter = this.rt.depthTexture.magFilter = THREE.NearestFilter;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3)); // one triangle of no size
    const guard = this.alphaGuard = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthTest: false, depthWrite: false }));
    guard.name = 'ao-alpha-guard'; guard.frustumCulled = false; guard.renderOrder = -1e9; guard.castShadow = guard.receiveShadow = false;
    guard.onBeforeRender = (r) => {
      if (this.guarding || r.getRenderTarget() !== this.rt) return;
      this.guarding = true;
      r.getContext().colorMask(true, true, true, false);
      r.state.buffers.color.setLocked(true);
    };
    scene.add(guard);
    const ao = taps > 0;
    this.compMat = new THREE.ShaderMaterial({
      defines: ao ? { USE_AO: 1 } : {},
      // occlusion darkens toward a neutral, slightly cool shade: what is left in a crevice is sky- and floor-bounce
      uniforms: { tColor: { value: this.rt.texture }, tAo: { value: null }, tDepth: { value: this.rt.depthTexture }, uProjInv: { value: new THREE.Matrix4() }, uAoRes: { value: new THREE.Vector2(1, 1) }, uCamWorld: { value: new THREE.Matrix4() }, uDark: { value: 0 }, uDarkBox: { value: new THREE.Vector4() }, uGlow: { value: Array.from({ length: 12 }, () => new THREE.Vector4()) }, uGlowN: { value: 0 }, uFar: { value: 1 }, uKidKeep: { value: 0.2 }, uStrength: { value: 1 }, uTint: { value: new THREE.Color(0.1, 0.105, 0.12) } },
      vertexShader: VERT, fragmentShader: COMP_FRAG, depthTest: false, depthWrite: false,
    });
    if (ao) {
      const [aw, ah] = this.aoSize(w, h);
      const mk = () => new THREE.WebGLRenderTarget(aw, ah, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
      this.aoA = mk(); this.aoB = mk();
      this.aoMat = new THREE.ShaderMaterial({
        uniforms: { tDepth: { value: this.rt.depthTexture }, uProjInv: { value: new THREE.Matrix4() }, uTexel: { value: new THREE.Vector2() }, uRadius: { value: 1 }, uContact: { value: 0.3 }, uIntensity: { value: 1 }, uThick: { value: 0.45 }, uVertMin: { value: 0 }, uUpV: { value: new THREE.Vector3(0, 1, 0) }, uProjScale: { value: 1 }, uAspectInv: { value: 1 }, uFar: { value: 1 }, uTaps: { value: Math.min(taps, MAX_TAPS) } },
        vertexShader: VERT, fragmentShader: AO_FRAG, depthTest: false, depthWrite: false,
      });
      this.blurMat = new THREE.ShaderMaterial({ uniforms: { tAo: { value: null }, uDir: { value: new THREE.Vector2() } }, vertexShader: VERT, fragmentShader: BLUR_FRAG, depthTest: false, depthWrite: false });
    }
  }

  private aoSize(w: number, h: number): [number, number] {
    return this.aoScale >= 1 ? [w, h] : [Math.max(2, w >> 1), Math.max(2, h >> 1)];
  }

  setSize(w: number, h: number) {
    this.rt.setSize(w, h);
    const [aw, ah] = this.aoSize(w, h);
    this.aoA?.setSize(aw, ah); this.aoB?.setSize(aw, ah);
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget) {
    const cam = this.camera;
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(this.scene, cam);
    if (this.guarding) {
      // alpha writes back on, and three's own record of the mask made to agree with the context again
      const cb = renderer.state.buffers.color;
      this.guarding = false;
      cb.setLocked(false); cb.setMask(false); cb.setMask(true);
    }
    const cu = this.compMat.uniforms;
    if (this.aoMat && this.blurMat && this.aoA && this.aoB) {
      const u = this.aoMat.uniforms;
      u.uProjInv.value.copy(cam.projectionMatrixInverse);
      u.uTexel.value.set(1 / this.rt.width, 1 / this.rt.height);
      u.uRadius.value = this.radius; u.uContact.value = this.contact; u.uIntensity.value = this.intensity; u.uThick.value = this.thickness;
      u.uVertMin.value = this.vertMin; u.uUpV.value.set(0, 1, 0).transformDirection(cam.matrixWorldInverse);
      u.uProjScale.value = 0.5 * cam.projectionMatrix.elements[5];
      u.uAspectInv.value = this.rt.height / this.rt.width;
      u.uFar.value = cam.far;
      this.fsq.material = this.aoMat;
      renderer.setRenderTarget(this.aoA); this.fsq.render(renderer);
      const b = this.blurMat.uniforms;
      this.fsq.material = this.blurMat;
      b.tAo.value = this.aoA.texture; b.uDir.value.set(1 / this.aoA.width, 0);
      renderer.setRenderTarget(this.aoB); this.fsq.render(renderer);
      b.tAo.value = this.aoB.texture; b.uDir.value.set(0, 1 / this.aoA.height);
      renderer.setRenderTarget(this.aoA); this.fsq.render(renderer);
      cu.tAo.value = this.aoA.texture; cu.uAoRes.value.set(this.aoA.width, this.aoA.height);
      cu.uProjInv.value.copy(cam.projectionMatrixInverse); cu.uFar.value = cam.far; cu.uStrength.value = this.strength; cu.uKidKeep.value = this.kidKeep;
    }
    const dk = this.dark;
    cu.uDark.value = dk ? dk.k : 0;
    if (dk && dk.k > 0) { cu.uProjInv.value.copy(cam.projectionMatrixInverse); cu.uCamWorld.value.copy(cam.matrixWorld); cu.uDarkBox.value.copy(dk.box); cu.uGlow.value = dk.lights; cu.uGlowN.value = dk.n; }
    this.fsq.material = this.compMat;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.fsq.render(renderer);
  }

  /** Frees the GPU buffers now; the materials (whose programs a replacement pass may share) go with dispose(). */
  releaseTargets() { this.alphaGuard.removeFromParent(); this.rt.depthTexture?.dispose(); this.rt.dispose(); this.aoA?.dispose(); this.aoB?.dispose(); }

  dispose() {
    this.alphaGuard.removeFromParent(); this.alphaGuard.geometry.dispose(); (this.alphaGuard.material as THREE.Material).dispose();
    this.rt.depthTexture?.dispose(); this.rt.dispose(); this.aoA?.dispose(); this.aoB?.dispose();
    this.aoMat?.dispose(); this.blurMat?.dispose(); this.compMat.dispose(); this.fsq.dispose();
  }
}

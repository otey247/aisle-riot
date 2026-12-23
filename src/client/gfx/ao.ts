// Scene pass with screen-space ambient occlusion.
// Renders the scene into a multisampled target that keeps its depth, estimates occlusion at half
// resolution from that depth alone, blurs it edge-aware, and composites the result for the post chain.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { DarkRoom } from './show';

const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const AO_FRAG = (n: number) => `
  uniform sampler2D tDepth; uniform mat4 uProjInv; uniform vec2 uTexel; uniform float uRadius, uIntensity, uProjScale, uAspectInv, uFar;
  varying vec2 vUv;
  vec3 viewPos(vec2 uv){ float d = texture2D(tDepth, uv).x; vec4 c = uProjInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); return c.xyz / c.w; }
  void main(){
    float d0 = texture2D(tDepth, vUv).x;
    if (d0 >= 0.99995) { gl_FragColor = vec4(1.0, 1.0, 0.0, 1.0); return; }
    vec3 P = viewPos(vUv);
    // normal from the nearer depth neighbour on each axis, so silhouettes do not smear
    vec3 Pr = viewPos(vUv + vec2(uTexel.x, 0.0)), Pl = viewPos(vUv - vec2(uTexel.x, 0.0));
    vec3 Pu = viewPos(vUv + vec2(0.0, uTexel.y)), Pd = viewPos(vUv - vec2(0.0, uTexel.y));
    vec3 dx = abs(Pr.z - P.z) < abs(P.z - Pl.z) ? Pr - P : P - Pl;
    vec3 dy = abs(Pu.z - P.z) < abs(P.z - Pd.z) ? Pu - P : P - Pd;
    vec3 nrm = normalize(cross(dx, dy));
    float rad = min(uRadius * uProjScale / max(0.05, -P.z), 0.11);
    float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float bias = 0.012 + 0.0022 * -P.z;
    float r2 = uRadius * uRadius, sum = 0.0;
    for (int i = 0; i < ${n}; i++) {
      float a = (float(i) + 0.5) / ${n}.0;
      float ang = a * 6.2831853 * 3.0 + noise * 6.2831853;
      vec2 o = vec2(cos(ang) * uAspectInv, sin(ang)) * a * rad;
      vec3 v = viewPos(vUv + o) - P;
      float vv = dot(v, v), vn = dot(v, nrm);
      float f = max(r2 - vv, 0.0);
      sum += f * f * f * max((vn - bias) / (vv + 0.012), 0.0);
    }
    float ao = max(0.0, 1.0 - sum * uIntensity * 5.0 / (r2 * r2 * r2 * ${n}.0));
    // the estimate gets noisy where a pixel covers a lot of ground: fade it out with distance
    ao = mix(ao, 1.0, smoothstep(45.0, 80.0, -P.z));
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
  uniform sampler2D tColor, tAo, tDepth; uniform mat4 uProjInv, uCamWorld; uniform vec2 uAoRes; uniform float uFar, uStrength, uDark; uniform vec3 uTint;
  uniform vec4 uDarkBox, uGlow[12]; uniform int uGlowN;
  varying vec2 vUv;
  void main(){
    vec4 col = texture2D(tColor, vUv);
    #ifdef USE_AO
      float d = texture2D(tDepth, vUv).x;
      vec4 c = uProjInv * vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
      float z = -(c.z / c.w) / uFar;
      // depth-aware upsample from the half-resolution estimate
      vec2 f = vUv * uAoRes - 0.5, base = (floor(f) + 0.5) / uAoRes, fr = fract(f);
      float sum = 0.0, wsum = 0.0;
      for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) {
        vec2 t = texture2D(tAo, base + vec2(float(i), float(j)) / uAoRes).rg;
        float wb = (i == 0 ? 1.0 - fr.x : fr.x) * (j == 0 ? 1.0 - fr.y : fr.y);
        float w = (wb + 0.01) / (1.0 + abs(t.g - z) / max(z, 1e-4) * 80.0);
        sum += t.r * w; wsum += w;
      }
      float ao = mix(1.0, sum / wsum, uStrength);
      col.rgb *= mix(uTint, vec3(1.0), ao);
      #ifdef DEBUG_AO
        col.rgb = vec3(ao);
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
        for (int i = 0; i < 12; i++) { if (i >= uGlowN) break; vec3 v = wp - uGlow[i].xyz; g += uGlow[i].w / (1.0 + dot(v, v) * 0.5); }
        vec3 lit = vec3(0.034, 0.046, 0.082) + vec3(0.42, 0.92, 1.0) * g;
        col.rgb *= mix(vec3(1.0), min(lit, vec3(1.25)), k);
      }
    }
    gl_FragColor = col;
  }`;

export class ScenePass extends Pass {
  private rt: THREE.WebGLRenderTarget;
  private aoA: THREE.WebGLRenderTarget | null = null;
  private aoB: THREE.WebGLRenderTarget | null = null;
  private aoMat: THREE.ShaderMaterial | null = null;
  private blurMat: THREE.ShaderMaterial | null = null;
  private compMat: THREE.ShaderMaterial;
  private fsq = new FullScreenQuad();
  /** world-space reach of the occlusion, metres */
  radius = 0.85;
  intensity = 0.72;
  strength = 0.92;
  /** set while a department has its lights out */
  dark: DarkRoom | null = null;

  constructor(private scene: THREE.Scene, private camera: THREE.PerspectiveCamera, w: number, h: number, msaa: number, private taps: number) {
    super();
    this.needsSwap = true;
    this.rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: msaa });
    this.rt.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    this.rt.depthTexture.minFilter = this.rt.depthTexture.magFilter = THREE.NearestFilter;
    const ao = taps > 0;
    this.compMat = new THREE.ShaderMaterial({
      defines: ao ? { USE_AO: 1 } : {},
      uniforms: { tColor: { value: this.rt.texture }, tAo: { value: null }, tDepth: { value: this.rt.depthTexture }, uProjInv: { value: new THREE.Matrix4() }, uAoRes: { value: new THREE.Vector2(1, 1) }, uCamWorld: { value: new THREE.Matrix4() }, uDark: { value: 0 }, uDarkBox: { value: new THREE.Vector4() }, uGlow: { value: Array.from({ length: 12 }, () => new THREE.Vector4()) }, uGlowN: { value: 0 }, uFar: { value: 1 }, uStrength: { value: 1 }, uTint: { value: new THREE.Color(0.16, 0.18, 0.28) } },
      vertexShader: VERT, fragmentShader: COMP_FRAG, depthTest: false, depthWrite: false,
    });
    if (ao) {
      const hw = Math.max(2, w >> 1), hh = Math.max(2, h >> 1);
      const mk = () => new THREE.WebGLRenderTarget(hw, hh, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
      this.aoA = mk(); this.aoB = mk();
      this.aoMat = new THREE.ShaderMaterial({
        uniforms: { tDepth: { value: this.rt.depthTexture }, uProjInv: { value: new THREE.Matrix4() }, uTexel: { value: new THREE.Vector2() }, uRadius: { value: 1 }, uIntensity: { value: 1 }, uProjScale: { value: 1 }, uAspectInv: { value: 1 }, uFar: { value: 1 } },
        vertexShader: VERT, fragmentShader: AO_FRAG(taps), depthTest: false, depthWrite: false,
      });
      this.blurMat = new THREE.ShaderMaterial({ uniforms: { tAo: { value: null }, uDir: { value: new THREE.Vector2() } }, vertexShader: VERT, fragmentShader: BLUR_FRAG, depthTest: false, depthWrite: false });
    }
  }

  setSize(w: number, h: number) {
    this.rt.setSize(w, h);
    const hw = Math.max(2, w >> 1), hh = Math.max(2, h >> 1);
    this.aoA?.setSize(hw, hh); this.aoB?.setSize(hw, hh);
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget) {
    const cam = this.camera;
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(this.scene, cam);
    const cu = this.compMat.uniforms;
    if (this.aoMat && this.blurMat && this.aoA && this.aoB) {
      const u = this.aoMat.uniforms;
      u.uProjInv.value.copy(cam.projectionMatrixInverse);
      u.uTexel.value.set(1 / this.rt.width, 1 / this.rt.height);
      u.uRadius.value = this.radius; u.uIntensity.value = this.intensity;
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
      cu.uProjInv.value.copy(cam.projectionMatrixInverse); cu.uFar.value = cam.far; cu.uStrength.value = this.strength;
    }
    const dk = this.dark;
    cu.uDark.value = dk ? dk.k : 0;
    if (dk && dk.k > 0) { cu.uProjInv.value.copy(cam.projectionMatrixInverse); cu.uCamWorld.value.copy(cam.matrixWorld); cu.uDarkBox.value.copy(dk.box); cu.uGlow.value = dk.lights; cu.uGlowN.value = dk.n; }
    this.fsq.material = this.compMat;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.fsq.render(renderer);
  }

  dispose() {
    this.rt.depthTexture?.dispose(); this.rt.dispose(); this.aoA?.dispose(); this.aoB?.dispose();
    this.aoMat?.dispose(); this.blurMat?.dispose(); this.compMat.dispose(); this.fsq.dispose();
  }
}

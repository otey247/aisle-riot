// The post chain for medium and up (low draws straight to the canvas):
//   scene + AO (ScenePass, MSAA)  ->  bloom  ->  screen feedback and grade (view.ts FxShader)
//   ->  tone mapping + sRGB (OutputPass)  ->  FXAA (medium; on the display image, where its edge threshold means
//   what it says)
// High and ultra rely on 4x MSAA alone: a post AA pass there cost three passes and ~75 KiB of bundled lookup
// textures for edges MSAA already resolves.
// Bloom is the camera's veiling glare, not a glow filter: only what is brighter than a white card under the
// store's light (the lamp lenses, the skylights, hot reflections of them) spreads, and only a little.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import type { Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js';
import { ScenePass } from './ao';
import { Quality, tierRender } from './quality';

/**
 * strength: share of the light that spreads; radius: 0 keeps the glare tight round the source, 1 spreads it over
 * the frame; threshold: scene-linear luminance (1 = a white card under the floor's light) where glare starts;
 * cap: brightest luminance the glare sees, so a 15 000 cd/m2 lamp lens glows like a hot highlight, not a flare.
 */
export const BLOOM = { strength: 0.06, radius: 0.15, threshold: 1.6, cap: 24 };

export class PostChain {
  composer: EffectComposer;
  scenePass: ScenePass;
  bloom: UnrealBloomPass;
  fx: ShaderPass;
  private passes: Pass[] = [];

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, q: Quality, w: number, h: number, fxShader: object) {
    const t = tierRender(q);
    const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false });
    const c = this.composer = new EffectComposer(renderer, rt);
    c.setPixelRatio(1); c.setSize(w, h);
    const add = <P extends Pass>(p: P): P => { c.addPass(p); this.passes.push(p); return p; };
    this.scenePass = add(new ScenePass(scene, camera, w, h, t.msaa, t.aoTaps, t.aoScale));
    this.bloom = add(new UnrealBloomPass(new THREE.Vector2(w / 2, h / 2), BLOOM.strength, BLOOM.radius, BLOOM.threshold));
    const hp = this.bloom.materialHighPassFilter;
    const at = 'float v = luminance( texel.xyz );';
    if (hp.fragmentShader.includes(at)) {
      hp.fragmentShader = hp.fragmentShader.replace(at, `texel.rgb *= min( 1.0, ${BLOOM.cap.toFixed(1)} / max( luminance( texel.rgb ), 1e-4 ) );\n${at}`);
      hp.needsUpdate = true;
    }
    this.fx = add(new ShaderPass(fxShader));
    add(new OutputPass());
    if (t.aa === 'fxaa') add(new FXAAPass());
  }

  setSize(w: number, h: number) { this.composer.setSize(w, h); }

  /**
   * Frees the chain's buffers now and keeps its materials until dispose(). A chain built to replace this one (a
   * tier change) then shares every program both use (bloom, grade, output, AO composite) at its first frame,
   * instead of compiling each again once this one's materials have released them.
   */
  releaseTargets() {
    this.scenePass.releaseTargets();
    const b = this.bloom;
    for (const t of [...b.renderTargetsHorizontal, ...b.renderTargetsVertical, b.renderTargetBright]) t.dispose();
    this.composer.renderTarget1.dispose(); this.composer.renderTarget2.dispose();
  }

  // the composer frees only its own buffers and copy pass; every pass added here is freed with it
  dispose() { for (const p of this.passes) p.dispose(); this.composer.dispose(); }
}

/**
 * The frame-rate watchdog steps high down to medium, whose chain adds the one program high and ultra lack: FXAA.
 * Start its compile now, in the background (compile() issues it without waiting; a draw would wait), so the step
 * finds it ready. Returns the material that holds the program: keep it as long as the renderer.
 */
export function warmFxaa(renderer: THREE.WebGLRenderer): THREE.Material {
  const pass = new FXAAPass();
  // the composer's own full-screen triangle (position and uv, no normals): the program key depends on it
  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3));
  tri.setAttribute('uv', new THREE.Float32BufferAttribute([0, 2, 0, 0, 2, 0], 2));
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(tri, pass.material));
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(null); // it draws last in the chain, to the canvas
  try { renderer.compile(scene, new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)); } finally { renderer.setRenderTarget(prev); }
  return pass.material;
}

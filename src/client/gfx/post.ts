// The post chain for medium and up (low draws straight to the canvas):
//   scene + AO (ScenePass, MSAA)  ->  bloom  ->  screen feedback and grade (view.ts FxShader)
//   ->  SMAA (high, ultra; linear, before tone mapping)  ->  tone mapping + sRGB (OutputPass)  ->  FXAA (medium)
// Bloom is the camera's veiling glare, not a glow filter: only what is brighter than a white card under the
// store's light (the lamp lenses, the skylights, hot reflections of them) spreads, and only a little.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import type { Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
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
    if (t.aa === 'smaa') add(new SMAAPass());
    add(new OutputPass());
    if (t.aa === 'fxaa') add(new FXAAPass());
  }

  setSize(w: number, h: number) { this.composer.setSize(w, h); }

  // the composer frees only its own buffers and copy pass; every pass added here is freed with it
  dispose() { for (const p of this.passes) p.dispose(); this.composer.dispose(); }
}

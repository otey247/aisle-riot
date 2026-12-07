// Planar reflection for the polished sales floor: the scene is rendered once more from a camera mirrored
// through y = 0 and blended into the floor material by Fresnel and gloss.
import * as THREE from 'three';

const _n = new THREE.Vector3(0, 1, 0), _cp = new THREE.Vector3(), _look = new THREE.Vector3(), _up = new THREE.Vector3(), _rot = new THREE.Matrix4();

export class FloorMirror {
  rt: THREE.WebGLRenderTarget;
  cam = new THREE.PerspectiveCamera();
  matrix = new THREE.Matrix4();
  uniforms = { tMirror: { value: null as THREE.Texture | null }, uMirrorMatrix: { value: this.matrix }, uMirrorK: { value: 0 } };
  enabled = false;

  constructor(w: number, h: number) {
    this.rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: true, samples: 0 });
    this.rt.texture.minFilter = THREE.LinearFilter; this.rt.texture.generateMipmaps = false;
    this.uniforms.tMirror.value = this.rt.texture;
  }
  setSize(w: number, h: number) { this.rt.setSize(Math.max(2, w), Math.max(2, h)); }

  patch(mat: THREE.MeshStandardMaterial) {
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.tMirror = this.uniforms.tMirror; sh.uniforms.uMirrorMatrix = this.uniforms.uMirrorMatrix; sh.uniforms.uMirrorK = this.uniforms.uMirrorK;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform mat4 uMirrorMatrix; varying vec4 vMirrorUv;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvMirrorUv = uMirrorMatrix * modelMatrix * vec4(transformed, 1.0);');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D tMirror; uniform float uMirrorK; varying vec4 vMirrorUv;')
        .replace('#include <opaque_fragment>', `
          if (uMirrorK > 0.001) {
            vec2 muv = vMirrorUv.xy / vMirrorUv.w;
            float gloss = 1.0 - roughnessFactor;
            float sp = (0.0015 + roughnessFactor * 0.012);
            vec3 refl = texture2D(tMirror, muv).rgb * 0.36;
            refl += texture2D(tMirror, muv + vec2(sp, sp * 1.7)).rgb * 0.16;
            refl += texture2D(tMirror, muv + vec2(-sp, sp * 1.7)).rgb * 0.16;
            refl += texture2D(tMirror, muv + vec2(sp * 0.6, -sp * 1.9)).rgb * 0.16;
            refl += texture2D(tMirror, muv + vec2(-sp * 0.6, -sp * 1.9)).rgb * 0.16;
            float ndv = saturate(dot(normalize(vViewPosition), normal));
            float fres = 0.05 + 0.62 * pow(1.0 - ndv, 3.0);
            outgoingLight += min(refl, vec3(0.85)) * fres * gloss * gloss * uMirrorK;
          }
          #include <opaque_fragment>`);
    };
    mat.customProgramCacheKey = () => 'floor-mirror';
  }

  // Render the mirrored view. Call before the main pass; `hide` are objects that must not appear (the floor itself).
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, hide: THREE.Object3D[]) {
    if (!this.enabled) { this.uniforms.uMirrorK.value = 0; return; }
    const c = this.cam;
    _cp.setFromMatrixPosition(camera.matrixWorld);
    _rot.extractRotation(camera.matrixWorld);
    _look.set(0, 0, -1).applyMatrix4(_rot).add(_cp);
    _up.set(0, 1, 0).applyMatrix4(_rot);
    // reflect through y = 0
    c.position.set(_cp.x, -_cp.y, _cp.z);
    _look.y = -_look.y; _up.reflect(_n);
    c.up.copy(_up); c.lookAt(_look);
    c.near = camera.near; c.far = camera.far; c.fov = camera.fov; c.aspect = camera.aspect;
    c.updateProjectionMatrix(); c.updateMatrixWorld(); c.matrixWorldInverse.copy(c.matrixWorld).invert();
    this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.matrix.multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    for (const o of hide) o.visible = false;
    const prevRT = renderer.getRenderTarget(), prevShadow = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(scene, c);
    renderer.setRenderTarget(prevRT);
    renderer.shadowMap.autoUpdate = prevShadow;
    for (const o of hide) o.visible = true;
    this.uniforms.uMirrorK.value = 1;
  }
  dispose() { this.rt.dispose(); }
}

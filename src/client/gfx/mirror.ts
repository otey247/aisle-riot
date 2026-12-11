// Reflections for the polished sales floor.
//
// Every tier: the floor's image-based reflection is parallax-corrected ("box-projected") against the store's
// volume, so the rows of high-bay lamps reflect under the lamps instead of sliding along with the camera.
// High and ultra: the scene is also rendered from a camera mirrored through y = 0. The floor takes that image as
// its incoming specular light, and three's split-sum BRDF applies Fresnel and roughness to it exactly as it does
// to the probe, so nothing is counted twice. The image is read from its mip chain at a level set by how far the
// reflected surface stands off the floor and by the floor's roughness: a cart's wheels reflect crisp, the shelf
// tops 2 m up go soft, the lamps 9 m up are long soft streaks - the way polished concrete reads in a photograph.
// The distances come from a half-size, filtered copy of the mirror's depth (log2 of view depth), so the blur
// changes smoothly across a silhouette instead of stepping from a crisp foreground to a soft background.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { addPatch } from './patch';

const _n = new THREE.Vector3(0, 1, 0), _cp = new THREE.Vector3(), _look = new THREE.Vector3(), _up = new THREE.Vector3(), _rot = new THREE.Matrix4();

// the floor's IBL radiance, parallax-corrected against the store box; same lobe and mip choice as three's
// getIBLRadiance(). Where the planar mirror does not cover the floor (medium, low), the lobe is also stretched
// toward the viewer the way a rough floor's is at a grazing view (~1 / n.v, as the mirror path does): lamps reflect
// as soft streaks running down the floor, not as round puddles in a grid. Five lookups along the reflection's
// elevation, each as soft as the lobe is wide and no further apart than that, so they blend into one streak.
const BOX_FN = /* glsl */`
#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
  uniform vec3 uProbePos, uBoxMin, uBoxMax; uniform float uBoxOn;
  vec3 floorBoxDir( vec3 r ) {
    if ( uBoxOn < 0.5 ) return r;
    vec3 rs = vec3( r.x >= 0.0 ? max( r.x, 1e-4 ) : min( r.x, -1e-4 ), r.y >= 0.0 ? max( r.y, 1e-4 ) : min( r.y, -1e-4 ), r.z >= 0.0 ? max( r.z, 1e-4 ) : min( r.z, -1e-4 ) );
    vec3 t3 = ( mix( uBoxMin, uBoxMax, step( vec3( 0.0 ), rs ) ) - vFloorWorld ) / rs;
    float t = max( min( min( t3.x, t3.y ), t3.z ), 0.0 );
    return normalize( vFloorWorld + r * t - uProbePos );
  }
  vec3 floorEnv( vec3 r, float mip ) {
    r.y = max( r.y, 0.01 ); // a stretched tap never dips under the floor
    return textureLod( envMap, envMapRotation * floorBoxDir( normalize( r ) ), mip ).rgb;
  }
  vec3 floorIBLRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness ) {
    vec3 r = reflect( - viewDir, normal );
    r = normalize( mix( r, normal, pow4( roughness ) ) );
    r = transformDirectionByInverseViewMatrix( r, viewMatrix );
    float mip = roughnessToMip( roughness );
    // one exit: an early return made the D3D compiler warn of an uninitialised result (X4000)
    vec3 c = vec3( 0.0 );
    if ( uMirrorK > 0.999 ) {
      c = textureLod( envMap, envMapRotation * floorBoxDir( r ), mip ).rgb;
    } else {
      vec3 n = transformDirectionByInverseViewMatrix( normal, viewMatrix );
      float st = clamp( 1.0 / max( dot( normal, viewDir ), 0.05 ), 1.0, 3.0 ) - 1.0;
      vec3 e = n - r * dot( n, r ); // across the reflection, toward the normal
      e *= inversesqrt( max( dot( e, e ), 1e-8 ) );
      // taps 0.45 alpha apart per unit of stretch (the reflected lobe's half width is ~1.3 alpha), each read a little
      // rougher the longer the streak, so they blend into one streak instead of a string of beads
      vec3 o = e * ( 0.45 * roughness * roughness * st );
      float ms = roughnessToMip( min( 1.0, roughness * ( 1.0 + 0.15 * st ) ) );
      c = ( 3.0 * floorEnv( r, ms ) + 2.0 * ( floorEnv( r + o, ms ) + floorEnv( r - o, ms ) )
        + floorEnv( r + 2.0 * o, ms ) + floorEnv( r - 2.0 * o, ms ) ) / 9.0;
    }
    return c * envMapIntensity;
  }
#endif
`;

// mip level of the mirror image at uv: how far behind the floor (in the mirrored view) the reflected surface lies,
// times the lobe's spread k, in mirror texels at that surface's depth
const MIRROR_FN = /* glsl */`
uniform sampler2D tMirror, tMirrorLogD; uniform float uMirrorK, uMirrorProj; varying vec4 vMirrorUv; varying vec3 vFloorWorld;
float mirrorLod( const in vec2 uv, const in float k ) {
  float d = exp2( texture( tMirrorLogD, uv ).r );
  return clamp( log2( max( max( d - vMirrorUv.w, 0.0 ) * k / max( d, 0.2 ), 1.0 ) ), 0.0, 4.5 );
}
`;

const MIRROR_FRAG = /* glsl */`
#if defined( RE_IndirectSpecular )
  if ( uMirrorK > 0.001 ) {
    vec2 muv = vMirrorUv.xy / vMirrorUv.w;
    // the GGX lobe opens ~2 alpha per metre travelled
    float k = 2.0 * material.roughness * material.roughness * uMirrorProj;
    vec2 ts = 1.0 / vec2( textureSize( tMirror, 0 ) );
    // the level is averaged over a ring about as wide as the blur, so a soft background spills a little over a
    // crisp foreground's edge the way a rough reflection's lobe does
    float l0 = mirrorLod( muv, k ), rr = clamp( exp2( l0 ) * 0.5, 2.0, 12.0 ), l = l0;
    l += mirrorLod( muv + vec2( rr, 0.0 ) * ts, k ) + mirrorLod( muv - vec2( rr, 0.0 ) * ts, k );
    l += mirrorLod( muv + vec2( 0.5, 0.866 ) * rr * ts, k ) + mirrorLod( muv - vec2( 0.5, 0.866 ) * rr * ts, k );
    l += mirrorLod( muv + vec2( -0.5, 0.866 ) * rr * ts, k ) + mirrorLod( muv - vec2( -0.5, 0.866 ) * rr * ts, k );
    l /= 7.0;
    // the lobe's footprint stretches toward the viewer as the view grazes the floor (~1 / n.v): lamps reflect as
    // long streaks running down the floor, not as round discs. Five taps along the image's vertical, at the
    // across-the-view level, spaced closer than that level's footprint so they blend into one streak
    vec3 mr = textureLod( tMirror, muv, l ).rgb;
    if ( l > 0.5 ) {
      float st = clamp( 1.0 / max( dot( geometryNormal, geometryViewDir ), 0.05 ), 1.0, 4.0 );
      vec2 o = vec2( 0.0, exp2( l ) * 0.5 * ( st - 1.0 ) * ts.y );
      mr = ( 3.0 * mr + 2.0 * ( textureLod( tMirror, muv - 0.5 * o, l ).rgb + textureLod( tMirror, muv + 0.5 * o, l ).rgb )
        + textureLod( tMirror, muv - o, l ).rgb + textureLod( tMirror, muv + o, l ).rgb ) / 9.0;
    }
    // the mirror only knows what was on screen: hand back to the probe at the frame's edges
    vec2 e = smoothstep( vec2( 0.0 ), vec2( 0.06 ), muv ) * smoothstep( vec2( 1.0 ), vec2( 0.94 ), muv );
    radiance = mix( radiance, mr, e.x * e.y * uMirrorK );
  }
#endif
`;

// mirror depth -> log2 of view depth, at half size: each output texel averages the 2x2 it covers
const LOGD = {
  uniforms: { tDepth: { value: null as THREE.Texture | null }, uNF: { value: new THREE.Vector2(0.1, 100) }, uTexel: { value: new THREE.Vector2() } },
  vertexShader: /* glsl */`varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDepth; uniform vec2 uNF, uTexel; varying vec2 vUv;
    float logD( vec2 uv ) {
      float z = texture( tDepth, uv ).x * 2.0 - 1.0;
      return log2( clamp( 2.0 * uNF.x * uNF.y / ( uNF.y + uNF.x - z * ( uNF.y - uNF.x ) ), 0.05, uNF.y * 0.5 ) );
    }
    void main() {
      float s = logD( vUv + uTexel * vec2( -0.5, -0.5 ) ) + logD( vUv + uTexel * vec2( 0.5, -0.5 ) )
        + logD( vUv + uTexel * vec2( -0.5, 0.5 ) ) + logD( vUv + uTexel * vec2( 0.5, 0.5 ) );
      gl_FragColor = vec4( s * 0.25, 0.0, 0.0, 1.0 );
    }`,
};

export class FloorMirror {
  rt: THREE.WebGLRenderTarget;
  private logD: THREE.WebGLRenderTarget;
  private logDMat = new THREE.ShaderMaterial({ ...LOGD, uniforms: THREE.UniformsUtils.clone(LOGD.uniforms), depthTest: false, depthWrite: false });
  private quad = new FullScreenQuad(this.logDMat);
  cam = new THREE.PerspectiveCamera();
  matrix = new THREE.Matrix4();
  uniforms = {
    tMirror: { value: null as THREE.Texture | null }, tMirrorLogD: { value: null as THREE.Texture | null },
    uMirrorMatrix: { value: this.matrix }, uMirrorK: { value: 0 }, uMirrorProj: { value: 1 },
    uProbePos: { value: new THREE.Vector3(42, 3, 19) }, uBoxMin: { value: new THREE.Vector3(0, 0, 0) }, uBoxMax: { value: new THREE.Vector3(84, 10, 84) }, uBoxOn: { value: 0 },
  };
  enabled = false;

  constructor(w: number, h: number) {
    this.rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: true, samples: 0 });
    this.rt.texture.minFilter = THREE.LinearMipmapLinearFilter; this.rt.texture.generateMipmaps = true;
    this.rt.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    this.rt.depthTexture.minFilter = this.rt.depthTexture.magFilter = THREE.NearestFilter;
    this.logD = new THREE.WebGLRenderTarget(Math.max(1, w >> 1), Math.max(1, h >> 1), { type: THREE.HalfFloatType, depthBuffer: false });
    this.uniforms.tMirror.value = this.rt.texture;
    this.uniforms.tMirrorLogD.value = this.logD.texture;
    this.logDMat.uniforms.tDepth.value = this.rt.depthTexture;
  }
  setSize(w: number, h: number) {
    w = Math.max(2, w); h = Math.max(2, h);
    this.rt.setSize(w, h); this.logD.setSize(w >> 1, h >> 1);
  }

  /** Where the store probe was captured and the box its floor reflections are corrected against. */
  setProbe(pos: THREE.Vector3, boxMin: THREE.Vector3, boxMax: THREE.Vector3) {
    const u = this.uniforms;
    u.uProbePos.value.copy(pos); u.uBoxMin.value.copy(boxMin); u.uBoxMax.value.copy(boxMax); u.uBoxOn.value = 1;
  }

  patch(mat: THREE.MeshStandardMaterial) {
    // the old mirror was added on top of the probe's reflection, so the floor took the probe at half strength;
    // this one replaces the probe's specular where it has an image, so the floor takes full image-based light
    mat.envMapIntensity = 1;
    const maps = THREE.ShaderChunk.lights_fragment_maps;
    const call = 'getIBLRadiance( geometryViewDir, geometryNormal, material.roughness )';
    const boxMaps = maps.includes(call) ? maps.replace(call, 'floorIBLRadiance( geometryViewDir, geometryNormal, material.roughness )') : maps;
    addPatch(mat, 'floor-mirror', (sh) => {
      const u = this.uniforms;
      Object.assign(sh.uniforms, { tMirror: u.tMirror, tMirrorLogD: u.tMirrorLogD, uMirrorMatrix: u.uMirrorMatrix, uMirrorK: u.uMirrorK, uMirrorProj: u.uMirrorProj, uProbePos: u.uProbePos, uBoxMin: u.uBoxMin, uBoxMax: u.uBoxMax, uBoxOn: u.uBoxOn });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform mat4 uMirrorMatrix; varying vec4 vMirrorUv; varying vec3 vFloorWorld;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvec4 floorW = modelMatrix * vec4(transformed, 1.0); vFloorWorld = floorW.xyz; vMirrorUv = uMirrorMatrix * floorW;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\n' + MIRROR_FN)
        .replace('#include <envmap_physical_pars_fragment>', '#include <envmap_physical_pars_fragment>\n' + BOX_FN)
        .replace('#include <lights_fragment_maps>', boxMaps)
        .replace('#include <lights_fragment_end>', MIRROR_FRAG + '\n#include <lights_fragment_end>');
    });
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
    const u = this.uniforms;
    u.uMirrorProj.value = 0.5 * c.projectionMatrix.elements[5] * this.rt.height;
    for (const o of hide) o.visible = false;
    const prevRT = renderer.getRenderTarget(), prevShadow = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(scene, c);
    const lu = this.logDMat.uniforms;
    lu.uNF.value.set(c.near, c.far); lu.uTexel.value.set(1 / this.rt.width, 1 / this.rt.height);
    renderer.setRenderTarget(this.logD);
    this.quad.render(renderer);
    renderer.setRenderTarget(prevRT);
    renderer.shadowMap.autoUpdate = prevShadow;
    for (const o of hide) o.visible = true;
    u.uMirrorK.value = 1;
  }
  dispose() { this.rt.depthTexture?.dispose(); this.rt.dispose(); this.logD.dispose(); this.logDMat.dispose(); this.quad.dispose(); }
}

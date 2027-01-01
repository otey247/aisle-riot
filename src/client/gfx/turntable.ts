// The turntable in the locker: the player's own contestant on a stand, in whatever is being looked at.
//
// They stand in the store behind the menu, in the room its reflections were taken in (and not on the Demo Court, whose
// spotlights are hung for people a long way off), on a layer that no other camera sees. So the light, the
// reflections and every program are the ones that are there already, and nothing is compiled for it. Each frame they
// are drawn first, into a corner of the canvas that the frame itself then covers, and copied onto the page from there.
import * as THREE from 'three';
import { SkinnedKid } from './kids/kid';
import { kidLib } from './kids/pack';
import { OWN } from '../looks';
import { GRADE_GLSL, LOOK, type LightRig } from './lighting';

const LAYER = 29, X = 42, Z = 19, STAND = 0.09;
/** what is looked at: how high the middle of the picture is, how much of it there is from top to bottom, and from where */
const SHOTS = { head: { y: 1.05, h: 1.06, up: 0.05, yaw: 0.45 }, body: { y: 0.62, h: 1.98, up: 0.09, yaw: 0.35 }, back: { y: 0.78, h: 1.4, up: 0.12, yaw: Math.PI - 0.55 } } as const;
export type Shot = keyof typeof SHOTS;

export class Turntable {
  /** the page's canvas it is copied to; none while nobody is looking */
  private page: HTMLCanvasElement | null = null; private to: CanvasRenderingContext2D | null = null;
  private readonly root = new THREE.Group();
  private kid: SkinnedKid | null = null; private asked = false;
  private readonly cam = new THREE.PerspectiveCamera(20, 1, 0.5, 30);
  private rt: THREE.WebGLRenderTarget | null = null; private quad: THREE.Mesh | null = null; private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly back = new THREE.Color();
  private hat = OWN; private hue = 48; private shot: Shot = 'body';
  private yaw = 0.35; private want = 0.35; private y = 0.72; private h = 1.72; private up = 0.1; private idle = 9; private cheer = 0;
  private lights = 0; private at = new THREE.Vector4(); private box = new THREE.Vector4();

  constructor(private readonly r: THREE.WebGLRenderer, private readonly scene: THREE.Scene, private readonly rig: LightRig) {
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.5, STAND, 56), new THREE.MeshStandardMaterial({ color: 0x2a2e36, roughness: 0.55 }));
    const edge = new THREE.Mesh(new THREE.TorusGeometry(0.475, 0.011, 8, 72).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xf5c400, roughness: 0.5 }));
    disc.position.y = STAND / 2; edge.position.y = STAND - 0.012; disc.receiveShadow = true;
    this.root.position.set(X, 0, Z); this.root.add(disc, edge); this.cam.layers.set(LAYER);
  }
  get on() { return !!this.page; }

  open(page: HTMLCanvasElement) {
    this.page = page; this.to = page.getContext('2d', { alpha: false }); this.lights = 0; this.idle = 9;
    if (!this.root.parent) this.scene.add(this.root);
    if (this.asked) return; this.asked = true;
    void kidLib.load(kidLib.nameFor(0) ?? 'you').then(p => { if (!p) { this.asked = false; return; } this.kid = new SkinnedKid(p, 0); this.kid.holder.position.y = STAND; this.kid.holder.rotation.y = 0; this.kid.holder.visible = true; this.root.add(this.kid.holder); this.kid.wear(this.hat); });
  }
  close() { this.page = this.to = null; this.root.removeFromParent(); }
  /** there is somebody to be seen on it */
  get ready() { return !!this.kid; }

  /** Put this on them, and look at that part of them. pleased: it is theirs now */
  show({ hat, hue }: { hat: number; hue: number }, shot: Shot, pleased = false) {
    this.hue = hue; if (hat !== this.hat) { this.hat = hat; this.kid?.wear(hat); this.idle = 9; }
    if (shot !== this.shot) { this.shot = shot; this.idle = 9; }
    if (pleased) this.cheer = 1.5;
    if (this.idle >= 9) { const a = SHOTS[shot].yaw, t = Math.PI * 2; this.want = a + Math.round((this.yaw - a) / t) * t; this.idle = 0; }
  }
  /** turned by hand, as far as a finger or a stick says */
  turn(by: number) { this.want += by; this.yaw += by; this.idle = -3; }

  /** One picture of it. post: the scene is drawn into a buffer (and tone-mapped afterwards) at this quality */
  draw(dt: number, post: boolean) {
    const { page, to, kid, r, scene, cam } = this; if (!page || !to || !kid) return;
    const css = page.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1), size = r.getDrawingBufferSize(_v2);
    const w = Math.min(size.x, Math.round(css.width * dpr)), h = Math.min(size.y, Math.round(css.height * dpr)); if (w < 8 || h < 8) return;
    if (page.width !== w || page.height !== h) { page.width = w; page.height = h; }
    // it goes round by itself once it has been left alone for a while
    this.idle += dt; if (this.idle > 2.4) this.want += dt * 0.5;
    const s = SHOTS[this.shot], k = 1 - Math.exp(-dt * 7); this.yaw += (this.want - this.yaw) * k; this.y += (s.y - this.y) * k; this.h += (s.h - this.h) * k; this.up += (s.up - this.up) * k;
    this.cheer = Math.max(0, this.cheer - dt); kid.setHue(this.hue); kid.stand(dt, this.cheer > 0 ? 'cheer-two-arms' : 'idle-a', this.cheer > 0 ? 'cheer' : 'happy');
    // (the key comes from the front and one side of whoever looks)
    const from = Math.atan2(-this.rig.dir.x, -this.rig.dir.z) - 0.5, tan = Math.tan((cam.fov * Math.PI) / 360), far = Math.max(this.h, (this.h * 0.62 * h) / w) / 2 / tan;
    kid.holder.rotation.y = from + this.yaw; cam.aspect = w / h; cam.updateProjectionMatrix();
    cam.position.set(X + Math.sin(from) * far, this.y + STAND + far * this.up, Z + Math.cos(from) * far); cam.lookAt(X, this.y + STAND, Z); cam.updateMatrixWorld();
    this.root.traverse(o => o.layers.set(LAYER)); this.root.updateMatrixWorld(true); kid.updateBounds();
    if (this.lights-- <= 0) { this.lights = 90; scene.traverse(o => { if ((o as THREE.Light).isLight) o.layers.enable(LAYER); }); } // (the ones there are: another number of them would be another set of programs)

    const was = r.getRenderTarget(), bg = scene.background, auto = r.autoClear, test = r.getScissorTest(), p = r.getPixelRatio(), { x, z } = this.rig.at; r.getViewport(this.at); r.getScissor(this.box);
    try {
      this.rig.follow(X, Z); scene.background = this.back.set(post ? 0x3b3b3c : 0x2c323d); r.autoClear = true; r.shadowMap.needsUpdate = true;
      if (post) {
        if (!this.rt || this.rt.width !== w || this.rt.height !== h) { this.rt?.dispose(); this.rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 }); }
        r.setRenderTarget(this.rt); r.render(scene, cam);
      }
      r.setRenderTarget(null); r.setViewport(0, 0, w / p, h / p); r.setScissor(0, 0, w / p, h / p); r.setScissorTest(true);
      if (post) { const q = this.quad ??= copier(); (q.material as THREE.ShaderMaterial).uniforms.t.value = this.rt!.texture; r.render(q, this.quadCam); } else r.render(scene, cam);
      to.globalCompositeOperation = 'copy'; // (what the materials leave in the fourth channel is a mark, and would let the last picture shine through)
      to.drawImage(r.domElement, 0, size.y - h, w, h, 0, 0, w, h);
    } finally {
      scene.background = bg; r.autoClear = auto; r.setScissorTest(test); r.setViewport(this.at); r.setScissor(this.box); r.setRenderTarget(was); this.rig.follow(x, z);
      r.shadowMap.needsUpdate = true; // it drew the key light's map with one contestant in it
    }
  }
  dispose() { this.close(); this.kid?.dispose(); this.rt?.dispose(); (this.quad?.material as THREE.Material | undefined)?.dispose(); this.quad?.geometry.dispose(); }
}
const _v2 = new THREE.Vector2();
/** the buffer onto the canvas, with the curve and the color space that the canvas has */
function copier(): THREE.Mesh {
  return new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: { t: { value: null } }, depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 v; void main() { v = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
    // (under a name of its own: low's tone curve has brought the other along already)
    fragmentShader: GRADE_GLSL.replace('lookGrade', 'standGrade') + `\nuniform sampler2D t; varying vec2 v;\nvoid main() {\ngl_FragColor = vec4( standGrade( texture2D( t, v ).rgb, 1.0, ${LOOK.contrast.toFixed(3)} ), 1.0 );\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}`,
  }));
}

// The turntable in the locker: the player's own contestant on a stand, in whatever is being looked at, or their cart.
//
// They stand in the store behind the menu, in the room its reflections were taken in (and not on the Demo Court, whose
// spotlights are hung for people a long way off), on a layer that no other camera sees. So the light, the
// reflections and every program are the ones that are there already, and nothing is compiled for it. Each frame they
// are drawn first, into a corner of the canvas that the frame itself then covers, and copied onto the page from there.
import * as THREE from 'three';
import { SkinnedKid } from './kids/kid';
import { kidLib } from './kids/pack';
import { CONTESTANTS } from '../../sim/defs';
import { OWN } from '../looks';
import { bagOf, decalTex } from './actors';
import { cartGeo, chromeMat, plasticMat } from './cart';
import { CAST, buildPack } from './charkit';
import { Back, cartParts } from './gear';
import { numberTex } from './textures';
import type { Wearing } from '../api';
import { GRADE_GLSL, LOOK, type LightRig } from './lighting';

const LAYER = 29, X = 42, Z = 19, STAND = 0.09;
/** what is looked at: how high the middle of the picture is, how much of it there is from top to bottom and at least from
 *  side to side, and from where */
const SHOTS = {
  head: { y: 1.05, h: 1.06, w: 0.66, up: 0.05, yaw: 0.45 }, body: { y: 0.62, h: 1.98, w: 1.23, up: 0.09, yaw: 0.35 }, back: { y: 0.86, h: 1.9, w: 1.2, up: 0.12, yaw: Math.PI - 0.6 },
  cart: { y: 0.98, h: 2.4, w: 1.9, up: 0.2, yaw: 0.75 }, tail: { y: 0.98, h: 2.4, w: 1.9, up: 0.2, yaw: Math.PI - 0.7 },
} as const;
export type Shot = keyof typeof SHOTS;

export class Turntable {
  /** the page's canvas it is copied to; none while nobody is looking */
  private page: HTMLCanvasElement | null = null; private to: CanvasRenderingContext2D | null = null;
  private readonly root = new THREE.Group(); private readonly stand = new THREE.Group();
  private kid: SkinnedKid | null = null; private asked = false;
  private readonly cam = new THREE.PerspectiveCamera(20, 1, 0.5, 30);
  private rt: THREE.WebGLRenderTarget | null = null; private quad: THREE.Mesh | null = null; private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly back = new THREE.Color();
  private has: Wearing = { hat: OWN, hue: 48, back: 0, parts: 0, decal: '' }; private shot: Shot = 'body'; private low = 0;
  private readonly char = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.74 }); private readonly plate = new THREE.MeshStandardMaterial({ roughness: 0.6, map: numberTex(1, 48, 88, 52) }); private bag: THREE.Mesh | null = null; private pack: Back | null = null;
  private cart: { root: THREE.Group; trim: THREE.MeshStandardMaterial; flag: THREE.MeshStandardMaterial; gear: THREE.Mesh } | null = null;
  private yaw = 0.35; private want = 0.35; private y = 0.72; private h = 1.72; private up = 0.1; private wide = 1.2; private idle = 9; private cheer = 0;
  private lights = 0; private at = new THREE.Vector4(); private box = new THREE.Vector4();

  constructor(private readonly r: THREE.WebGLRenderer, private readonly scene: THREE.Scene, private readonly rig: LightRig) {
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.5, STAND, 56), new THREE.MeshStandardMaterial({ color: 0x2a2e36, roughness: 0.55 }));
    const edge = new THREE.Mesh(new THREE.TorusGeometry(0.475, 0.011, 8, 72).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xf5c400, roughness: 0.5 }));
    disc.position.y = STAND / 2; edge.position.y = STAND - 0.012; disc.receiveShadow = true;
    this.root.position.set(X, 0, Z); this.stand.add(disc, edge); this.root.add(this.stand); this.cam.layers.set(LAYER);
  }
  get on() { return !!this.page; }

  open(page: HTMLCanvasElement) {
    this.page = page; this.to = page.getContext('2d', { alpha: false }); this.lights = 0; this.idle = 9;
    if (!this.root.parent) this.scene.add(this.root);
    if (this.asked) return; this.asked = true;
    void kidLib.load(kidLib.nameFor(0) ?? 'you').then(p => { if (!p) { this.asked = false; return; } this.kid = new SkinnedKid(p, 0); this.kid.holder.position.y = STAND; this.kid.holder.rotation.y = 0; this.kid.holder.visible = true; this.root.add(this.kid.holder);
      const [bag, plate] = bagOf(CAST[0], this.color(), this.char, this.plate); this.bag = bag; this.kid.back.add(bag, plate);
      this.pack = new Back(this.char); this.kid.rear.add(this.pack.root); this.put();
    });
  }
  close() { this.page = this.to = null; this.root.removeFromParent(); }
  /** there is somebody to be seen on it */
  get ready() { return !!this.kid; }

  private color() { const c = CONTESTANTS[0]; return new THREE.Color().setHSL(this.has.hue / 360, c.sat / 100, c.lit / 100); }
  /** what they have on, on them and on the cart */
  private put(was?: Wearing) {
    const { hat, hue, back, parts, decal } = this.has, k = this.kid, col = this.color(), dyed = was?.hue !== hue;
    k?.wear(hat); if (k) this.pack?.wear(back, col); if (this.bag && dyed) { this.bag.geometry.dispose(); this.bag.geometry = buildPack(CAST[0], col); this.plate.map?.dispose(); this.plate.map = numberTex(1, hue, CONTESTANTS[0].sat, CONTESTANTS[0].lit); }
    const c = this.cart; if (!c) return; c.trim.color.copy(col);
    if (was?.parts !== parts || dyed) { c.gear.geometry.dispose(); c.gear.geometry = cartParts(parts, col); }
    if (was?.decal !== decal || dyed) { c.flag.map?.dispose(); c.flag.map = decalTex(decal, hue); }
  }
  private getCart() {
    if (this.cart) return this.cart; const g = cartGeo(), root = new THREE.Group(), trim = new THREE.MeshStandardMaterial({ roughness: 0.5 }), flag = new THREE.MeshStandardMaterial({ roughness: 0.7, map: decalTex(this.has.decal, this.has.hue) });
    const gear = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }));
    root.add(new THREE.Mesh(g.chrome, chromeMat()), new THREE.Mesh(g.plastic, plasticMat()), new THREE.Mesh(g.trim, trim), new THREE.Mesh(g.flag, flag), gear); for (const m of root.children) { m.castShadow = m.receiveShadow = true; }
    root.position.y = STAND; this.root.add(root); this.cart = { root, trim, flag, gear }; this.put(); return this.cart;
  }

  /** Put this on them, and look at that part of them (or at the cart). pleased: it is theirs now */
  show(what: Wearing, shot: Shot, pleased = false) {
    const was = this.has, cart = shot === 'cart' || shot === 'tail'; this.has = { ...what };
    if (was.hat !== what.hat || was.back !== what.back || was.parts !== what.parts || shot !== this.shot) this.idle = 9; if (cart) this.getCart(); this.put(was);
    // (from one to the other there is nothing to be moved past)
    if (cart !== (this.shot === 'cart' || this.shot === 'tail')) { const s = SHOTS[shot]; this.y = s.y; this.h = s.h; this.up = s.up; this.wide = s.w; this.yaw = this.want = s.yaw - 0.5; }
    this.shot = shot; if (pleased) this.cheer = 1.5;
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
    const s = SHOTS[this.shot], k = 1 - Math.exp(-dt * 7); this.yaw += (this.want - this.yaw) * k; this.y += (s.y - this.y) * k; this.h += (s.h - this.h) * k; this.up += (s.up - this.up) * k; this.wide += (s.w - this.wide) * k;
    this.cheer = Math.max(0, this.cheer - dt); kid.setHue(this.has.hue); kid.stand(dt, this.cheer > 0 ? 'cheer-two-arms' : 'idle-a', this.cheer > 0 ? 'cheer' : 'happy');
    // (the key comes from the front and one side of whoever looks)
    const cart = this.shot === 'cart' || this.shot === 'tail';
    // (a cart stands clear of the words at the bottom: a contestant may stand behind them up to the knees)
    this.low += ((cart ? Math.min(0.36, ((page.nextElementSibling as HTMLElement | null)?.offsetHeight ?? 0) / Math.max(1, css.height)) : 0) - this.low) * k;
    const from = Math.atan2(-this.rig.dir.x, -this.rig.dir.z) - 0.5, tan = Math.tan((cam.fov * Math.PI) / 360), far = Math.max(this.h / (1 - this.low), (this.wide * h) / w) / 2 / tan; kid.holder.visible = !cart; this.stand.scale.set(cart ? 1.75 : 1, 1, cart ? 1.75 : 1); if (this.cart) { this.cart.root.visible = cart; this.cart.root.rotation.y = from + this.yaw - Math.PI / 2; }
    kid.holder.rotation.y = from + this.yaw; this.pack?.update(dt, 1.2, false, kid.holder.rotation.y - Math.PI / 2); cam.aspect = w / h; cam.setViewOffset(w, h, 0, (h * this.low) / 2, w, h);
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

// Quality tiers, and the GPU probe that decides where 'auto' starts.
//
// Tiers are ordered low < medium < high < ultra. Gate a feature with atLeast(q, 'high') rather than
// q === 'high', so ultra (high plus the heaviest extras) keeps everything high has. 'auto' never starts on
// ultra; players choose it.

export type Quality = 'low' | 'medium' | 'high' | 'ultra';
export type QualitySetting = 'auto' | Quality;
export const QUALITIES: readonly Quality[] = ['low', 'medium', 'high', 'ultra'];

export const tierRank = (q: Quality): number => QUALITIES.indexOf(q);
/** q is `min` or better. */
export const atLeast = (q: Quality, min: Quality): boolean => tierRank(q) >= tierRank(min);
/** One tier down (low stays low): what the frame-rate watchdog steps to. */
export const stepDown = (q: Quality): Quality => QUALITIES[Math.max(0, tierRank(q) - 1)];

/**
 * What each tier renders. One table, so the cost of a tier can be read in one place (see
 * notes/wave3-render-report.md for the measured cost of each line).
 *   low     no post chain, no shadows, no show lights: the store's own light probe, the box-projected floor
 *           reflection and the canvas's own MSAA.
 *   medium  MSAA 2x scene target, 8-tap AO, bloom, FXAA, 1024 shadows; floor reflection from the probe, with
 *           the high bays' streaks worked out from their grid (floorLamps, mirror.ts).
 *   high    the target look: MSAA 4x, 14-tap AO, 2048 soft shadows; floor reflection as medium.
 *           What high gives up against ultra (and against base's high, which had a half-resolution planar mirror):
 *           the floor reflects nothing but the probe and the lamps. Shelves, kids, carts, signs and the Demo Court
 *           set have no reflection, only the probe's soft sheen of the store; the lamps' streaks are cut off by what
 *           stands on the floor (a horizon map baked from the store's boxes at boot, in a worker while the splash
 *           holds: 0.25-0.35 s off the main thread, mirror.ts bakeAsync) and by the hanging signs (the floor's ray
 *           tested against their eight open squares, mirror.ts signsClear) and the doorway headers (against their
 *           twelve slabs, headsClear). That mirror cost +1.4-2.4 ms render CPU, +1.2-2.2 ms GPU,
 *           +130-220 draw calls and +4.5 MB at 1600x900 on the 3090 (review A/B, 3 interleaved runs), and high's
 *           chase view without it runs 3.7-4.0 ms CPU against the 4 ms budget, so it is out pending the lead's call
 *           (see the look report). The worked-out lamps (about 110 tanh terms per floor pixel) showed no cost on the
 *           3090: on and off were within the runs' 0.3 ms noise (3 interleaved runs); weaker GPUs are not measured.
 *           They do add about 0.1-0.25 s to compiling each of the floor's two programs (cold, D3D11 on this machine)
 *           on medium, high and ultra; low's floor leaves their code out.
 *   ultra   high plus full-resolution AO with more taps, 4096 shadows over a wider area, the planar floor
 *           mirror at full resolution with contact-hardening blur (it reflects everything, lamps included), and a
 *           higher pixel budget.
 * Medium, high and ultra light the scene with the same set of lights (the Demo Court's show lights included):
 * the number of lights of each kind is compiled into every lit shader, so a tier step between them (the
 * frame-rate watchdog's high -> medium) swaps only post passes and recompiles no materials. Low differs in
 * lights, shadows and output (straight to the canvas), so every material recompiles on a step to low anyway.
 */
export interface TierRender {
  /** composer chain on (low draws straight to the canvas) */
  post: boolean;
  msaa: number;
  /** AO taps (0 = none) and the AO buffer's scale of the frame */
  aoTaps: number; aoScale: number;
  shadows: boolean; shadowSize: number; shadowRange: number;
  /** planar floor mirror: 0 off (probe reflection only), else its scale of the frame */
  mirror: number;
  /** without the mirror, the high bays' streaks in the floor worked out from their grid (mirror.ts LAMP_FN); off,
   * their code is left out of the floor's programs too (FloorMirror.setLamps) */
  floorLamps: boolean;
  /** post anti-aliasing on top of MSAA (applied to the display image, after tone mapping) */
  aa: 'none' | 'fxaa';
  /** coloured washes and warm keys over the Demo Court (keep it equal across medium, high and ultra, see above) */
  showLights: boolean;
  dprCap: number; maxPixels: number;
}
const TIER_RENDER: Record<Quality, TierRender> = {
  low: { post: false, msaa: 0, aoTaps: 0, aoScale: 0.5, shadows: false, shadowSize: 1024, shadowRange: 24, mirror: 0, floorLamps: false, aa: 'none', showLights: false, dprCap: 1, maxPixels: 1920 * 1080 },
  medium: { post: true, msaa: 2, aoTaps: 8, aoScale: 0.5, shadows: true, shadowSize: 1024, shadowRange: 24, mirror: 0, floorLamps: true, aa: 'fxaa', showLights: true, dprCap: 1.25, maxPixels: 1920 * 1080 },
  high: { post: true, msaa: 4, aoTaps: 14, aoScale: 0.5, shadows: true, shadowSize: 2048, shadowRange: 30, mirror: 0, floorLamps: true, aa: 'none', showLights: true, dprCap: 2, maxPixels: 2560 * 1440 },
  ultra: { post: true, msaa: 4, aoTaps: 16, aoScale: 1, shadows: true, shadowSize: 4096, shadowRange: 36, mirror: 1, floorLamps: true, aa: 'none', showLights: true, dprCap: 2, maxPixels: 3840 * 2160 },
};
export const tierRender = (q: Quality): TierRender => TIER_RENDER[q];

export interface GpuInfo {
  vendor: string;
  renderer: string;
  /** A CPU rasterizer (SwiftShader, llvmpipe, WARP...): every frame costs seconds of CPU, so start on low. */
  software: boolean;
}

// SwiftShader (Chrome without a usable GPU), Mesa llvmpipe/softpipe/lavapipe, Microsoft Basic Render Driver
// (WARP), and drivers that simply call themselves software.
const SOFTWARE = /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render/i;
const MASKED = /^(webkit webgl|webkit|mozilla|)$/i;

export function probeGpu(gl: WebGLRenderingContext | WebGL2RenderingContext): GpuInfo {
  let vendor = '', renderer = '';
  try { renderer = String(gl.getParameter(gl.RENDERER) || ''); vendor = String(gl.getParameter(gl.VENDOR) || ''); } catch { /* lost context */ }
  // Chrome masks RENDERER and unmasks through the debug extension; Firefox unmasks RENDERER and deprecates the extension
  if (MASKED.test(renderer.trim())) {
    try {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) {
        renderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || renderer);
        vendor = String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) || vendor);
      }
    } catch { /* not exposed */ }
  }
  return { vendor, renderer, software: SOFTWARE.test(renderer) || SOFTWARE.test(vendor) };
}

/** Where 'auto' starts: low on a software rasterizer, medium on touch devices, otherwise high. */
export function autoStartQuality(gpu: GpuInfo | null): Quality {
  if (gpu?.software) return 'low';
  try { if (window.matchMedia('(pointer: coarse)').matches) return 'medium'; } catch { /* no matchMedia */ }
  return 'high';
}

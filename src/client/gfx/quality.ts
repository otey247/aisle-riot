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

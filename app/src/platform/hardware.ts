/**
 * Hardware detection for the Tabula app — docs/tables-profiles-hardware.md §1.1.
 *
 * A single, cached, synchronous probe shared by the 3D scene and the UI:
 *
 *   1. Create a throwaway WebGL2 context requesting `powerPreference:
 *      'high-performance'` with `failIfMajorPerformanceCaveat: true`
 *      (a browser will refuse that context when it can only offer a major
 *      performance caveat, e.g. a software rasteriser).
 *   2. If refused, retry the same request without the caveat so a software
 *      fallback can still run, and classify the renderer string.
 *   3. Release the throwaway context with `WEBGL_lose_context` so it never
 *      competes with the real renderer's context budget.
 *
 * Classification is string-based and conservative: a renderer that names a
 * software rasteriser (SwiftShader, llvmpipe, Microsoft Basic Render Driver,
 * Apple Software Renderer, ...) is ALWAYS `software`, even when the browser
 * happily handed out a context. A real (non-software) context is `hardware`;
 * `high` tier for discrete NVIDIA/AMD, Intel Arc and Apple M-series GPUs,
 * `balanced` for integrated/unknown hardware. `unknown` is reserved for a
 * live context whose renderer identity is completely unavailable.
 *
 * Node/no-DOM callers (unit tests, SSR) get an `unavailable` profile — the
 * function is safe to call anywhere and never throws.
 *
 * The renderer is WebGL2 on the detected GPU; `webgpuAvailable` is
 * informational only (no WebGPU renderer is used).
 */

export type HardwareClass = 'hardware' | 'software' | 'unavailable' | 'unknown';
export type HardwareTier = 'high' | 'balanced' | 'low' | 'none';

/** Effective quality mode the 3D scene runs in. */
export type HardwareQuality = 'hardware' | 'software' | 'unavailable';

export interface HardwareProfile {
  class: HardwareClass;
  /** True only when a real GPU-backed WebGL2 context is available. */
  gpuAvailable: boolean;
  tier: HardwareTier;
  vendor: string;
  /** Unmasked renderer string when the browser exposes it. */
  renderer: string;
  api: 'webgl2' | 'none';
  hardwareAccelerated: boolean;
  powerPreference: 'high-performance';
  maxTextureSize: number;
  /** Informational only: the app renders with WebGL2, not WebGPU. */
  webgpuAvailable: boolean;
  /** Short factual explanation for software/unavailable states. */
  reason: string;
}

export type ClassifiedRenderer = Pick<
  HardwareProfile,
  'class' | 'tier' | 'vendor' | 'gpuAvailable' | 'hardwareAccelerated' | 'reason'
>;

export interface RendererIdentity {
  renderer: string;
  vendor: string;
}

/** WebGL parameter ids (kept numeric so probe doubles in tests stay tiny). */
const GL_RENDERER = 0x1f01;
const GL_VENDOR = 0x1f00;
const GL_MAX_TEXTURE_SIZE = 0x0d33;

/** Case-insensitive markers of a software rasteriser (contract §1.1). */
const SOFTWARE_MARKERS = [
  'swiftshader',
  'llvmpipe',
  'softpipe',
  'software',
  'basic render',
  'microsoft basic render',
  'apple software renderer',
  'mesa offscreen',
] as const;

/** Vendor strings that carry no identity (browser privacy masking). */
const GENERIC_VENDORS = new Set(['webkit', 'mozilla', 'webkit webgl', 'webgl', 'generic', 'unknown']);

const PROBE_POWER_PREFERENCE = 'high-performance' as const;
const MAX_TEXT_LENGTH = 240;

function toText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  try {
    return String(value);
  } catch {
    return '';
  }
}

/** Replace control characters with spaces (no control-regex lint exception). */
function stripControl(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    out += code < 32 || code === 127 ? ' ' : value[i];
  }
  return out;
}

/** Collapse whitespace/control chars and bound the length of reported strings. */
function cleanText(value: unknown): string {
  return stripControl(toText(value))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TEXT_LENGTH);
}

/** Derive a human-readable vendor from a renderer string when none was given. */
function deriveVendor(renderer: string): string {
  const r = renderer.toLowerCase();
  if (r.includes('swiftshader')) return 'Google';
  if (/llvmpipe|softpipe|mesa/.test(r)) return 'Mesa';
  if (/microsoft|basic render/.test(r)) return 'Microsoft';
  if (/nvidia|geforce|quadro|rtx|gtx|tesla|tegra/.test(r)) return 'NVIDIA';
  if (/amd|radeon|firepro|instinct/.test(r)) return 'AMD';
  if (/intel/.test(r)) return 'Intel';
  if (/apple/.test(r)) return 'Apple';
  if (/qualcomm|adreno/.test(r)) return 'Qualcomm';
  if (/arm|mali/.test(r)) return 'ARM';
  if (/imagination|powervr/.test(r)) return 'Imagination';
  if (/google/.test(r)) return 'Google';
  return '';
}

/** AMD "Radeon Graphics"/Vega APU branding is integrated; RX/Pro/VII are discrete. */
function isIntegratedRadeon(haystack: string): boolean {
  if (/radeon\s*(rx|pro|vii|ix|w\d|duo)\b/.test(haystack)) return false;
  return /radeon.*\b(graphics|vega|apu)\b/.test(haystack);
}

/** High tier: clearly discrete / Apple Silicon; everything else is balanced. */
function isHighTier(haystack: string): boolean {
  // NVIDIA discrete (Tegra is an integrated mobile SoC).
  if (/nvidia|geforce|quadro|rtx|gtx|tesla|tegra/.test(haystack)) return !/tegra/.test(haystack);
  // AMD discrete Radeon / FirePro / Instinct; APU "Radeon Graphics" stays balanced.
  if (/amd|radeon|firepro|instinct/.test(haystack)) return !isIntegratedRadeon(haystack);
  // Intel Arc is discrete; UHD/Iris/HD are integrated.
  if (/intel|\barc\s*[ab]\d/.test(haystack)) return /intel.*arc|\barc\s*[ab]\d/.test(haystack);
  // Apple M-series / "Apple GPU" (Apple Silicon) is high; older Apple GPUs balanced.
  if (/apple/.test(haystack)) return /apple\s*(m\d|gpu|silicon)/.test(haystack);
  // Adreno / Mali / PowerVR / unknown -> balanced hardware.
  return false;
}

/**
 * Pure classifier for renderer/vendor strings (unit-tested; no DOM).
 * `classifyRenderer('')` (no identity at all) returns class `unknown`.
 */
export function classifyRenderer(renderer: string, vendor?: string): ClassifiedRenderer {
  const rawRenderer = cleanText(renderer);
  const rawVendorInput = cleanText(vendor);
  const usableVendor = GENERIC_VENDORS.has(rawVendorInput.toLowerCase()) ? '' : rawVendorInput;
  const haystack = `${rawRenderer} ${rawVendorInput}`.toLowerCase();
  const effectiveVendor = usableVendor.length > 0 ? usableVendor : deriveVendor(rawRenderer);

  if (SOFTWARE_MARKERS.some((marker) => haystack.includes(marker))) {
    const named = rawRenderer.length > 0 ? rawRenderer : rawVendorInput || 'unknown software renderer';
    return {
      class: 'software',
      tier: 'low',
      vendor: effectiveVendor,
      gpuAvailable: false,
      hardwareAccelerated: false,
      reason: `Software WebGL renderer detected (${named}); no GPU acceleration is available, so reduced effects are active.`,
    };
  }

  if (rawRenderer.length === 0 && rawVendorInput.length === 0) {
    return {
      class: 'unknown',
      tier: 'balanced',
      vendor: '',
      gpuAvailable: true,
      hardwareAccelerated: true,
      reason:
        'A WebGL2 context is available, but the renderer identity is unavailable; using the GPU-backed quality path.',
    };
  }

  const high = isHighTier(haystack);
  const named = rawRenderer.length > 0 ? rawRenderer : rawVendorInput;
  return {
    class: 'hardware',
    tier: high ? 'high' : 'balanced',
    vendor: effectiveVendor,
    gpuAvailable: true,
    hardwareAccelerated: true,
    reason: high
      ? `GPU-accelerated WebGL2 renderer (${named}); full quality.`
      : `GPU-accelerated WebGL2 renderer (${named}); balanced quality.`,
  };
}

/** Read the (unmasked when exposed) renderer + vendor strings from a WebGL context. */
export function readRendererIdentity(gl: WebGLRenderingContext | WebGL2RenderingContext): RendererIdentity {
  let renderer = '';
  let vendor = '';
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext !== null && ext !== undefined) {
      renderer = toText(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
      vendor = toText(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL));
    }
  } catch {
    // Privacy-restricted or lost context: fall through to the masked params.
  }
  if (renderer.length === 0) {
    try {
      renderer = toText(gl.getParameter(GL_RENDERER));
    } catch {
      /* ignore */
    }
  }
  if (vendor.length === 0) {
    try {
      vendor = toText(gl.getParameter(GL_VENDOR));
    } catch {
      /* ignore */
    }
  }
  return { renderer: cleanText(renderer), vendor: cleanText(vendor) };
}

function readMaxTextureSize(gl: WebGLRenderingContext | WebGL2RenderingContext): number {
  try {
    const size = Number(gl.getParameter(GL_MAX_TEXTURE_SIZE));
    return Number.isFinite(size) && size > 0 ? size : 0;
  } catch {
    return 0;
  }
}

function releaseProbeContext(gl: WebGL2RenderingContext): void {
  try {
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose !== null && lose !== undefined) lose.loseContext();
  } catch {
    // Releasing is best-effort; the throwaway canvas is dropped either way.
  }
}

function detectWebGpu(): boolean {
  try {
    return typeof navigator !== 'undefined' && navigator !== null && 'gpu' in navigator;
  } catch {
    return false;
  }
}

function unavailableProfile(reason: string): HardwareProfile {
  return Object.freeze({
    class: 'unavailable' as const,
    gpuAvailable: false,
    tier: 'none' as const,
    vendor: '',
    renderer: '',
    api: 'none' as const,
    hardwareAccelerated: false,
    powerPreference: PROBE_POWER_PREFERENCE,
    maxTextureSize: 0,
    webgpuAvailable: detectWebGpu(),
    reason,
  });
}

type WebGL2ProbeOptions = WebGLContextAttributes & { powerPreference: 'high-performance' };

function probeHardware(): HardwareProfile {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return unavailableProfile('No browser DOM is available, so WebGL2 hardware detection cannot run.');
  }

  let canvas: HTMLCanvasElement;
  try {
    canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
  } catch {
    return unavailableProfile('The browser refused to create a probe canvas for WebGL2 detection.');
  }

  const highPerformance: WebGL2ProbeOptions = {
    powerPreference: PROBE_POWER_PREFERENCE,
    failIfMajorPerformanceCaveat: true,
  };
  let gl: WebGL2RenderingContext | null;
  try {
    gl = canvas.getContext('webgl2', highPerformance);
  } catch {
    gl = null;
  }
  const strict = gl !== null;

  if (gl === null) {
    // A software fallback must still be detectable (and the scene must still
    // be able to run), so retry without the caveat requirement.
    try {
      gl = canvas.getContext('webgl2', { ...highPerformance, failIfMajorPerformanceCaveat: false });
    } catch {
      gl = null;
    }
  }

  if (gl === null) {
    return unavailableProfile(
      'WebGL2 is not available in this browser or environment, so the 3D table cannot start.',
    );
  }

  const identity = readRendererIdentity(gl);
  const maxTextureSize = readMaxTextureSize(gl);
  releaseProbeContext(gl);

  const base = classifyRenderer(identity.renderer, identity.vendor);
  let reason = base.reason;
  if (!strict && base.class === 'hardware') {
    reason = `${reason} The strict performance-caveat probe could not be created, so acceleration is inferred.`;
  }
  return Object.freeze({
    ...base,
    renderer: identity.renderer,
    api: 'webgl2' as const,
    powerPreference: PROBE_POWER_PREFERENCE,
    maxTextureSize,
    webgpuAvailable: detectWebGpu(),
    reason,
  });
}

let cachedProfile: HardwareProfile | null = null;

/**
 * Cached, synchronous, browser-safe hardware probe. Returns an `unavailable`
 * profile in Node / when the DOM is missing. Safe to call from the scene and
 * the UI — the first caller runs the probe and everyone else shares it.
 */
export function detectHardware(): HardwareProfile {
  if (cachedProfile === null) cachedProfile = probeHardware();
  return cachedProfile;
}

/** Clear the cached probe (tests / explicit re-detection only). */
export function clearHardwareCache(): void {
  cachedProfile = null;
}

/**
 * Effective quality mode for a profile. `unknown` and `hardware` use the
 * GPU-quality path; only `software` takes the reduced fallback.
 */
export function hardwareQuality(profile: Pick<HardwareProfile, 'class'>): HardwareQuality {
  if (profile.class === 'software') return 'software';
  if (profile.class === 'unavailable') return 'unavailable';
  return 'hardware';
}

/**
 * Device-pixel-ratio cap by quality mode. Wide hardware stages use 2; compact
 * or coarse-pointer stages (phones/tablets) use 1.5 so the mobile GPU is not
 * asked to shade a desktop-sized frame buffer. Software: 1.5 narrow/coarse,
 * 1.25 wide.
 */
export function pixelRatioCap(quality: HardwareQuality, narrowOrCoarse: boolean): number {
  if (quality === 'software') return narrowOrCoarse ? 1.5 : 1.25;
  if (quality === 'hardware' && narrowOrCoarse) return 1.5;
  return 2;
}

/**
 * Shadow-map edge length: 2048 for wide hardware stages, 1024 on compact/coarse
 * stages and software fallback. The mobile reduction is independent of the
 * GPU tier because phone/tablet GPUs are bandwidth- and thermally-limited.
 */
export function shadowMapSize(quality: HardwareQuality, narrowOrCoarse = false): number {
  if (quality === 'software') return 1024;
  if (quality === 'hardware' && narrowOrCoarse) return 1024;
  return 2048;
}

/**
 * Reconcile the pre-construction probe with the renderer string of the REAL
 * WebGL context. Only one direction needs action: if the real renderer names a
 * software rasteriser while the probe did not, trust the real context and
 * switch to the software profile/quality. A software probe is never upgraded
 * (the detected hardware may still be weak); a masked real renderer keeps the
 * probe's result.
 */
export function reconcileHardware(
  probe: HardwareProfile,
  actualRenderer: string,
  actualVendor?: string,
): HardwareProfile {
  const actual = classifyRenderer(actualRenderer, actualVendor);
  if (actual.class !== 'software' || probe.class === 'software') return probe;

  const renderer = cleanText(actualRenderer) || cleanText(actualVendor) || probe.renderer;
  const vendor = cleanText(actualVendor) || probe.vendor;
  return Object.freeze({
    ...probe,
    class: 'software' as const,
    gpuAvailable: false,
    tier: 'low' as const,
    hardwareAccelerated: false,
    renderer: renderer || probe.renderer,
    vendor: vendor || probe.vendor,
    api: 'webgl2' as const,
    reason: `The real WebGL2 context is a software renderer (${renderer || 'unknown software renderer'}); switched to the reduced-effects fallback.`,
  });
}

/**
 * Hardware detection tests — docs/tables-profiles-hardware.md §1.1.
 *
 * Node environment: the pure classifier, the Node/no-DOM fallback, caching,
 * the quality-threshold helpers and the post-construction reconciliation are
 * tested directly. The browser probe algorithm is tested with a tiny fake
 * `document` + WebGL2 context so the caveat-first request order, the fallback
 * request, renderer-info parsing and WEBGL_lose_context release are pinned
 * without needing a GPU.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  classifyRenderer,
  clearHardwareCache,
  detectHardware,
  hardwareQuality,
  pixelRatioCap,
  readRendererIdentity,
  reconcileHardware,
  shadowMapSize,
  type HardwareProfile,
} from '../src/platform/hardware';

const SWIFTSHADER =
  'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)';

/* ------------------------------------------------------------------ */
/* Fake WebGL2 probe harness                                           */
/* ------------------------------------------------------------------ */

interface FakeGlOptions {
  renderer?: string;
  vendor?: string;
  maskedRenderer?: string;
  maskedVendor?: string;
  maxTextureSize?: number;
  debugInfo?: boolean;
  throwOnRenderer?: boolean;
}

interface ProbeReport {
  lost: number;
}

function makeFakeGl(report: ProbeReport, options: FakeGlOptions = {}): WebGL2RenderingContext {
  const gl = {
    getExtension(name: string): unknown {
      if (name === 'WEBGL_debug_renderer_info') {
        if (options.debugInfo === false) return null;
        return { UNMASKED_RENDERER_WEBGL: 0x9246, UNMASKED_VENDOR_WEBGL: 0x9245 };
      }
      if (name === 'WEBGL_lose_context') {
        return {
          loseContext: (): void => {
            report.lost += 1;
          },
        };
      }
      return null;
    },
    getParameter(param: number): unknown {
      switch (param) {
        case 0x9246:
          return options.renderer ?? '';
        case 0x9245:
          return options.vendor ?? '';
        case 0x1f01: {
          if (options.throwOnRenderer === true) throw new Error('context lost');
          return options.maskedRenderer ?? 'WebKit WebGL';
        }
        case 0x1f00:
          return options.maskedVendor ?? 'WebKit';
        case 0x0d33:
          return options.maxTextureSize ?? 8192;
        default:
          return null;
      }
    },
  };
  return gl as unknown as WebGL2RenderingContext;
}

interface ProbeHarness {
  calls: { type: string; attrs: Record<string, unknown> | undefined }[];
}

/** Install a fake DOM whose probe canvas answers `webgl2` requests in order. */
function installProbe(
  responder: (callIndex: number) => WebGL2RenderingContext | null,
): ProbeHarness {
  const calls: { type: string; attrs: Record<string, unknown> | undefined }[] = [];
  const canvas = {
    width: 0,
    height: 0,
    getContext(type: string, attrs?: Record<string, unknown>): WebGL2RenderingContext | null {
      const index = calls.length;
      calls.push({ type, attrs });
      return responder(index);
    },
  };
  const fakeDocument = {
    createElement(tag: string): unknown {
      if (tag !== 'canvas') throw new Error(`unexpected element: ${tag}`);
      return canvas;
    },
  };
  vi.stubGlobal('document', fakeDocument);
  return { calls };
}

beforeEach(() => {
  clearHardwareCache();
});

afterEach(() => {
  clearHardwareCache();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/* ------------------------------------------------------------------ */
/* Pure classifier                                                     */
/* ------------------------------------------------------------------ */

describe('classifyRenderer — software markers', () => {
  const softwareCases: [label: string, renderer: string, vendor?: string][] = [
    ['SwiftShader (ANGLE)', SWIFTSHADER, 'Google Inc. (Google)'],
    ['SwiftShader uppercase', 'SWIFTSHADER DEVICE', undefined],
    ['llvmpipe', 'llvmpipe (LLVM 15.0.7, 256 bits)', 'Mesa'],
    ['softpipe', 'softpipe', undefined],
    ['Microsoft Basic Render Driver', 'Microsoft Basic Render Driver', undefined],
    [
      'Microsoft Basic Render Driver (ANGLE)',
      'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0)',
      undefined,
    ],
    ['Apple Software Renderer', 'Apple Software Renderer', 'Apple Inc.'],
    ['Mesa OffScreen', 'Mesa OffScreen', undefined],
  ];

  it.each(softwareCases)('classifies %s as software/low, never hardware', (_label, renderer, vendor) => {
    const result = classifyRenderer(renderer, vendor);
    expect(result.class).toBe('software');
    expect(result.tier).toBe('low');
    expect(result.gpuAvailable).toBe(false);
    expect(result.hardwareAccelerated).toBe(false);
    expect(result.reason.toLowerCase()).toContain('software');
  });

  it('never reports hardware for a software front-end even with a discrete vendor string', () => {
    const result = classifyRenderer(
      'ANGLE (NVIDIA, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)',
      'Google Inc. (NVIDIA)',
    );
    expect(result.class).toBe('software');
    expect(result.tier).toBe('low');
    expect(result.gpuAvailable).toBe(false);
    expect(result.hardwareAccelerated).toBe(false);
  });
});

describe('classifyRenderer — hardware tiers', () => {
  const highCases = [
    'NVIDIA GeForce RTX 3080',
    'NVIDIA GeForce RTX 4090 Laptop GPU',
    'NVIDIA Quadro P2000',
    'NVIDIA GeForce GTX 1660 SUPER',
    'AMD Radeon RX 6800 XT',
    'AMD Radeon Pro 5500M',
    'AMD Radeon VII',
    'Intel(R) Arc(TM) A770 Graphics',
    'Apple M1',
    'Apple M2',
    'Apple M3 Pro',
    'Apple GPU',
  ];
  it.each(highCases)('classifies %s as hardware/high', (renderer) => {
    const result = classifyRenderer(renderer);
    expect(result.class).toBe('hardware');
    expect(result.tier).toBe('high');
    expect(result.gpuAvailable).toBe(true);
    expect(result.hardwareAccelerated).toBe(true);
    expect(result.reason.toLowerCase()).toContain('gpu-accelerated');
  });

  const balancedCases = [
    'Intel(R) UHD Graphics 620',
    'Intel(R) Iris(R) Xe Graphics',
    'Intel(R) HD Graphics 4000',
    'AMD Radeon(TM) Graphics',
    'AMD Radeon Vega 8 Graphics',
    'Adreno (TM) 740',
    'Mali-G78 MP14',
    'Qualcomm Adreno 650',
    'PowerVR Rogue GE8320',
    'NVIDIA Tegra X1',
    'Some Future Renderer 9000',
  ];
  it.each(balancedCases)('classifies %s as hardware/balanced', (renderer) => {
    const result = classifyRenderer(renderer);
    expect(result.class).toBe('hardware');
    expect(result.tier).toBe('balanced');
    expect(result.gpuAvailable).toBe(true);
    expect(result.hardwareAccelerated).toBe(true);
  });

  it('derives a vendor when the browser does not provide one', () => {
    expect(classifyRenderer('NVIDIA GeForce RTX 3080').vendor).toBe('NVIDIA');
    expect(classifyRenderer('AMD Radeon RX 6800 XT').vendor).toBe('AMD');
    expect(classifyRenderer('Intel(R) UHD Graphics 620').vendor).toBe('Intel');
    expect(classifyRenderer('Apple M2').vendor).toBe('Apple');
    expect(classifyRenderer('Adreno (TM) 740').vendor).toBe('Qualcomm');
    expect(classifyRenderer('llvmpipe (LLVM 15, 256 bits)').vendor).toBe('Mesa');
    expect(classifyRenderer(SWIFTSHADER).vendor).toBe('Google');
    expect(classifyRenderer('Some Future Renderer 9000').vendor).toBe('');
  });

  it('keeps an explicit vendor, but ignores masked browser vendor strings', () => {
    expect(classifyRenderer('NVIDIA GeForce RTX 3080', 'NVIDIA Corporation').vendor).toBe(
      'NVIDIA Corporation',
    );
    expect(classifyRenderer('NVIDIA GeForce RTX 3080', 'Google Inc. (NVIDIA)').vendor).toBe(
      'Google Inc. (NVIDIA)',
    );
    expect(classifyRenderer('NVIDIA GeForce RTX 3080', 'WebKit').vendor).toBe('NVIDIA');
    expect(classifyRenderer('NVIDIA GeForce RTX 3080', '   ').vendor).toBe('NVIDIA');
  });

  it('returns class unknown only when a live context exposes no identity at all', () => {
    const result = classifyRenderer('', '');
    expect(result.class).toBe('unknown');
    expect(result.tier).toBe('balanced');
    expect(result.gpuAvailable).toBe(true);
    expect(result.hardwareAccelerated).toBe(true);
    expect(result.vendor).toBe('');
    expect(result.reason.length).toBeGreaterThan(0);
  });

  it('is case-insensitive and trims/sanitises input', () => {
    const result = classifyRenderer('  nvidia   GEFORCE rtx 3080 \n\t ');
    expect(result.class).toBe('hardware');
    expect(result.tier).toBe('high');
    expect(result.vendor).toBe('NVIDIA');
    expect(result.reason).toContain('nvidia GEFORCE rtx 3080');
    expect(result.reason).not.toContain('\n');
    expect(result.reason).not.toContain('\t');
  });
});

/* ------------------------------------------------------------------ */
/* Browser probe (fake DOM)                                            */
/* ------------------------------------------------------------------ */

describe('detectHardware — probe algorithm', () => {
  it('probes with failIfMajorPerformanceCaveat first, retries without, detects SwiftShader and releases the context', () => {
    const report: ProbeReport = { lost: 0 };
    const swift = makeFakeGl(report, { renderer: SWIFTSHADER, vendor: 'Google Inc. (Google)' });
    const harness = installProbe((index) => (index === 0 ? null : swift));

    const profile = detectHardware();

    expect(harness.calls).toHaveLength(2);
    expect(harness.calls[0].type).toBe('webgl2');
    expect(harness.calls[0].attrs).toMatchObject({
      powerPreference: 'high-performance',
      failIfMajorPerformanceCaveat: true,
    });
    expect(harness.calls[1].type).toBe('webgl2');
    expect(harness.calls[1].attrs).toMatchObject({
      powerPreference: 'high-performance',
      failIfMajorPerformanceCaveat: false,
    });

    expect(profile.class).toBe('software');
    expect(profile.tier).toBe('low');
    expect(profile.api).toBe('webgl2');
    expect(profile.gpuAvailable).toBe(false);
    expect(profile.hardwareAccelerated).toBe(false);
    expect(profile.powerPreference).toBe('high-performance');
    expect(profile.renderer).toContain('SwiftShader');
    expect(profile.vendor).toBe('Google Inc. (Google)');
    expect(profile.maxTextureSize).toBe(8192);
    expect(profile.webgpuAvailable).toBe(false);
    expect(profile.reason).toContain('Software');
    expect(report.lost).toBe(1);
    expect(Object.isFrozen(profile)).toBe(true);
  });

  it('uses a single high-performance caveat-probe request for a real GPU and releases it', () => {
    const report: ProbeReport = { lost: 0 };
    const rtx = makeFakeGl(report, {
      renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 Direct3D11 vs_5_0 ps_5_0, D3D11)',
      vendor: 'Google Inc. (NVIDIA)',
    });
    const harness = installProbe(() => rtx);

    const profile = detectHardware();

    expect(harness.calls).toHaveLength(1);
    expect(harness.calls[0].attrs).toMatchObject({
      powerPreference: 'high-performance',
      failIfMajorPerformanceCaveat: true,
    });
    expect(profile.class).toBe('hardware');
    expect(profile.tier).toBe('high');
    expect(profile.api).toBe('webgl2');
    expect(profile.gpuAvailable).toBe(true);
    expect(profile.hardwareAccelerated).toBe(true);
    expect(profile.vendor).toBe('Google Inc. (NVIDIA)');
    expect(profile.renderer).toContain('RTX 3080');
    expect(profile.reason).toContain('full quality');
    expect(report.lost).toBe(1);
  });

  it('retries without the caveat when the strict request throws, and notes the inference', () => {
    const report: ProbeReport = { lost: 0 };
    const rtx = makeFakeGl(report, { renderer: 'NVIDIA GeForce RTX 3070', vendor: 'NVIDIA Corporation' });
    const harness = installProbe((index) => {
      if (index === 0) throw new Error('security error');
      return rtx;
    });

    const profile = detectHardware();

    expect(harness.calls).toHaveLength(2);
    expect(harness.calls[1].attrs).toMatchObject({ failIfMajorPerformanceCaveat: false });
    expect(profile.class).toBe('hardware');
    expect(profile.tier).toBe('high');
    expect(profile.reason).toContain('performance-caveat');
    expect(report.lost).toBe(1);
  });

  it('falls back to the masked RENDERER/VENDOR when debug info is hidden', () => {
    const report: ProbeReport = { lost: 0 };
    const masked = makeFakeGl(report, {
      debugInfo: false,
      maskedRenderer: 'WebKit WebGL',
      maskedVendor: 'WebKit',
    });
    installProbe(() => masked);

    const profile = detectHardware();

    expect(profile.class).toBe('hardware');
    expect(profile.tier).toBe('balanced');
    expect(profile.renderer).toBe('WebKit WebGL');
    expect(profile.vendor).toBe('');
    expect(profile.api).toBe('webgl2');
  });

  it('reports unknown when the live context hides its identity completely', () => {
    const report: ProbeReport = { lost: 0 };
    const blank = makeFakeGl(report, {
      renderer: '',
      vendor: '',
      maskedRenderer: '',
      maskedVendor: '',
    });
    installProbe(() => blank);

    const profile = detectHardware();

    expect(profile.class).toBe('unknown');
    expect(profile.tier).toBe('balanced');
    expect(profile.renderer).toBe('');
    expect(profile.vendor).toBe('');
    expect(report.lost).toBe(1);
  });

  it('tolerates getParameter throwing while reading the masked renderer', () => {
    const report: ProbeReport = { lost: 0 };
    const broken = makeFakeGl(report, { debugInfo: false, throwOnRenderer: true, maskedVendor: '' });
    installProbe(() => broken);

    const profile = detectHardware();

    expect(profile.api).toBe('webgl2');
    expect(profile.renderer).toBe('');
    expect(profile.class).toBe('unknown');
    expect(report.lost).toBe(1);
  });

  it('reports unavailable (api none, tier none) when WebGL2 cannot be created at all', () => {
    const harness = installProbe(() => null);

    const profile = detectHardware();

    expect(harness.calls).toHaveLength(2);
    expect(harness.calls[0].attrs).toMatchObject({ powerPreference: 'high-performance' });
    expect(profile.class).toBe('unavailable');
    expect(profile.tier).toBe('none');
    expect(profile.api).toBe('none');
    expect(profile.gpuAvailable).toBe(false);
    expect(profile.hardwareAccelerated).toBe(false);
    expect(profile.powerPreference).toBe('high-performance');
    expect(profile.maxTextureSize).toBe(0);
    expect(profile.renderer).toBe('');
    expect(profile.vendor).toBe('');
    expect(profile.webgpuAvailable).toBe(false);
    expect(profile.reason.length).toBeGreaterThan(0);
  });

  it('caches the probe: repeated calls share one frozen profile and do not re-probe', () => {
    const report: ProbeReport = { lost: 0 };
    const rtx = makeFakeGl(report, { renderer: 'NVIDIA GeForce RTX 3080', vendor: 'NVIDIA' });
    const harness = installProbe(() => rtx);

    const first = detectHardware();
    const second = detectHardware();
    const third = detectHardware();

    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(harness.calls).toHaveLength(1);
    expect(report.lost).toBe(1);
  });

  it('clearHardwareCache() forces a fresh probe', () => {
    const firstReport: ProbeReport = { lost: 0 };
    installProbe(() => makeFakeGl(firstReport, { renderer: 'NVIDIA GeForce RTX 3080' }));
    const first = detectHardware();
    expect(first.class).toBe('hardware');

    clearHardwareCache();

    const secondReport: ProbeReport = { lost: 0 };
    const harness = installProbe((index) =>
      index === 0 ? null : makeFakeGl(secondReport, { renderer: SWIFTSHADER }),
    );
    const second = detectHardware();

    expect(second).not.toBe(first);
    expect(second.class).toBe('software');
    expect(harness.calls).toHaveLength(2);
    expect(secondReport.lost).toBe(1);
  });

  it('reads webgpuAvailable from navigator.gpu without switching renderers', () => {
    vi.stubGlobal('navigator', { gpu: {} });
    const report: ProbeReport = { lost: 0 };
    installProbe(() => makeFakeGl(report, { renderer: 'NVIDIA GeForce RTX 3080' }));

    const profile = detectHardware();

    expect(profile.webgpuAvailable).toBe(true);
    expect(profile.api).toBe('webgl2');
    expect(profile.class).toBe('hardware');
  });

  it('survives a document.createElement failure as unavailable', () => {
    vi.stubGlobal('document', {
      createElement(): unknown {
        throw new Error('no canvas');
      },
    });
    const profile = detectHardware();
    expect(profile.class).toBe('unavailable');
    expect(profile.api).toBe('none');
  });
});

describe('readRendererIdentity', () => {
  it('prefers the unmasked strings from WEBGL_debug_renderer_info', () => {
    const report: ProbeReport = { lost: 0 };
    const gl = makeFakeGl(report, {
      renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3080)',
      vendor: 'Google Inc. (NVIDIA)',
    });
    expect(readRendererIdentity(gl)).toEqual({
      renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3080)',
      vendor: 'Google Inc. (NVIDIA)',
    });
  });

  it('falls back to RENDERER/VENDOR when the debug extension is missing', () => {
    const report: ProbeReport = { lost: 0 };
    const gl = makeFakeGl(report, {
      debugInfo: false,
      maskedRenderer: 'WebKit WebGL',
      maskedVendor: 'WebKit',
    });
    expect(readRendererIdentity(gl)).toEqual({ renderer: 'WebKit WebGL', vendor: 'WebKit' });
  });

  it('sanitises control characters and bounds the reported length', () => {
    const report: ProbeReport = { lost: 0 };
    const long = `  NVIDIA\nGeForce\tRTX  3080 ${'x'.repeat(400)}`;
    const gl = makeFakeGl(report, { renderer: long, vendor: 'NVIDIA\nCorporation' });
    const identity = readRendererIdentity(gl);
    expect(identity.renderer).toContain('NVIDIA GeForce RTX 3080');
    expect(identity.renderer).not.toContain('\n');
    expect(identity.renderer).not.toContain('\t');
    expect(identity.renderer.length).toBeLessThanOrEqual(240);
    expect(identity.vendor).toBe('NVIDIA Corporation');
  });
});

/* ------------------------------------------------------------------ */
/* Node / no-DOM fallback + cache                                      */
/* ------------------------------------------------------------------ */

describe('Node / no-DOM fallback', () => {
  it('returns a safe unavailable profile without a DOM', () => {
    expect(typeof document).toBe('undefined');
    const profile = detectHardware();
    expect(profile.class).toBe('unavailable');
    expect(profile.gpuAvailable).toBe(false);
    expect(profile.tier).toBe('none');
    expect(profile.vendor).toBe('');
    expect(profile.renderer).toBe('');
    expect(profile.api).toBe('none');
    expect(profile.hardwareAccelerated).toBe(false);
    expect(profile.powerPreference).toBe('high-performance');
    expect(profile.maxTextureSize).toBe(0);
    expect(profile.webgpuAvailable).toBe(false);
    expect(profile.reason.length).toBeGreaterThan(0);
    expect(profile.reason.toLowerCase()).toContain('dom');
  });

  it('caches the unavailable profile and clearHardwareCache() resets it', () => {
    const first = detectHardware();
    expect(detectHardware()).toBe(first);
    expect(Object.isFrozen(first)).toBe(true);
    clearHardwareCache();
    const second = detectHardware();
    expect(second).not.toBe(first);
    expect(second).toEqual(first);
  });
});

/* ------------------------------------------------------------------ */
/* Quality thresholds + reconciliation                                 */
/* ------------------------------------------------------------------ */

describe('quality helpers', () => {
  it('maps classes to the effective quality mode', () => {
    expect(hardwareQuality({ class: 'hardware' })).toBe('hardware');
    expect(hardwareQuality({ class: 'software' })).toBe('software');
    expect(hardwareQuality({ class: 'unavailable' })).toBe('unavailable');
    // A live context with no identity still uses the GPU-quality path.
    expect(hardwareQuality({ class: 'unknown' })).toBe('hardware');
  });

  it('caps DPR at 2 wide, 1.5 compact hardware, and 1.5/1.25 on software', () => {
    expect(pixelRatioCap('hardware', false)).toBe(2);
    expect(pixelRatioCap('hardware', true)).toBe(1.5);
    expect(pixelRatioCap('software', true)).toBe(1.5);
    expect(pixelRatioCap('software', false)).toBe(1.25);
    expect(pixelRatioCap('unavailable', false)).toBe(2);
  });

  it('uses 2048 wide / 1024 compact hardware shadows, and 1024 on software', () => {
    expect(shadowMapSize('hardware')).toBe(2048);
    expect(shadowMapSize('hardware', true)).toBe(1024);
    expect(shadowMapSize('software')).toBe(1024);
    expect(shadowMapSize('unavailable')).toBe(2048);
  });
});

function fakeProfile(renderer: string, vendor?: string): HardwareProfile {
  const base = classifyRenderer(renderer, vendor);
  return Object.freeze({
    ...base,
    renderer,
    api: 'webgl2' as const,
    powerPreference: 'high-performance' as const,
    maxTextureSize: 8192,
    webgpuAvailable: false,
  });
}

describe('reconcileHardware — probe vs real renderer', () => {
  it('degrades to software when the real context is a software renderer but the probe was not', () => {
    const probe = fakeProfile('NVIDIA GeForce RTX 3080', 'NVIDIA');
    expect(probe.class).toBe('hardware');

    const effective = reconcileHardware(probe, SWIFTSHADER, 'Google Inc. (Google)');

    expect(effective).not.toBe(probe);
    expect(effective.class).toBe('software');
    expect(effective.tier).toBe('low');
    expect(effective.gpuAvailable).toBe(false);
    expect(effective.hardwareAccelerated).toBe(false);
    expect(effective.api).toBe('webgl2');
    expect(effective.powerPreference).toBe('high-performance');
    expect(effective.renderer).toContain('SwiftShader');
    expect(effective.vendor).toBe('Google Inc. (Google)');
    expect(hardwareQuality(effective)).toBe('software');
    expect(effective.reason.toLowerCase()).toContain('software');
    expect(effective.reason.toLowerCase()).toContain('fallback');
  });

  it('degrades from an unknown probe when the real renderer names software', () => {
    const probe = fakeProfile('', '');
    expect(probe.class).toBe('unknown');
    const effective = reconcileHardware(probe, 'llvmpipe (LLVM 15.0.7, 256 bits)', 'Mesa');
    expect(effective.class).toBe('software');
    expect(effective.tier).toBe('low');
    expect(effective.renderer).toContain('llvmpipe');
  });

  it('never upgrades a software probe even if the real renderer string looks like hardware', () => {
    const probe = fakeProfile(SWIFTSHADER, 'Google Inc. (Google)');
    const effective = reconcileHardware(probe, 'NVIDIA GeForce RTX 3080', 'NVIDIA');
    expect(effective).toBe(probe);
    expect(effective.class).toBe('software');
  });

  it('keeps the probe when the real renderer agrees or is masked', () => {
    const hardware = fakeProfile('NVIDIA GeForce RTX 3080', 'NVIDIA');
    expect(reconcileHardware(hardware, 'NVIDIA GeForce RTX 3080', 'NVIDIA')).toBe(hardware);

    const masked = fakeProfile('NVIDIA GeForce RTX 3080', 'NVIDIA');
    // An empty identity is not a software signal: keep the probe's result.
    expect(reconcileHardware(masked, '', '')).toBe(masked);
    // A masked "WebKit WebGL" real string is not software either.
    expect(reconcileHardware(masked, 'WebKit WebGL', 'WebKit')).toBe(masked);

    const software = fakeProfile(SWIFTSHADER);
    expect(reconcileHardware(software, '', '')).toBe(software);
  });
});

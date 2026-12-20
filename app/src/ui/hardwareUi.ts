import { hardwareQuality } from '../platform/hardware';
import type { HardwareProfile, HardwareQuality } from '../platform/hardware';

/**
 * Honest copy for the Settings "Detected hardware" row and the Lobby badge.
 * Derived from the shared probe (platform/hardware.ts) — the same probe the
 * scene uses — so the UI never claims a GPU path the scene is not taking.
 */
export interface HardwareCopy {
  quality: HardwareQuality;
  /** "GPU acceleration" | "Software fallback" | "WebGL unavailable" */
  status: string;
  /** e.g. "Low tier · software quality" (shown as hardware-tier). */
  tier: string;
  /** Raw tier value for data attributes/tests. */
  tierValue: string;
  /** Renderer / vendor identity as exposed by the browser (sanitized by the probe). */
  renderer: string;
  vendor: string;
  /** One-line factual explanation, safe to show as-is or alongside our copy. */
  explanation: string;
  /** Compact Lobby badge: "GPU · NVIDIA …" / "Software WebGL fallback" / "WebGL unavailable". */
  badge: string;
  /** True when the 3D scene can run at all (hardware, software or unknown). */
  sceneAvailable: boolean;
}

function shorten(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

export function hardwareCopy(profile: HardwareProfile): HardwareCopy {
  const quality = hardwareQuality(profile);
  const renderer = profile.renderer !== '' ? profile.renderer : 'Renderer not exposed by this browser';
  const vendor = profile.vendor !== '' ? profile.vendor : '';
  const identity = vendor !== '' && !renderer.toLowerCase().includes(vendor.toLowerCase()) ? `${vendor} · ${renderer}` : renderer;

  if (quality === 'hardware') {
    return {
      quality,
      status: 'GPU acceleration',
      tier: `${profile.tier} tier · hardware quality`,
      tierValue: profile.tier,
      renderer,
      vendor,
      explanation:
        'Using the GPU via WebGL2 with a high-performance preference. The scene starts with full effects and orbit inertia; compact/touch screens lower the render scale and shadow-map size, and sustained slow animation frames trigger an automatic adaptive reduction (render scale, shadows, highlight motion, orbit inertia).',
      badge: `GPU · ${shorten(identity, 44)}`,
      sceneAvailable: true,
    };
  }
  if (quality === 'software') {
    return {
      quality,
      status: 'Software fallback',
      tier: `${profile.tier} tier · software quality`,
      tierValue: profile.tier,
      renderer,
      vendor,
      explanation:
        'No hardware GPU is available to this browser, so the table runs on software WebGL2 with reduced effects (lower pixel ratio, smaller shadows, static highlights, no orbit inertia).',
      badge: 'Software WebGL fallback',
      sceneAvailable: true,
    };
  }
  return {
    quality,
    status: 'WebGL unavailable',
    tier: 'none',
    tierValue: profile.tier,
    renderer,
    vendor,
    explanation:
      'WebGL2 is unavailable in this browser, so the 3D table cannot start. The rest of the app (profiles, saved tables, settings) still works.',
    badge: 'WebGL unavailable',
    sceneAvailable: false,
  };
}

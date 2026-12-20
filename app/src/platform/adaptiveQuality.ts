/**
 * Adaptive quality for the 3D table.
 *
 * `renderer.render()` wall time only measures command submission, not GPU
 * work. This monitor instead uses real animation frame intervals (from the
 * rAF timestamp) and, where the browser exposes it, GPU time from
 * EXT_disjoint_timer_query_webgl2. Slow animation time accumulates across
 * short rolls so a slow GPU is caught without needing one long continuous
 * animation; after enough slow time the scene lowers its effective quality
 * (render scale, shadow map, highlight animation and orbit inertia) without
 * changing the honestly-reported hardware profile.
 */

export type AdaptiveQualityMode = 'full' | 'reduced';

export interface AdaptiveQualityState {
  mode: AdaptiveQualityMode;
  /** EMA of animation frame intervals in ms, or null until measured. */
  frameMs: number | null;
  /** EMA of GPU render time in ms, or null when the timer extension is unavailable. */
  gpuMs: number | null;
  /** Human-readable explanation for the current mode. */
  reason: string;
}

/** Below ~33 fps (60 Hz target) counts as a missed frame. */
export const ADAPTIVE_FRAME_TARGET_MS = 30;
/** A GPU render costing more than this is slow regardless of rAF pacing. */
export const ADAPTIVE_GPU_TARGET_MS = 30;
/** Cumulative slow animation time before quality is reduced. */
export const ADAPTIVE_SUSTAIN_MS = 2500;
/** Legal-move highlight pulse at normal focus/power. */
export const HIGHLIGHT_PULSE_MS = 55;
/** Slower highlight pulse when the tab is unfocused or the battery is low. */
export const HIGHLIGHT_PULSE_SLOW_MS = 250;

/** Pulse interval for the highlight animation; slower when attention or power is limited. */
export function highlightPulseMs(focused: boolean, lowPower: boolean): number {
  return focused && !lowPower ? HIGHLIGHT_PULSE_MS : HIGHLIGHT_PULSE_SLOW_MS;
}
const EMA_ALPHA = 0.2;
const MAX_SAMPLE_MS = 1000;

const roundMs = (value: number | null): number | null =>
  value === null ? null : Math.round(value * 10) / 10;

export class AdaptiveQualityMonitor {
  private frameMs: number | null = null;
  private gpuMs: number | null = null;
  private slowMs = 0;
  private reduced = false;

  get mode(): AdaptiveQualityMode {
    return this.reduced ? 'reduced' : 'full';
  }

  get frameAverageMs(): number | null {
    return this.frameMs;
  }

  get gpuAverageMs(): number | null {
    return this.gpuMs;
  }

  /** Record an animation frame interval. Returns true when this sample reduces quality. */
  observeFrame(intervalMs: number): boolean {
    if (this.reduced || !Number.isFinite(intervalMs) || intervalMs <= 0) return false;
    const sample = Math.min(intervalMs, MAX_SAMPLE_MS);
    this.frameMs = this.frameMs === null ? sample : this.frameMs + (sample - this.frameMs) * EMA_ALPHA;
    return this.evaluate(sample);
  }

  /** Record a GPU render measurement (ms). Returns true when this sample reduces quality. */
  observeGpu(gpuMs: number): boolean {
    if (this.reduced || !Number.isFinite(gpuMs) || gpuMs <= 0) return false;
    const sample = Math.min(gpuMs, MAX_SAMPLE_MS);
    this.gpuMs = this.gpuMs === null ? sample : this.gpuMs + (sample - this.gpuMs) * EMA_ALPHA;
    // When the frame EMA is already slow, count only the frame interval to
    // avoid double-counting the same frame; GPU time adds evidence otherwise.
    return this.evaluate(this.frameIsSlow() ? 0 : sample);
  }

  state(): AdaptiveQualityState {
    const frame = roundMs(this.frameMs);
    const gpu = roundMs(this.gpuMs);
    if (!this.reduced) {
      return {
        mode: 'full',
        frameMs: frame,
        gpuMs: gpu,
        reason: 'monitoring animation frame pacing',
      };
    }
    const parts: string[] = [];
    if (frame !== null && frame > ADAPTIVE_FRAME_TARGET_MS) parts.push(`frame interval ${frame} ms`);
    if (gpu !== null && gpu > ADAPTIVE_GPU_TARGET_MS) parts.push(`GPU time ${gpu} ms`);
    return {
      mode: 'reduced',
      frameMs: frame,
      gpuMs: gpu,
      reason:
        parts.length > 0
          ? `sustained slow animations (${parts.join(', ')})`
          : 'sustained slow animations',
    };
  }

  private frameIsSlow(): boolean {
    return this.frameMs !== null && this.frameMs > ADAPTIVE_FRAME_TARGET_MS;
  }

  private gpuIsSlow(): boolean {
    return this.gpuMs !== null && this.gpuMs > ADAPTIVE_GPU_TARGET_MS;
  }

  private evaluate(weightMs: number): boolean {
    if (weightMs <= 0) return false;
    if (this.frameIsSlow() || this.gpuIsSlow()) {
      this.slowMs += weightMs;
      if (this.slowMs >= ADAPTIVE_SUSTAIN_MS) {
        this.reduced = true;
        return true;
      }
      return false;
    }
    // Recover slowly when animation frames are healthy again.
    this.slowMs = Math.max(0, this.slowMs - weightMs);
    return false;
  }
}

import { describe, expect, it } from 'vitest';
import {
  ADAPTIVE_FRAME_TARGET_MS,
  AdaptiveQualityMonitor,
  HIGHLIGHT_PULSE_MS,
  HIGHLIGHT_PULSE_SLOW_MS,
  highlightPulseMs,
} from '../src/platform/adaptiveQuality';

const frames = (monitor: AdaptiveQualityMonitor, intervalMs: number, count: number): boolean => {
  let reduced = false;
  for (let i = 0; i < count; i += 1) {
    reduced = monitor.observeFrame(intervalMs) || reduced;
  }
  return reduced;
};

describe('AdaptiveQualityMonitor', () => {
  it('starts in full quality and stays full at a steady 60 Hz', () => {
    const monitor = new AdaptiveQualityMonitor();
    expect(monitor.state()).toMatchObject({ mode: 'full', frameMs: null, gpuMs: null });
    expect(frames(monitor, 1000 / 60, 360)).toBe(false);
    expect(monitor.mode).toBe('full');
    expect(monitor.frameAverageMs).toBeCloseTo(1000 / 60, 1);
  });

  it('does not reduce for a brief slow spell that recovers', () => {
    const monitor = new AdaptiveQualityMonitor();
    expect(frames(monitor, 40, 30)).toBe(false);
    expect(frames(monitor, 16.7, 240)).toBe(false);
    expect(monitor.mode).toBe('full');
  });

  it('accumulates slow animation time across short rolls', () => {
    const monitor = new AdaptiveQualityMonitor();
    expect(frames(monitor, 40, 20)).toBe(false); // ~0.8s roll
    // Idle gaps deliver no animation samples, so the slow time is retained.
    expect(frames(monitor, 40, 20)).toBe(false); // another ~0.8s roll
    expect(frames(monitor, 40, 20)).toBe(false); // ~2.4s cumulative
    expect(frames(monitor, 40, 5)).toBe(true); // crosses 2.5s
    const state = monitor.state();
    expect(state.mode).toBe('reduced');
    expect(state.frameMs).toBeGreaterThan(ADAPTIVE_FRAME_TARGET_MS);
    expect(state.reason).toContain('sustained slow animations');
    expect(state.reason).toContain('frame interval');
    expect(monitor.observeFrame(1000)).toBe(false);
  });

  it('accepts a sustained GPU-time signal where timer queries exist', () => {
    const monitor = new AdaptiveQualityMonitor();
    let reduced = false;
    for (let i = 0; i < 70; i += 1) reduced = monitor.observeGpu(42) || reduced;
    expect(reduced).toBe(true);
    expect(monitor.state()).toMatchObject({ mode: 'reduced', gpuMs: 42 });
    expect(monitor.state().reason).toContain('GPU time');
  });

  it('slows the highlight pulse when unfocused or on low power', () => {
    expect(highlightPulseMs(true, false)).toBe(HIGHLIGHT_PULSE_MS);
    expect(highlightPulseMs(false, false)).toBe(HIGHLIGHT_PULSE_SLOW_MS);
    expect(highlightPulseMs(true, true)).toBe(HIGHLIGHT_PULSE_SLOW_MS);
    expect(highlightPulseMs(false, true)).toBe(HIGHLIGHT_PULSE_SLOW_MS);
  });

  it('ignores invalid samples', () => {
    const monitor = new AdaptiveQualityMonitor();
    expect(monitor.observeFrame(0)).toBe(false);
    expect(monitor.observeFrame(Number.NaN)).toBe(false);
    expect(monitor.observeGpu(-1)).toBe(false);
    expect(monitor.state()).toMatchObject({ frameMs: null, gpuMs: null });
  });
});

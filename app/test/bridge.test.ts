import { describe, expect, it } from 'vitest';
import { createWebBridge } from '../src/platform/bridge';

describe('web PlatformBridge', () => {
  it('exposes all capability adapters', () => {
    const bridge = createWebBridge();
    expect(bridge.storage).toBeDefined();
    expect(bridge.haptics).toBeDefined();
    expect(bridge.share).toBeDefined();
    expect(bridge.deepLinks).toBeDefined();
    expect(bridge.notifications).toBeDefined();
  });

  it('storage falls back to memory when localStorage is absent', () => {
    const bridge = createWebBridge();
    // Node test env: no localStorage, so the in-memory fallback must work.
    bridge.storage.set('k', 'v');
    expect(bridge.storage.get('k')).toBe('v');
    bridge.storage.remove('k');
    expect(bridge.storage.get('k')).toBeNull();
  });

  it('reports unsupported capabilities honestly in node', () => {
    const bridge = createWebBridge();
    expect(bridge.haptics.supported).toBe(false);
    expect(() => bridge.haptics.vibrate(10)).not.toThrow();
    expect(bridge.haptics.vibrate(10)).toBe(false);
  });
});

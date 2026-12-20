/**
 * Lazily loads the 3D scene module. Keeping this in one place lets the Table
 * load the scene on demand while the Lobby can prefetch the same chunk when
 * the browser is idle.
 */
export function loadBoardScene() {
  return import('../../three');
}

/**
 * Starts loading the scene after the current work is done. Returns a cleanup
 * function so an unmount can cancel a pending idle callback.
 */
type IdleWindow = Window & {
  requestIdleCallback?: (callback: IdleRequestCallback, options?: IdleRequestOptions) => number;
  cancelIdleCallback?: (id: number) => void;
};

export function scheduleBoardScenePrefetch(): () => void {
  if (typeof window === 'undefined') return () => {};

  let cancelled = false;
  const run = () => {
    if (!cancelled) void loadBoardScene().catch(() => {});
  };

  const idleWindow = window as IdleWindow;
  if (typeof idleWindow.requestIdleCallback === 'function') {
    const id = idleWindow.requestIdleCallback(run, { timeout: 2000 });
    return () => {
      cancelled = true;
      idleWindow.cancelIdleCallback?.(id);
    };
  }

  const id = window.setTimeout(run, 1500);
  return () => {
    cancelled = true;
    window.clearTimeout(id);
  };
}

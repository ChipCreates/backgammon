import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { TableController, TableView } from '../game/controller';
import { parseRoute } from '../game/router';
import type { Route } from '../game/types';

export type Breakpoint = 'phone' | 'tablet' | 'desktop';

function readBreakpoint(): Breakpoint {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'desktop';
  }
  if (window.matchMedia('(max-width: 719.98px)').matches) {
    return 'phone';
  }
  if (window.matchMedia('(min-width: 1200px)').matches) {
    return 'desktop';
  }
  return 'tablet';
}

/** SWR-like breakpoints: phone < 720, tablet 720–1199, desktop >= 1200. */
export function useBreakpoint(): Breakpoint {
  const [breakpoint, setBreakpoint] = useState<Breakpoint>(readBreakpoint);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') {
      return;
    }
    const phone = window.matchMedia('(max-width: 719.98px)');
    const desktop = window.matchMedia('(min-width: 1200px)');
    const update = () => setBreakpoint(readBreakpoint());
    phone.addEventListener('change', update);
    desktop.addEventListener('change', update);
    update();
    return () => {
      phone.removeEventListener('change', update);
      desktop.removeEventListener('change', update);
    };
  }, []);
  return breakpoint;
}

/** Current hash route (`#/lobby`, `#/table`, `#/settings`; default lobby). */
export function useHashRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseRoute(typeof window === 'undefined' ? '' : window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

/** Subscribe to the controller's immutable view (getSnapshot is cached). */
export function useControllerView(controller: TableController | null): TableView | null {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (controller === null) {
        return () => undefined;
      }
      return controller.subscribe(onChange);
    },
    [controller],
  );
  const getSnapshot = useCallback(() => (controller === null ? null : controller.getView()), [controller]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Track whether a CSS media query matches (for layout-level choices). */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia(query).matches;
  });
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia(query);
    const update = () => setMatches(mq.matches);
    mq.addEventListener('change', update);
    update();
    return () => mq.removeEventListener('change', update);
  }, [query]);
  return matches;
}

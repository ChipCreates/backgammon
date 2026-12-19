import { ROUTES, routeHref } from '../game/router';
import type { Route } from '../game/types';
import { Icon } from './Icon';

const NAV_LABELS: Record<Route, string> = {
  lobby: 'Lobby',
  table: 'Table',
  settings: 'Settings',
};

interface SiteHeaderProps {
  route: Route;
}

/** Brand + pill navigation + honest local-table chip (Lobby and Settings). */
export function SiteHeader({ route }: SiteHeaderProps) {
  return (
    <header className="site-header">
      <a className="brand" href="#/lobby" aria-label="Tavla 3D — lobby">
        <span className="brand-mark" aria-hidden="true">
          <Icon name="brand" size={22} />
        </span>
        <span className="brand-text">
          <span className="brand-name">Tavla 3D</span>
          <span className="brand-sub">A local backgammon table</span>
        </span>
      </a>

      <nav className="site-nav" aria-label="Screens">
        {ROUTES.map((item) => (
          <a
            key={item}
            href={routeHref(item)}
            className={`site-nav-link${route === item ? ' is-active' : ''}`}
            aria-current={route === item ? 'page' : undefined}
          >
            {NAV_LABELS[item]}
          </a>
        ))}
      </nav>

      <div className="site-chip" title="This table is offline and local to this device">
        <span className="site-chip-disc" aria-hidden="true" />
        <span className="site-chip-text">
          <span className="site-chip-title">Local table</span>
          <span className="site-chip-sub">Offline · no account</span>
        </span>
      </div>
    </header>
  );
}

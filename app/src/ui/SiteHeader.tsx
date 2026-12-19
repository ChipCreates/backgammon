import { ROUTES, routeHref } from '../game/router';
import type { Route } from '../game/types';
import { Icon } from './Icon';

const NAV_LABELS: Record<Route, string> = {
  lobby: 'Lobby',
  table: 'Table',
  leaderboard: 'Leaderboards',
  profiles: 'Profiles',
  settings: 'Settings',
  rules: 'Rules',
  about: 'About',
};

interface SiteHeaderProps {
  route: Route;
  /** Name of the active local profile (shown in the profile chip). */
  activeProfileName: string;
}

/** Brand + pill navigation + active-profile chip (Lobby / Profiles / Settings). */
export function SiteHeader({ route, activeProfileName }: SiteHeaderProps) {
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
            data-testid={`nav-${item}`}
          >
            {NAV_LABELS[item]}
          </a>
        ))}
      </nav>

      <a
        className="site-chip profile-chip"
        href="#/profiles"
        data-testid="profile-chip"
        title="Local profile — manage profiles and computer opponents"
        aria-label={`Active local profile: ${activeProfileName}. Manage profiles.`}
      >
        <span className="checker-disc checker-disc--white profile-chip-avatar" aria-hidden="true" />
        <span className="site-chip-text">
          <span className="site-chip-title" data-testid="profile-chip-name">
            {activeProfileName}
          </span>
          <span className="site-chip-sub">Local profile</span>
        </span>
      </a>
    </header>
  );
}

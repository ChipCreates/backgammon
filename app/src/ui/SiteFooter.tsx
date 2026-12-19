import { Icon } from './Icon';

/**
 * Persistent site footer on every non-table screen. Rules and About are not
 * top-nav items; they live here (and in Settings/About cross-links). "Your data"
 * points at the Settings data card (`#/settings`).
 */
export function SiteFooter() {
  return (
    <footer className="site-footer" data-testid="site-footer">
      <div className="site-footer-brand">
        <span className="site-footer-mark" aria-hidden="true">
          <Icon name="brand" size={15} />
        </span>
        <span className="site-footer-name">Tavla 3D</span>
        <span className="site-footer-tag">Local-first backgammon</span>
      </div>
      <nav className="site-footer-nav" aria-label="Help and data">
        <a href="#/rules" data-testid="footer-rules">
          How to play &amp; rules
        </a>
        <a href="#/leaderboard" data-testid="footer-leaderboard">
          Leaderboards
        </a>
        <a href="#/about" data-testid="footer-about">
          About
        </a>
        <a href="#/settings" data-testid="footer-data">
          Your data
        </a>
      </nav>
      <p className="site-footer-note">No accounts · no network · everything stays on this device</p>
    </footer>
  );
}

import type { TableView } from '../../game/controller';
import { checkersOff, pipCount, pipLead } from '../../game/pips';
import type { GameMode, Player } from '../../game/types';
import { nameFor, sideLabel, turnBadgeFor } from './tableUi';

interface PlayerCardProps {
  player: Player;
  view: TableView;
  mode: GameMode;
  variant?: 'full' | 'compact';
}

/**
 * Player card: persona, ivory/ebony checker, pip count + pip lead badge,
 * match score and (when active) the turn badge. No ELO / online claims.
 */
export function PlayerCard({ player, view, mode, variant = 'full' }: PlayerCardProps) {
  const name = nameFor(view, player);
  const pips = pipCount(view.position, player);
  const lead = pipLead(view.position, player);
  const off = checkersOff(view.position, player);
  const score = view.match.score[player === 'white' ? 0 : 1];
  const badge = turnBadgeFor(view, mode, player);
  const isActive = badge !== null;
  const isBot = mode === 'computer' && player === 'black';
  const botLabel = (view.botLevel ?? 'easy').charAt(0).toUpperCase() + (view.botLevel ?? 'easy').slice(1);
  const label = `${name}: ${pips} pips, ${score} match points${badge !== null ? `, ${badge}` : ''}`;

  return (
    <article
      className={`player-card player-card--${player} player-card--${variant}${isActive ? ' is-active' : ''}`}
      data-testid={`player-${player}`}
      aria-label={label}
    >
      <span className={`player-avatar checker-disc checker-disc--${player}`} aria-hidden="true" />
      <div className="player-info">
        <div className="player-name-row">
          <span className="player-name">{name}</span>
          {badge !== null && <span className="turn-badge">{badge}</span>}
          {isBot && variant === 'full' && <span className="player-tag">{botLabel} bot</span>}
        </div>
        <div className="player-meta">
          <span className="player-side mono">{sideLabel(player)}</span>
          <span className="mono pip-count" data-testid={`pip-${player}`}>
            {pips} PIP
          </span>
          {lead > 0 && (
            <span className="mono pip-lead" title="Pips ahead">
              +{lead}
            </span>
          )}
          {off > 0 && <span className="mono off-count">{off} off</span>}
        </div>
      </div>
      <div className="player-score" aria-hidden="true">
        {variant === 'full' && <span className="score-label">SCORE</span>}
        <span className="score-value mono" data-testid={`score-${player}`}>
          {score}
        </span>
      </div>
    </article>
  );
}

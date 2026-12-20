import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { playSfx } from '../audio/sfx';
import type { TableController, TableView } from '../game/controller';
import { getFixture } from '../game/fixtures';
import { isHit, sameLocation } from '../game/notation';
import { CAMERA_LABELS, type Settings as SettingsState } from '../game/settings';
import type { CameraPreset, Location, Move, ReplayFrame, Route } from '../game/types';
import { wasmErrorMessage } from '../wasm/game';
import { DiceReadout } from './Dice';
import { Icon } from './Icon';
import { useBreakpoint, useMediaQuery } from './hooks';
import { ActionButtons, BearOffButton } from './table/ActionBar';
import { BoardStage } from './table/BoardStage';
import { CubeCard, CubeOfferTile, CubePrompt } from './table/CubePrompt';
import { GameOverOverlay } from './table/GameOverOverlay';
import { HistoryList } from './table/HistoryList';
import { MovesPanel } from './table/MovesPanel';
import { PlayerCard } from './table/PlayerCard';
import { ReplayOverlay } from './table/ReplayOverlay';
import { offMovesFor, primaryActionFor, statusTextFor } from './table/tableUi';
import type { AdaptiveQualityState } from '../platform/adaptiveQuality';

const CAMERA_ORDER: CameraPreset[] = ['iso', 'top', 'low'];

function nextCamera(current: CameraPreset): CameraPreset {
  return CAMERA_ORDER[(CAMERA_ORDER.indexOf(current) + 1) % CAMERA_ORDER.length] ?? 'iso';
}

interface TableProps {
  controller: TableController;
  view: TableView;
  settings: SettingsState;
  onSettingsChange: (patch: Partial<SettingsState>) => void;
  onNavigate: (route: Route) => void;
  onAdaptiveQuality?: (state: AdaptiveQualityState) => void;
}

interface TopbarProps {
  variant: 'desktop' | 'tablet' | 'phone';
  camera: CameraPreset;
  sound: boolean;
  mode: TableView['mode'];
  target: number;
  gameNumber: number;
  fixtureLabel: string | null;
  crawfordGame: boolean;
  jacoby: boolean;
  botLevel: string;
  onCamera: () => void;
  onSound: () => void;
}

function Topbar({ variant, camera, sound, mode, target, gameNumber, fixtureLabel, crawfordGame, jacoby, botLevel, onCamera, onSound }: TopbarProps) {
  const levelLabel = botLevel.charAt(0).toUpperCase() + botLevel.slice(1);
  const modeLabel = mode === 'computer' ? `${levelLabel} computer` : 'Two players';
  return (
    <header className={`table-topbar table-topbar--${variant}`}>
      <div className="table-topbar-left">
        <a className="icon-btn" href="#/lobby" aria-label="Back to lobby" title="Back to lobby">
          <Icon name="home" size={18} />
        </a>
        <div className="table-title-block">
          <h1 className="table-title">Tabula</h1>
          <p className="table-sub" title={fixtureLabel !== null ? `Test fixture: ${fixtureLabel}` : undefined}>
            {fixtureLabel !== null ? `Test fixture: ${fixtureLabel} · ` : ''}
            {modeLabel} · Match to {target} · Game {gameNumber}
            {crawfordGame ? ' · Crawford game' : ''}
            {jacoby ? ' · Jacoby' : ''}
          </p>
        </div>
      </div>
      <div className="table-topbar-right">
        <button
          type="button"
          className={variant === 'desktop' ? 'btn btn--secondary btn--pill camera-btn' : 'icon-btn camera-btn'}
          data-testid="camera-toggle"
          onClick={onCamera}
          aria-label={`Camera angle: ${CAMERA_LABELS[camera]}. Switch camera angle`}
          title={`Switch camera angle (current: ${CAMERA_LABELS[camera]})`}
        >
          <Icon name="camera" size={18} />
          {variant === 'desktop' ? <span>{CAMERA_LABELS[camera]}</span> : null}
        </button>
        <button
          type="button"
          className="icon-btn"
          data-testid="sound-toggle"
          aria-pressed={sound}
          aria-label={sound ? 'Mute table sound' : 'Unmute table sound'}
          title={sound ? 'Mute table sound' : 'Unmute table sound'}
          onClick={onSound}
        >
          <Icon name={sound ? 'volume' : 'volumeOff'} size={18} />
        </button>
        <a className="icon-btn" href="#/settings" data-testid="table-settings-link" aria-label="Table settings" title="Table settings">
          <Icon name="sliders" size={18} />
        </a>
      </div>
    </header>
  );
}

/**
 * The Table screen. Hosts the board scene, the HUD (players, cube, moves,
 * history, dice, status), undo, camera/sound toggles and the automatic casual
 * computer. Three layout variants: desktop (side inspector), tablet
 * (scoreboard + dock), phone (stacked strips).
 */
export function Table({ controller, view, settings, onSettingsChange, onNavigate, onAdaptiveQuality }: TableProps) {
  const breakpoint = useBreakpoint();
  const systemReduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const reduceMotion = settings.reduceMotion || systemReduceMotion;
  const mode = view.mode;
  const sound = settings.sound;

  const [selectedFrom, setSelectedFrom] = useState<Location | null>(null);
  const [movesOpen, setMovesOpen] = useState(false);
  const [camera, setCamera] = useState<CameraPreset>(settings.camera);
  const [boardReady, setBoardReady] = useState(false);
  const [boardError, setBoardError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [replayFrames, setReplayFrames] = useState<ReplayFrame[] | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [dismissedGameOverKey, setDismissedGameOverKey] = useState<string | null>(null);

  // Bear-off affordance: prefer the off moves from the selected source, but
  // also expose any legal bear-off so it is reachable from the keyboard and
  // the accessible move path without a canvas selection.
  const selectedOffMoves = offMovesFor(view, selectedFrom);
  const offMoves = selectedOffMoves.length > 0 ? selectedOffMoves : view.legalMoves.filter((move) => move.to.kind === 'off');
  const fixture = getFixture(view.fixture);
  const fixtureLabel = fixture !== null ? fixture.label : null;
  const primary = useMemo(() => primaryActionFor(view, mode), [view, mode]);
  const status = statusTextFor(view, mode, selectedFrom);

  const gameOverKey =
    view.phase.kind === 'gameover' && view.result !== null
      ? `${view.gameNumber}:${view.matchOver ? 'm' : 'g'}:${view.result.winner}:${view.result.points}:${view.gameOverReason ?? ''}`
      : null;
  const showGameOver = gameOverKey !== null && dismissedGameOverKey !== gameOverKey;

  const stageNonce = settings.diceAnimation && !reduceMotion ? view.diceNonce : 0;
  const sceneInteractive =
    !view.botTurn &&
    view.phase.kind !== 'cubeoffered' &&
    view.phase.kind !== 'gameover' &&
    !showGameOver;

  const reportError = useCallback(
    (error: unknown) => {
      setActionError(wasmErrorMessage(error));
      playSfx('error', sound);
    },
    [sound],
  );

  const run = useCallback(
    (action: () => void) => {
      try {
        setActionError(null);
        action();
      } catch (error) {
        reportError(error);
      }
    },
    [reportError],
  );

  // A view change means the game advanced: selection never survives an action.
  useEffect(() => {
    setSelectedFrom(null);
    setHint(null);
  }, [view]);

  // A new camera default (from Settings) applies when it changes.
  useEffect(() => {
    setCamera(settings.camera);
  }, [settings.camera]);

  // Close the Moves drawer when a reply is pending or the game has ended.
  useEffect(() => {
    if (view.phase.kind === 'gameover' || view.phase.kind === 'cubeoffered') {
      setMovesOpen(false);
    }
  }, [view.phase.kind, view.gameNumber]);

  // A dismissed game-over overlay comes back for the next finished game (and
  // after undo -> replay of the same ending).
  useEffect(() => {
    if (gameOverKey === null) {
      setDismissedGameOverKey(null);
    }
  }, [gameOverKey]);

  // Auto-dismiss a transient error toast.
  useEffect(() => {
    if (actionError === null) {
      return undefined;
    }
    const timer = window.setTimeout(() => setActionError(null), 6000);
    return () => window.clearTimeout(timer);
  }, [actionError]);

  // The win chime fires once when a game ends (not for a declined double,
  // which has its own sound, and not when a saved game-over state is loaded).
  const winKeyRef = useRef<string | null>(gameOverKey);
  useEffect(() => {
    const previous = winKeyRef.current;
    winKeyRef.current = gameOverKey;
    if (gameOverKey !== null && previous !== gameOverKey && view.gameOverReason !== 'decline') {
      playSfx('win', sound);
    }
  }, [gameOverKey, view.gameOverReason, sound]);

  // Casual computer: one automatic action per timer tick.
  useEffect(() => {
    if (!view.botTurn) {
      return undefined;
    }
    const delay = view.phase.kind === 'cubeoffered' ? 900 : view.phase.kind === 'preroll' ? 650 : 520;
    const timer = window.setTimeout(() => {
      try {
        const action = controller.botAct();
        if (action === 'roll') {
          playSfx('roll', sound);
        } else if (action === 'move') {
          playSfx('move', sound);
        } else if (action === 'pass') {
          playSfx('pass', sound);
        } else if (action === 'accept') {
          playSfx('accept', sound);
        } else if (action === 'offer') {
          playSfx('cube', sound);
        } else if (action === 'decline') {
          playSfx('decline', sound);
        }
      } catch (error) {
        reportError(error);
      }
    }, delay);
    return () => window.clearTimeout(timer);
  }, [view, controller, sound, reportError]);

  const applyMove = useCallback(
    (move: Move) => {
      run(() => {
        const hit = isHit(view.position, move);
        const toOff = move.to.kind === 'off';
        const fromBar = move.from.kind === 'bar';
        const applied = controller.move(move);
        if (!applied) {
          return;
        }
        setSelectedFrom(null);
        if (hit) {
          playSfx('hit', sound);
        } else if (toOff) {
          playSfx('bearoff', sound);
        } else if (fromBar) {
          playSfx('enter', sound);
        } else {
          playSfx('move', sound);
        }
      });
    },
    [controller, run, sound, view.position],
  );

  const handleSelect = useCallback(
    (from: Location | null) => {
      if (from === null) {
        setSelectedFrom(null);
        return;
      }
      if (!view.legalMoves.some((move) => sameLocation(move.from, from))) {
        setSelectedFrom(null);
        return;
      }
      setSelectedFrom(from);
      playSfx('click', sound);
    },
    [sound, view.legalMoves],
  );

  const handleRollOpening = useCallback(() => {
    run(() => {
      const before = controller.getView().phase.kind;
      controller.rollOpening();
      if (controller.getView().phase.kind !== before) {
        playSfx('roll', sound);
        setSelectedFrom(null);
      }
    });
  }, [controller, run, sound]);

  const handleRoll = useCallback(() => {
    run(() => {
      const before = controller.getView().phase.kind;
      controller.roll();
      if (controller.getView().phase.kind !== before) {
        playSfx('roll', sound);
        setSelectedFrom(null);
      }
    });
  }, [controller, run, sound]);

  const handlePass = useCallback(() => {
    run(() => {
      controller.pass();
      playSfx('pass', sound);
    });
  }, [controller, run, sound]);

  const handleOffer = useCallback(() => {
    run(() => {
      controller.offerDouble();
      playSfx('cube', sound);
    });
  }, [controller, run, sound]);

  const handleAccept = useCallback(() => {
    run(() => {
      controller.acceptDouble();
      playSfx('accept', sound);
    });
  }, [controller, run, sound]);

  const handleDecline = useCallback(() => {
    run(() => {
      controller.declineDouble();
      playSfx('decline', sound);
    });
  }, [controller, run, sound]);

  const handleUndo = useCallback(() => {
    run(() => {
      if (controller.undo()) {
        playSfx('undo', sound);
        setSelectedFrom(null);
      }
    });
  }, [controller, run, sound]);

  const handleNextGame = useCallback(() => {
    run(() => {
      controller.nextGame();
      playSfx('click', sound);
      setSelectedFrom(null);
      setMovesOpen(false);
      setDismissedGameOverKey(null);
    });
  }, [controller, run, sound]);

  const handleCamera = useCallback(() => {
    setCamera((current) => nextCamera(current));
    playSfx('click', sound);
  }, [sound]);

  const handleToggleSound = useCallback(() => {
    const next = !settings.sound;
    if (next) {
      playSfx('click', true);
    }
    onSettingsChange({ sound: next });
  }, [onSettingsChange, settings.sound]);

  const handleToggleMoves = useCallback(() => {
    setMovesOpen((open) => !open);
    playSfx('click', sound);
  }, [sound]);

  const handleCloseMoves = useCallback(() => {
    setMovesOpen(false);
  }, []);

  const handleReplay = useCallback(() => {
    try {
      const frames = controller.replay();
      if (frames.length > 0) setReplayFrames(frames);
    } catch (error) {
      reportError(error);
    }
  }, [controller, reportError]);

  const handleReview = useCallback(() => {
    if (gameOverKey !== null) {
      setDismissedGameOverKey(gameOverKey);
    }
  }, [gameOverKey]);

  const handleLobby = useCallback(() => {
    onNavigate('lobby');
  }, [onNavigate]);

  const handleHint = useCallback(() => {
    try {
      setActionError(null);
      setHint(controller.hint());
    } catch (error) {
      reportError(error);
    }
  }, [controller, reportError]);

  const handlePrimary = useCallback(() => {
    switch (primary.kind) {
      case 'roll-opening':
        handleRollOpening();
        break;
      case 'roll':
        handleRoll();
        break;
      case 'pass':
        handlePass();
        break;
      case 'accept':
        handleAccept();
        break;
      case 'next':
        handleNextGame();
        break;
      default:
        break;
    }
  }, [handleAccept, handleNextGame, handlePass, handleRoll, handleRollOpening, primary.kind]);

  const handleReady = useCallback(() => {
    setBoardReady(true);
    setBoardError(null);
  }, []);

  const handleSceneError = useCallback((message: string) => {
    setBoardReady(false);
    setBoardError(message);
  }, []);

  // Keyboard: Escape closes/deselects, B bears off, M toggles Moves.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target !== null) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
          return;
        }
      }
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (event.key === 'Escape') {
        if (movesOpen) {
          setMovesOpen(false);
        } else if (showGameOver) {
          if (gameOverKey !== null) {
            setDismissedGameOverKey(gameOverKey);
          }
        } else if (selectedFrom !== null) {
          setSelectedFrom(null);
        }
        return;
      }
      if (event.key === 'b' || event.key === 'B' || event.key === 'Backspace') {
        if (offMoves.length > 0) {
          event.preventDefault();
          applyMove(offMoves[0] as Move);
        }
        return;
      }
      if (event.key === 'm' || event.key === 'M') {
        setMovesOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleBearOff = useCallback(
    (move: Move) => {
      applyMove(move);
    },
    [applyMove],
  );

  const movesPanel = (includeHistory: boolean): ReactNode =>
    movesOpen ? (
      <MovesPanel
        view={view}
        mode={mode}
        selectedFrom={selectedFrom}
        includeHistory={includeHistory}
        onClose={handleCloseMoves}
        onMove={applyMove}
        onRollOpening={handleRollOpening}
        onRoll={handleRoll}
        onPass={handlePass}
        onAcceptDouble={handleAccept}
        onDeclineDouble={handleDecline}
        onNextGame={handleNextGame}
      />
    ) : null;

  const renderStage = (includeHistory: boolean): ReactNode => (
    <div className="stage-wrap" data-testid="board-stage">
      <BoardStage
        position={view.position}
        legalMoves={view.legalMoves}
        selectedFrom={selectedFrom}
        onSelect={handleSelect}
        onMove={applyMove}
        dice={view.lastRoll}
        diceNonce={stageNonce}
        cubeValue={view.position.cube.value}
        cameraPreset={camera}
        interactive={sceneInteractive}
        shadows={settings.shadows}
        toneMapping={settings.toneMapping}
        highlights={settings.highlights}
        onReady={handleReady}
        onError={handleSceneError}
        onAdaptiveQuality={onAdaptiveQuality}
        reduceMotion={reduceMotion}
      />
      {!boardReady && boardError === null && (
        <div className="stage-loading" aria-hidden="true">
          <span className="stage-loading-ring" />
          <span>Lighting the table…</span>
        </div>
      )}
      {boardError !== null && (
        <div className="stage-error" role="alert">
          <span className="stage-error-title">3D table unavailable</span>
          <span className="stage-error-body">
            {boardError}. You can still play from the Moves panel.
          </span>
        </div>
      )}
      {hint !== null && (
        <div className="hint-panel" role="status" data-testid="hint-panel">
          <Icon name="info" size={15} />
          <span>
            <strong>Hint · best play:</strong> <span className="mono">{hint}</span>
          </span>
        </div>
      )}
      <CubePrompt view={view} mode={mode} onAccept={handleAccept} onDecline={handleDecline} />
      {movesPanel(includeHistory)}
      {actionError !== null && (
        <div className="toast toast--error" role="alert">
          <Icon name="info" size={16} />
          <span>{actionError}</span>
          <button type="button" className="toast-close" aria-label="Dismiss error" onClick={() => setActionError(null)}>
            <Icon name="close" size={14} />
          </button>
        </div>
      )}
    </div>
  );

  const statusPill = (testId: boolean): ReactNode => (
    <div className="status-pill">
      <span className={`status-dot${view.botTurn ? ' status-dot--bot' : ''}${showGameOver ? ' status-dot--over' : ''}`} aria-hidden="true" />
      <span
        className="status-text"
        data-testid={testId ? 'turn-status' : undefined}
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {status}
      </span>
    </div>
  );

  const diceReadout = (
    <DiceReadout
      dice={view.lastRoll}
      remaining={view.phase.dice_remaining}
      phase={view.phase}
      animate={settings.diceAnimation}
      nonce={view.diceNonce}
    />
  );

  const overlay = showGameOver ? (
    <GameOverOverlay
      view={view}
      mode={mode}
      onNextGame={handleNextGame}
      onReview={handleReview}
      onReplay={handleReplay}
      onLobby={handleLobby}
    />
  ) : null;

  const replayOverlay =
    replayFrames !== null ? (
      <ReplayOverlay
        frames={replayFrames}
        onClose={() => setReplayFrames(null)}
        shadows={settings.shadows}
        toneMapping={settings.toneMapping}
        reduceMotion={reduceMotion}
      />
    ) : null;

  // ------------------------------------------------------------ Desktop
  if (breakpoint === 'desktop') {
    return (
      <div className="table-screen table-desktop" data-testid="table-screen">
        <div className="table-main-col">
          <Topbar
            variant="desktop"
            camera={camera}
            sound={sound}
            mode={mode}
            target={view.target}
            gameNumber={view.gameNumber}
            fixtureLabel={fixtureLabel}
            crawfordGame={view.crawfordGame === true}
            jacoby={view.match.jacoby === true}
            botLevel={view.botLevel ?? 'easy'}
            onCamera={handleCamera}
            onSound={handleToggleSound}
          />
          <section className="table-stage" aria-label="Board">
            {renderStage(false)}
          </section>
          <footer className="table-footer">
            <div className="footer-left">
              {statusPill(true)}
              {diceReadout}
            </div>
            <div className="action-group footer-actions">
              <ActionButtons
                view={view}
                primary={primary}
                movesOpen={movesOpen}
                offMoves={offMoves}
                onBearOff={handleBearOff}
                onUndo={handleUndo}
                onToggleMoves={handleToggleMoves}
                onPrimary={handlePrimary}
                onHint={handleHint}
              />
            </div>
          </footer>
        </div>

        <aside className="table-sidebar" aria-label="Match inspector">
          <div className="sidebar-scroll">
            <section className="inspector-section" aria-labelledby="players-heading">
              <div className="inspector-head">
                <h2 className="inspector-title" id="players-heading">
                  Players
                </h2>
                <span className="inspector-meta mono">MATCH TO {view.target}</span>
              </div>
              <div className="player-stack">
                <PlayerCard player="black" view={view} mode={mode} />
                <PlayerCard player="white" view={view} mode={mode} />
              </div>
            </section>

            <CubeCard view={view} mode={mode} onOffer={handleOffer} />

            <HistoryList view={view} mode={mode} limit={40} />

            <div className="sidebar-foot">
              <p className="autosave-note">
                <span className="status-dot status-dot--ok" aria-hidden="true" />
                Autosaved on this device
              </p>
              <button type="button" className="btn btn--ghost btn--block btn--sm" onClick={handleLobby}>
                <Icon name="home" size={16} />
                Return to lobby
              </button>
            </div>
          </div>
        </aside>

        {overlay}
        {replayOverlay}
      </div>
    );
  }

  // ------------------------------------------------------------ Tablet
  if (breakpoint === 'tablet') {
    return (
      <div className="table-screen table-tablet" data-testid="table-screen">
        <Topbar
          variant="tablet"
          camera={camera}
          sound={sound}
          mode={mode}
          target={view.target}
          gameNumber={view.gameNumber}
          fixtureLabel={fixtureLabel}
          crawfordGame={view.crawfordGame === true}
          jacoby={view.match.jacoby === true}
          botLevel={view.botLevel ?? 'easy'}
          onCamera={handleCamera}
          onSound={handleToggleSound}
        />
        <section className="tablet-scoreboard" aria-label="Scoreboard">
          <PlayerCard player="black" view={view} mode={mode} variant="compact" />
          <div className="scoreboard-center">
            <span className="match-tag mono">MATCH TO {view.target}</span>
            <CubeOfferTile view={view} mode={mode} onOffer={handleOffer} />
          </div>
          <PlayerCard player="white" view={view} mode={mode} variant="compact" />
        </section>
        <section className="table-stage" aria-label="Board">
          {renderStage(true)}
        </section>
        <footer className="tablet-dock">
          <div className="dock-info">
            {statusPill(true)}
            {diceReadout}
          </div>
          <div className="action-group dock-actions">
            <ActionButtons
              view={view}
              primary={primary}
              movesOpen={movesOpen}
              offMoves={offMoves}
              onBearOff={handleBearOff}
              onUndo={handleUndo}
              onToggleMoves={handleToggleMoves}
              onPrimary={handlePrimary}
              onHint={handleHint}
            />
          </div>
        </footer>
        {overlay}
        {replayOverlay}
      </div>
    );
  }

  // ------------------------------------------------------------ Phone
  return (
    <div className="table-screen table-phone" data-testid="table-screen">
      <div className="phone-top">
        <Topbar
          variant="phone"
          camera={camera}
          sound={sound}
          mode={mode}
          target={view.target}
          gameNumber={view.gameNumber}
          fixtureLabel={fixtureLabel}
          crawfordGame={view.crawfordGame === true}
          jacoby={view.match.jacoby === true}
          botLevel={view.botLevel ?? 'easy'}
          onCamera={handleCamera}
          onSound={handleToggleSound}
        />
        <section className="phone-opponent" aria-label="Opponent">
          <PlayerCard player="black" view={view} mode={mode} variant="compact" />
          <CubeOfferTile view={view} mode={mode} onOffer={handleOffer} />
        </section>
      </div>
      <section className="table-stage" aria-label="Board">
        {renderStage(true)}
      </section>
      <div className="phone-bottom">
        <div className="phone-info">
          {statusPill(true)}
          {diceReadout}
        </div>
        <section className="phone-player" aria-label="You">
          <PlayerCard player="white" view={view} mode={mode} variant="compact" />
        </section>
        {offMoves.length > 0 && (
          <div className="phone-bearoff">
            <BearOffButton offMoves={offMoves} onBearOff={handleBearOff} block />
          </div>
        )}
        <footer className="phone-actions">
          <div className="action-group phone-action-group">
            <ActionButtons
              view={view}
              primary={primary}
              movesOpen={movesOpen}
              offMoves={offMoves}
              onBearOff={handleBearOff}
              onUndo={handleUndo}
              onToggleMoves={handleToggleMoves}
              onPrimary={handlePrimary}
              onHint={handleHint}
              showBearOff={false}
            />
          </div>
        </footer>
      </div>
      {overlay}
      {replayOverlay}
    </div>
  );
}

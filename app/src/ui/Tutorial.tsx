import { useEffect, useState } from 'react';
import { Icon } from './Icon';

export const TUTORIAL_SEEN_KEY = 'tabula.tutorial.v1';

const openedAtRoot =
  typeof window !== 'undefined' &&
  (window.location.hash === '' || window.location.hash === '#' || window.location.hash === '#/');

/** True only on a first visit to the app's root URL with no hash or saved flag. */
export function shouldAutoOpenTutorial(): boolean {
  if (!openedAtRoot) return false;
  try {
    return window.localStorage.getItem(TUTORIAL_SEEN_KEY) !== '1';
  } catch {
    return false;
  }
}

export function markTutorialSeen(): void {
  try {
    window.localStorage.setItem(TUTORIAL_SEEN_KEY, '1');
  } catch {
    // Storage can be unavailable; the tutorial can still be opened manually.
  }
}

export interface TutorialStep {
  id: string;
  eyebrow: string;
  title: string;
  body: string;
  drill?: { href: string; label: string; fixture: string | null };
}

const SEED = '20261219';

export const TUTORIAL_STEPS: readonly TutorialStep[] = [
  {
    id: 'opening-roll',
    eyebrow: 'Step 1 · Opening roll',
    title: 'Who goes first?',
    body: 'Both players roll one die. The higher roll goes first and plays both dice. Open a fresh table and press Roll to start.',
    drill: { href: `?seed=${SEED}&match=7#/table`, label: 'Open a fresh table', fixture: null },
  },
  {
    id: 'move',
    eyebrow: 'Step 2 · Moving',
    title: 'Move a checker',
    body: 'Tap one of your checkers, then a glowing destination — or open Moves to pick from the full legal list. The engine checks both dice and the higher-die rule.',
    drill: {
      href: `?fixture=tutorial-move&seed=${SEED}&match=7#/table`,
      label: 'Try moving',
      fixture: 'tutorial-move',
    },
  },
  {
    id: 'hit',
    eyebrow: 'Step 3 · Hitting',
    title: 'Send a blot to the bar',
    body: 'A blot is a single unprotected checker. In this drill, any roll from point 12 can hit one of the black blots on 6–11.',
    drill: {
      href: `?fixture=tutorial-hit&seed=${SEED}&match=7#/table`,
      label: 'Try hitting a blot',
      fixture: 'tutorial-hit',
    },
  },
  {
    id: 'bar',
    eyebrow: 'Step 4 · The bar',
    title: 'Enter from the bar',
    body: 'A checker on the bar must re-enter in your home board before you move anything else. Roll and bring the white checker in from the bar.',
    drill: {
      href: `?fixture=bar-entry&seed=${SEED}&match=7#/table`,
      label: 'Try bar entry',
      fixture: 'bar-entry',
    },
  },
  {
    id: 'bear-off',
    eyebrow: 'Step 5 · Bearing off',
    title: 'Take your checkers off',
    body: 'Once all 15 of your checkers are in your home board, a die can bear checkers off. This position is one roll from finishing.',
    drill: {
      href: `?fixture=endgame-single&seed=${SEED}&match=7#/table`,
      label: 'Try bearing off',
      fixture: 'endgame-single',
    },
  },
  {
    id: 'cube',
    eyebrow: 'Step 6 · The doubling cube',
    title: 'Offer a double',
    body: 'Before rolling, you may offer a double. Accepting doubles the stakes; declining ends the game at the current value. Try it in this near-end position.',
    drill: {
      href: `?fixture=endgame-single&seed=${SEED}&match=7#/table`,
      label: 'Try the cube',
      fixture: 'endgame-single',
    },
  },
];

export function TutorialDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const [index, setIndex] = useState(0);
  const step = TUTORIAL_STEPS[index] ?? TUTORIAL_STEPS[0];

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  if (step === undefined) return <></>;

  return (
    <div
      className="modal-backdrop tutorial-backdrop"
      role="presentation"
      data-testid="tutorial-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="card tutorial-dialog"
        data-testid="tutorial-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tutorial-title"
        aria-describedby="tutorial-body"
      >
        <header className="tutorial-head">
          <div>
            <p className="tutorial-eyebrow mono">{step.eyebrow}</p>
            <h2 className="tutorial-title" id="tutorial-title">
              {step.title}
            </h2>
          </div>
          <button
            type="button"
            className="icon-btn tutorial-close"
            data-testid="tutorial-close"
            aria-label="Close tutorial"
            title="Close tutorial"
            onClick={onClose}
          >
            <Icon name="close" size={18} />
          </button>
        </header>

        <div className="tutorial-step" key={step.id} id="tutorial-body">
          <p className="tutorial-body">{step.body}</p>
          {step.drill !== undefined && (
            <a
              className="btn btn--secondary tutorial-drill"
              data-testid="tutorial-drill"
              href={step.drill.href}
              onClick={onClose}
            >
              <Icon name="play" size={16} />
              {step.drill.label}
            </a>
          )}
        </div>

        <div className="tutorial-progress" aria-label={`Step ${index + 1} of ${TUTORIAL_STEPS.length}`}>
          {TUTORIAL_STEPS.map((item, dotIndex) => (
            <button
              key={item.id}
              type="button"
              className={`tutorial-dot${dotIndex === index ? ' is-active' : ''}`}
              aria-label={`Go to step ${dotIndex + 1}: ${item.title}`}
              aria-current={dotIndex === index ? 'step' : undefined}
              onClick={() => setIndex(dotIndex)}
            />
          ))}
        </div>

        <footer className="tutorial-actions">
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            data-testid="tutorial-skip"
            onClick={onClose}
          >
            Skip tour
          </button>
          <div className="tutorial-nav">
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              data-testid="tutorial-back"
              disabled={index === 0}
              onClick={() => setIndex((current) => Math.max(0, current - 1))}
            >
              Back
            </button>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              data-testid="tutorial-next"
              onClick={() => {
                if (index >= TUTORIAL_STEPS.length - 1) onClose();
                else setIndex((current) => Math.min(TUTORIAL_STEPS.length - 1, current + 1));
              }}
            >
              {index >= TUTORIAL_STEPS.length - 1 ? 'Finish' : 'Next'}
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}

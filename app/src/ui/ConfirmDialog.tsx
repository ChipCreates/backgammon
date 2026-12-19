import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

interface ConfirmDialogProps {
  title: string;
  body: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'default';
  icon?: IconName;
  /** data-testid on the dialog card itself. */
  testId: string;
  /**
   * Optional secondary test hook on the modal backdrop (docs/phase1-sovereign.md
   * names the data dialogs both with and without a `data-` prefix; the backdrop
   * carries the alias so both selectors find a visible element with the text).
   */
  aliasTestId?: string;
  confirmTestId: string;
  cancelTestId: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Accessible confirmation dialog used for destructive actions (deleting a
 * profile/opponent, terminating a table). No window.confirm: styled, testable.
 * Focus starts on Cancel (the safe choice), Tab is trapped, Escape cancels,
 * and focus returns to the trigger when the dialog closes.
 */
export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'danger',
  icon = 'trash',
  testId,
  aliasTestId,
  confirmTestId,
  cancelTestId,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const titleId = useId();
  const bodyId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  // Initial focus + restore focus to the trigger on close.
  useEffect(() => {
    const previous = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    cancelRef.current?.focus();
    return () => {
      previous?.focus?.();
    };
  }, []);

  // Escape cancels; Tab is trapped inside the dialog. Capture phase so other
  // screen-level shortcuts (e.g. the table's Escape handling) don't fire.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
        return;
      }
      if (event.key !== 'Tab') {
        return;
      }
      const root = dialogRef.current;
      if (root === null) {
        return;
      }
      const nodes = Array.from(
        root.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.getClientRects().length > 0);
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (first === undefined || last === undefined) {
        event.preventDefault();
        return;
      }
      const active = document.activeElement;
      const inside = active !== null && root.contains(active);
      if (event.shiftKey) {
        if (!inside || active === first) {
          event.preventDefault();
          last.focus();
        }
      } else if (!inside || active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onCancel]);

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      data-testid={aliasTestId}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onCancel();
        }
      }}
    >
      <div
        className={`confirm-dialog card${tone === 'danger' ? ' confirm-dialog--danger' : ''}`}
        data-testid={testId}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        ref={dialogRef}
      >
        <span className="confirm-icon" aria-hidden="true">
          <Icon name={icon} size={22} />
        </span>
        <h2 className="confirm-title" id={titleId}>
          {title}
        </h2>
        <div className="confirm-body" id={bodyId}>
          {body}
        </div>
        <div className="confirm-actions">
          <button
            type="button"
            className="btn btn--secondary"
            data-testid={cancelTestId}
            ref={cancelRef}
            onClick={onCancel}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`btn ${tone === 'danger' ? 'btn--danger' : 'btn--primary'}`}
            data-testid={confirmTestId}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

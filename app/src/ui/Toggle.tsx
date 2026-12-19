interface ToggleProps {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  testId?: string;
  id?: string;
}

/** Accessible switch used by Settings. */
export function Toggle({ label, checked, onChange, testId, id }: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={checked}
      aria-label={label}
      data-testid={testId}
      className={`toggle${checked ? ' is-on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle-thumb" aria-hidden="true" />
    </button>
  );
}

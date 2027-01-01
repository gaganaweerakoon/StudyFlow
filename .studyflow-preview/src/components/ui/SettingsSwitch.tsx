export function SettingsSwitch({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="pref-row py-2.5 flex items-center justify-between gap-4">
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-[var(--text-primary)]">{label}</div>
        {description && (
          <div className="text-[12px] text-[var(--text-secondary)] mt-0.5 leading-snug">
            {description}
          </div>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className="box-border rounded-full border-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] transition-colors shrink-0 relative cursor-pointer"
        style={{ width: 42, height: 24, padding: 3, backgroundColor: checked ? 'var(--accent)' : 'var(--border-strong)' }}
      >
        <span
          className="block shadow-sm rounded-full bg-white transition-transform"
          style={{ width: 18, height: 18, transform: checked ? 'translateX(100%)' : 'translateX(0)' }}
        />
      </button>
    </div>
  );
}

/**
 * The v2 mark: two lanes in a tile — one grey, one lit — because every build in
 * the program is done twice, once without a model and once with. The lit lane
 * is shorter on purpose: the model has to earn its length.
 */
export function Mark({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" className={className} aria-hidden focusable="false">
      <rect width="28" height="28" rx="8" fill="var(--lv2-chip)" />
      <rect x="6" y="8.5" width="16" height="4" rx="2" fill="#5b5a54" />
      <rect x="6" y="15.5" width="11" height="4" rx="2" fill="var(--lv2-volt)" />
      <circle cx="21" cy="17.5" r="2" fill="var(--lv2-ember)" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="flex items-center gap-2.5">
      <Mark />
      <span className="flex items-baseline gap-1.5">
        <span className="text-[17px] font-semibold tracking-[-0.03em] text-[var(--lv2-ink)]">
          heyy<span className="text-[var(--lv2-ember)]">.</span>coach
        </span>
        <span className="lv2-mono hidden text-[10px] uppercase text-[var(--lv2-muted)] sm:inline">
          by Admitix
        </span>
      </span>
    </span>
  );
}

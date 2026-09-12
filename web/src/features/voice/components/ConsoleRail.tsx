'use client';

const HAIRLINE = '1px solid var(--line-hairline)';

/**
 * The right rail's shared chrome — same card the Live transcript panel uses,
 * so pre-connect and connected states read as one continuous surface rather
 * than two different components swapped underneath the same label.
 */
export function ConsoleRail({
  title,
  meta,
  children,
}: {
  title: string;
  meta?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <aside
      className="flex h-full min-h-0 w-full flex-col overflow-hidden"
      style={{ borderRadius: 'var(--radius-lg)', border: HAIRLINE, background: 'var(--surface-card)' }}
      aria-label={title}
    >
      <header
        className="flex flex-none items-center justify-between gap-3"
        style={{ padding: 'var(--space-3) var(--space-4)', borderBottom: HAIRLINE }}
      >
        <span style={{ fontSize: 'var(--text-nav)', fontWeight: 'var(--weight-medium)', color: 'var(--fg-ink)' }}>
          {title}
        </span>
        {meta}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto" style={{ padding: 'var(--space-3)' }}>
        {children}
      </div>
    </aside>
  );
}

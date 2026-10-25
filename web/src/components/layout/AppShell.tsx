'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { motion } from 'motion/react';
import {
  LayoutDashboard,
  Bot,
  BookOpen,
  PhoneCall,
  BarChart3,
  ChevronRight,
  Sun,
  Moon,
  Phone,
  PanelLeft,
  MoreHorizontal,
  Settings,
} from 'lucide-react';
import { useTheme } from '@/components/ThemeProvider';
import { useVoiceStore } from '@/features/voice/state/voice.store';
import { APP_NAME } from '@/lib/env';
import { YumiLogo, YumiMark } from '@/components/brand/YumiLogo';
import { fetchMe, logout } from '@/lib/api/auth';

const MANUAL_RAIL_KEY = 'sidebar-manual-rail';

/** Persisted user override for the sidebar rail. `null` = follow the
 *  call-driven auto-collapse; a boolean pins it until the user changes it
 *  again — a manual choice always wins over the automatic one. */
function useManualRail(): [boolean | null, (next: boolean | null) => void] {
  const [manual, setManual] = useState<boolean | null>(null);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(MANUAL_RAIL_KEY);
      if (stored === 'true') setManual(true);
      else if (stored === 'false') setManual(false);
    } catch {
      /* private mode / storage unavailable — auto-collapse still works */
    }
  }, []);

  const update = (next: boolean | null) => {
    setManual(next);
    try {
      if (next === null) window.localStorage.removeItem(MANUAL_RAIL_KEY);
      else window.localStorage.setItem(MANUAL_RAIL_KEY, String(next));
    } catch {
      /* ignore */
    }
  };

  return [manual, update];
}

/** Below lg the sidebar is always the icon rail (unchanged from before). */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)');
    const sync = () => setNarrow(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);
  return narrow;
}

/** mm:ss since `since`, ticking once a second while set. */
function useElapsed(since: number | null): string | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since == null) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [since]);
  if (since == null) return null;
  const s = Math.max(0, Math.floor((now - since) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

const NAV = [
  { href: '/dashboard', icon: LayoutDashboard, label: 'Dashboard' },
  { href: '/agents', icon: Bot, label: 'Agents' },
  { href: '/knowledge', icon: BookOpen, label: 'Knowledge Base' },
  { href: '/phone-numbers', icon: Phone, label: 'Phone Numbers' },
  { href: '/calls', icon: PhoneCall, label: 'Calls' },
  { href: '/analytics', icon: BarChart3, label: 'Analytics' },
];

function NavItem({
  href,
  icon: Icon,
  label,
  rail,
}: {
  href: string;
  icon: React.ElementType;
  label: string;
  rail: boolean;
}) {
  const pathname = usePathname();
  const active = pathname.startsWith(href);

  return (
    <Link
      href={href}
      title={label}
      aria-current={active ? 'page' : undefined}
      className={`side-nav__item ${rail ? 'justify-center px-0' : ''}`}
      data-active={active || undefined}
    >
      <Icon
        size={17}
        strokeWidth={1.7}
        aria-hidden="true"
        className="flex-shrink-0"
        style={active ? { color: 'var(--acc-tx)' } : undefined}
      />
      {!rail && <span className="truncate">{label}</span>}
    </Link>
  );
}

/**
 * Bordered Voice Console entry above the nav. Amber border + ring when the
 * Console is the current page; during a live session its dot turns --ok and
 * the ⌘K hint becomes the session timer.
 */
function ConsoleEntry({ rail }: { rail: boolean }) {
  const pathname = usePathname();
  const active = pathname === '/voice';
  const phase = useVoiceStore((s) => s.phase);
  const connectedAt = useVoiceStore((s) => s.connectedAt);
  const live = phase === 'connected';
  const timer = useElapsed(live ? connectedAt : null);
  const [shortcut, setShortcut] = useState('⌘K');

  useEffect(() => {
    if (!/Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)) setShortcut('Ctrl K');
  }, []);

  return (
    <Link
      href="/voice"
      title="Voice Console"
      aria-current={active ? 'page' : undefined}
      className={`side-console ${rail ? 'justify-center px-0' : ''}`}
      data-active={active || undefined}
    >
      {/* Grey at rest, amber only while a call is live — the same meaning as
          the logo's i-dot, so the two never compete for attention when idle. */}
      <span className="side-console__dot" data-live={live || undefined} aria-hidden="true" />
      {!rail && (
        <>
          <span className="whitespace-nowrap">Voice Console</span>
          <span className="side-console__hint">
            {live && timer ? <span style={{ color: 'var(--ok)' }}>{timer}</span> : shortcut}
          </span>
        </>
      )}
      {live && <span className="sr-only">Session live</span>}
    </Link>
  );
}

/**
 * Profile button at the foot of the sidebar. Settings, Theme and Log out live
 * in its menu (they used to be separate rows that overlapped the avatar).
 */
function ProfileMenu({ rail }: { rail: boolean }) {
  const { theme, toggle } = useTheme();
  const [open, setOpen] = useState(false);
  const [me, setMe] = useState<{ email: string } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void fetchMe().then(setMe);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const name = me?.email.split('@')[0] ?? 'Account';
  const initial = name.charAt(0).toUpperCase() || 'A';

  return (
    <div ref={wrapRef} className="relative">
      {open && (
        <div
          role="menu"
          aria-label="Account"
          className="menu"
          style={{ position: 'absolute', bottom: 52, left: 0, width: 224 }}
        >
          {me && (
            <span
              className="truncate px-2.5 pb-1.5 pt-1 text-[12px]"
              style={{ color: 'var(--mut)' }}
              title={me.email}
            >
              {me.email}
            </span>
          )}
          <Link href="/settings" role="menuitem" className="menu__item" onClick={() => setOpen(false)}>
            Settings
          </Link>
          <button type="button" role="menuitem" className="menu__item justify-between" onClick={toggle}>
            Theme
            <span className="font-mono text-[11px] font-medium" style={{ color: 'var(--faint)' }}>
              {theme === 'dark' ? 'Dark' : 'Light'}
            </span>
          </button>
          <div className="menu__sep" />
          <button
            type="button"
            role="menuitem"
            className="menu__item side-logout"
            onClick={() => {
              void logout().then(() => {
                window.location.href = '/login';
              });
            }}
          >
            Log out
          </button>
        </div>
      )}
      <button
        type="button"
        className={`side-profile ${rail ? 'justify-center' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account menu"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="side-profile__avatar" aria-hidden="true">
          {initial}
        </span>
        {!rail && (
          <>
            <span className="flex min-w-0 flex-col text-left">
              <span className="truncate text-[13px] font-medium">{name}</span>
              <span className="truncate text-[12px]" style={{ color: 'var(--mut)' }}>
                Personal workspace
              </span>
            </span>
            <MoreHorizontal
              size={16}
              strokeWidth={2}
              aria-hidden="true"
              className="ml-auto flex-shrink-0"
              style={{ color: 'var(--faint)' }}
            />
          </>
        )}
      </button>
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { theme, toggle } = useTheme();
  const router = useRouter();
  const phase = useVoiceStore((s) => s.phase);
  // Icon rail during an active / connecting call — expands again on idle/error,
  // unless the user has pinned a choice (see useManualRail).
  const autoRail = phase === 'requesting' || phase === 'connected';
  const [manualRail, setManualRail] = useManualRail();
  const narrow = useNarrow();
  const callRail = manualRail ?? autoRail;
  const rail = callRail || narrow;

  // ⌘K / Ctrl+K opens the Voice Console from anywhere in the app.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        router.push('/voice');
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [router]);

  return (
    <div className="fixed inset-0 z-10 flex">
      <motion.aside
        className="side"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
        style={{ width: rail ? 64 : 248 }}
        data-rail={rail ? 'true' : undefined}
        aria-label={rail ? 'Platform navigation (collapsed)' : 'Platform navigation'}
      >
        {/* Logo, theme toggle, collapse toggle */}
        <div className={`side__head ${rail ? 'flex-col' : ''}`}>
          <Link href="/dashboard" className="flex items-center" aria-label={`${APP_NAME} home`}>
            {/* 20px mark + 18px wordmark; the rail keeps the mark alone. The
                i-dot pulses while a call is live. */}
            {rail ? <YumiMark size={20} /> : <YumiLogo size={18} live={phase === 'connected'} />}
          </Link>
          {!rail && (
            <button
              type="button"
              onClick={toggle}
              className="side__icon-btn ml-auto"
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
              title="Toggle theme"
            >
              {theme === 'dark' ? (
                <Sun size={15} strokeWidth={1.8} aria-hidden="true" />
              ) : (
                <Moon size={15} strokeWidth={1.8} aria-hidden="true" />
              )}
            </button>
          )}
          {/* Collapse toggle — once pressed it pins the choice and stops
              following the call-driven auto-collapse. Hidden below lg, where
              the rail is forced. */}
          {!narrow && (
            <button
              type="button"
              onClick={() => setManualRail(!callRail)}
              className="side__icon-btn"
              aria-label={rail ? 'Expand sidebar' : 'Collapse sidebar'}
              title={rail ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              <PanelLeft size={15} strokeWidth={1.8} aria-hidden="true" />
            </button>
          )}
        </div>

        <ConsoleEntry rail={rail} />

        {!rail && <span className="side__label">PLATFORM</span>}
        <nav className="flex flex-col gap-0.5" aria-label="Major sections">
          {NAV.map((n) => (
            <NavItem key={n.href} {...n} rail={rail} />
          ))}
        </nav>

        <div className="mt-auto flex flex-col gap-1.5">
          <NavItem href="/settings" icon={Settings} label="Settings" rail={rail} />
          <ProfileMenu rail={rail} />
        </div>
      </motion.aside>

      <main className="relative h-full flex-1 overflow-y-auto overflow-x-hidden" style={{ background: 'var(--bg)' }}>
        {children}
      </main>
    </div>
  );
}

/* ── Breadcrumb ──
   A dim parent, a chevron, and a current crumb that is deliberately *not* a
   link and carries no affordance — that inertness is what tells the reader
   where they already are. Marked up as an ordered list so a screen reader
   announces the depth. */
export function PageBreadcrumb({ items }: { items: { label: string; href?: string }[] }) {
  const last = items.length - 1;

  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      <ol>
        {items.map((item, i) => (
          <li key={item.label}>
            {i > 0 && (
              <ChevronRight className="crumbs__sep" size={14} strokeWidth={1.75} aria-hidden="true" />
            )}
            {item.href && i !== last ? (
              <Link href={item.href} className="crumbs__link">
                {item.label}
              </Link>
            ) : (
              <span className="crumbs__current" aria-current={i === last ? 'page' : undefined}>
                {item.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/* ── Page header ── */
export function PageHeader({
  title,
  description,
  breadcrumb,
  actions,
  compact = false,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  breadcrumb?: { label: string; href?: string }[];
  actions?: React.ReactNode;
  /** Tighter header for nested detail workspaces. */
  compact?: boolean;
}) {
  return (
    /* Opacity and translate only — animating height or padding would reflow
       every page on mount. */
    <motion.header
      className="page__header"
      style={compact ? { paddingTop: 'var(--space-4)', paddingBottom: 'var(--space-3)' } : undefined}
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
    >
      <div className="flex min-w-0 flex-col" style={{ gap: 'var(--space-2)' }}>
        {breadcrumb && <PageBreadcrumb items={breadcrumb} />}
        <h1
          className="page__title"
          style={compact ? { fontSize: 'var(--text-title-md)' } : undefined}
        >
          {title}
        </h1>
        {description && (
          <p
            className="page__meta"
            style={{ margin: 0, maxWidth: 'var(--measure-form)', lineHeight: 'var(--leading-body)' }}
          >
            {description}
          </p>
        )}
      </div>
      {actions && <div className="flex flex-shrink-0 items-center gap-2">{actions}</div>}
    </motion.header>
  );
}

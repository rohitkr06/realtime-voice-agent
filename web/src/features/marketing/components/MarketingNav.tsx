'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Menu, Moon, Sun, X } from 'lucide-react';
import { useTheme } from '@/components/ThemeProvider';
import { LINKS, NAV, PRODUCT } from '../content';

function Wordmark() {
  return (
    <Link href="/" className="mkt-logo" aria-label={`${PRODUCT} home`}>
      {/* Three bars — the waveform motif, reused at 22px. */}
      <svg className="mkt-logo__mark" viewBox="0 0 22 22" fill="none" aria-hidden="true">
        <rect x="2" y="7" width="3" height="8" rx="1.5" fill="currentColor" opacity="0.5" />
        <rect x="8" y="2" width="3" height="18" rx="1.5" fill="currentColor" />
        <rect x="14" y="5" width="3" height="12" rx="1.5" fill="currentColor" opacity="0.75" />
      </svg>
      {PRODUCT}
    </Link>
  );
}

function ThemeToggle() {
  const { theme, toggle } = useTheme();
  const [mounted, setMounted] = useState(false);
  // The icon depends on a value read from localStorage, so render a stable
  // placeholder until mount rather than risk a hydration mismatch.
  useEffect(() => setMounted(true), []);
  return (
    <button
      type="button"
      className="mkt-iconbtn"
      onClick={toggle}
      aria-label={mounted ? `Switch to ${theme === 'dark' ? 'light' : 'dark'} theme` : 'Switch theme'}
    >
      {mounted && theme === 'light' ? (
        <Moon size={17} aria-hidden="true" />
      ) : (
        <Sun size={17} aria-hidden="true" />
      )}
    </button>
  );
}

export function MarketingNav() {
  const [open, setOpen] = useState(false);
  const [stuck, setStuck] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onScroll = () => setStuck(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      toggleRef.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <header className="mkt-nav" data-stuck={stuck}>
      <nav className="mkt-wrap mkt-nav__bar" aria-label="Main">
        <Wordmark />

        <ul className="mkt-nav__links">
          {NAV.map((item) => (
            <li key={item.label}>
              <a className="mkt-nav__link" href={item.href}>
                {item.label}
              </a>
            </li>
          ))}
        </ul>

        <div className="mkt-nav__actions">
          <ThemeToggle />
          <Link
            href={LINKS.login}
            className="mkt-btn mkt-btn--ghost"
            data-analytics-id="nav-login"
            data-analytics-location="nav"
          >
            Log in
          </Link>
          <Link
            href={LINKS.signup}
            className="mkt-btn mkt-btn--primary mkt-btn--sm"
            data-analytics-id="nav-signup"
            data-analytics-location="nav"
          >
            Start free
          </Link>
        </div>

        <button
          ref={toggleRef}
          type="button"
          className="mkt-iconbtn mkt-nav__toggle"
          aria-expanded={open}
          aria-controls="mkt-mobile-nav"
          aria-label={open ? 'Close menu' : 'Open menu'}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <X size={19} aria-hidden="true" /> : <Menu size={19} aria-hidden="true" />}
        </button>
      </nav>

      {/* Kept in the DOM only while open — nothing to hide from the a11y tree
          and no off-screen tab stops. */}
      {open && (
        <div className="mkt-nav__sheet" id="mkt-mobile-nav">
          <ul>
            {NAV.map((item) => (
              <li key={item.label}>
                <a className="mkt-nav__link" href={item.href} onClick={() => setOpen(false)}>
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
          <div className="mkt-nav__sheet-actions">
            <Link
              href={LINKS.signup}
              className="mkt-btn mkt-btn--primary"
              data-analytics-id="nav-signup-mobile"
              data-analytics-location="nav-mobile"
            >
              Start free
            </Link>
            <Link
              href={LINKS.login}
              className="mkt-btn mkt-btn--secondary"
              data-analytics-id="nav-login-mobile"
              data-analytics-location="nav-mobile"
            >
              Log in
            </Link>
            <ThemeToggle />
          </div>
        </div>
      )}
    </header>
  );
}

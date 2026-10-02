'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { login } from '@/lib/api/auth';
import { APP_NAME } from '@/lib/env';
import '@/features/marketing/aria-home.css';
import '@/features/marketing/aria-login.css';

// Rounded so server and client serialize identical inline styles.
const BARS = Array.from({ length: 44 }, (_, i) => ({
  h: Math.round((10 + Math.abs(Math.sin(i * 1.7) * 26) + (i % 5) * 2) * 100) / 100,
  wave: `aria-wave ${(0.7 + (i % 7) * 0.09).toFixed(2)}s ease-in-out ${((i % 9) * -0.11).toFixed(2)}s infinite`,
}));

const PROVIDERS = [
  ['STT', 'Deepgram'],
  ['LLM', 'Anthropic'],
  ['TTS', 'ElevenLabs'],
];

/** Only same-origin paths, so `?next=https://evil.example` can't redirect off-site. */
function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard';
}

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError('Enter a valid email address.');
    if (password.length < 8) return setError('Password must be at least 8 characters.');
    setError('');
    setLoading(true);
    try {
      await login(email, password);
      router.push(safeNext(params.get('next')));
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
      setLoading(false);
    }
  }

  return (
    <form className="lg-form" onSubmit={submit} noValidate>
      <div className="lg-head">
        <span className="eyebrow">WELCOME BACK</span>
        <h1>Log in to {APP_NAME}</h1>
        <p className="lg-sub">Bring your own OpenAI, Anthropic, ElevenLabs, Cartesia, Rumik, or Deepgram key.</p>
      </div>

      <div className="lg-fields">
        <div className="lg-field">
          <label className="lg-label" htmlFor="email">
            Email
          </label>
          <input
            id="email"
            className="lg-input"
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            value={email}
            aria-invalid={error.includes('email') || undefined}
            aria-describedby={error ? 'login-error' : undefined}
            onChange={(e) => {
              setEmail(e.target.value);
              setError('');
            }}
          />
        </div>
        <div className="lg-field">
          <div className="lg-label">
            <label htmlFor="password">Password</label>
            {/* No reset flow exists yet. */}
            <a href="#">Forgot password?</a>
          </div>
          <span className="lg-pw">
            <input
              id="password"
              className="lg-input pw"
              type={showPw ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder="••••••••"
              value={password}
              aria-invalid={error.includes('Password') || undefined}
              aria-describedby={error ? 'login-error' : undefined}
              onChange={(e) => {
                setPassword(e.target.value);
                setError('');
              }}
            />
            <button
              type="button"
              className="lg-toggle"
              aria-label={showPw ? 'Hide password' : 'Show password'}
              onClick={() => setShowPw((s) => !s)}
            >
              {showPw ? 'HIDE' : 'SHOW'}
            </button>
          </span>
        </div>
        {error && (
          <div id="login-error" className="lg-error" role="alert">
            {error}
          </div>
        )}
      </div>

      <div className="lg-actions">
        <button type="submit" className="lg-submit" aria-busy={loading}>
          {loading && <span className="lg-spin" aria-hidden />}
          {loading ? 'Logging in' : 'Log in'}
        </button>
        <p className="lg-alt">
          No account? <Link href="/signup">Sign up</Link>
        </p>
      </div>
    </form>
  );
}

export default function LoginPage() {
  return (
    <div className="aria">
      <div className="lg">
        <div className="lg-left">
          <Link href="/" className="logo">
            <span className="logo-bars" aria-hidden>
              <span style={{ height: 10 }} />
              <span style={{ height: 20 }} />
              <span style={{ height: 14 }} />
            </span>
            {APP_NAME}
          </Link>

          <main className="lg-center">
            <Suspense>
              <LoginForm />
            </Suspense>
          </main>

          <footer className="lg-foot">
            <span>© 2026 {APP_NAME}</span>
            <a href="#">Privacy</a>
            <a href="#">Terms</a>
            <a href="#">Status</a>
          </footer>
        </div>

        <aside className="lg-panel" aria-label="Example call">
          <div className="lg-grid" />
          <div className="lg-glow" />
          <div className="lg-stack">
            <div className="lg-card">
              <div className="con-head">
                <span className="live">
                  <i />
                  LIVE
                </span>
                <span>receptionist · v14</span>
                <span className="timer">00:22</span>
              </div>
              <div className="lg-wave" aria-hidden>
                {BARS.map((b, i) => (
                  <span key={i} style={{ height: b.h, animation: b.wave }} />
                ))}
              </div>
              <div className="lg-lines">
                <div className="lg-line">
                  <span className="who c-muted">CALLER</span>
                  <span className="lg-said c-text2">Can I move my cleaning to Thursday?</span>
                </div>
                <div className="lg-line">
                  <span className="who c-cyan">TOOL</span>
                  <span className="tool-chip">calendar.reschedule(thu 08:00)</span>
                </div>
                <div className="lg-line">
                  <span className="who c-amber">AGENT</span>
                  <span className="lg-said">Done. You&apos;re set for Thursday at 8:00.</span>
                </div>
              </div>
            </div>

            <div className="lg-prov">
              {PROVIDERS.map(([label, name]) => (
                <div key={label}>
                  <span className="lg-prov-l">{label}</span>
                  <span className="lg-prov-n">{name}</span>
                  <span className="lg-key c-green">
                    <i />
                    your key
                  </span>
                </div>
              ))}
            </div>

            <p className="lg-cap">Swap any provider underneath your agent without touching the flow.</p>
          </div>
        </aside>
      </div>
    </div>
  );
}

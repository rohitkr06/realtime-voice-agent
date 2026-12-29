'use client';

import { useState } from 'react';
import Link from 'next/link';
import { GlassPanel } from '@/components/ui/GlassPanel';
import { Field, Input } from '@/components/ui/Field';
import { Button } from '@/components/ui/Button';
import { resetPassword } from '@/lib/api/auth';

export default function ResetPasswordPage() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // The emailed link carries the token after `#`, so no server ever logs it.
    const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
    if (!token) {
      setError('This page only works from the link in your email.');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await resetPassword(token, password);
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative z-10 flex min-h-screen items-center justify-center p-6">
      <GlassPanel variant="elevated" className="w-full max-w-[380px] p-8">
        <h1 className="mb-1 text-[20px] font-medium" style={{ color: 'var(--fg-ink)' }}>
          {done ? 'Password changed' : 'Choose a new password'}
        </h1>
        <p className="mb-6 text-[13px]" style={{ color: 'var(--color-text-muted)' }}>
          {done
            ? 'You can log in with it now.'
            : 'This signs you out everywhere you were logged in.'}
        </p>
        {!done && (
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <Field label="New password" htmlFor="password" hint="At least 8 characters">
              <Input
                id="password"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            {error && (
              <p className="field__error" role="alert">
                {error}
              </p>
            )}
            <Button type="submit" variant="primary" loading={loading} className="mt-2 w-full">
              Save password
            </Button>
          </form>
        )}
        <p className="mt-5 text-center text-[13px]" style={{ color: 'var(--color-text-muted)' }}>
          {done ? (
            <Link href="/login" style={{ color: 'var(--color-accent)' }}>
              Log in
            </Link>
          ) : (
            <Link href="/forgot-password" style={{ color: 'var(--color-accent)' }}>
              Get a new link
            </Link>
          )}
        </p>
      </GlassPanel>
    </div>
  );
}

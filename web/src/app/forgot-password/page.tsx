'use client';

import { useState } from 'react';
import Link from 'next/link';
import { GlassPanel } from '@/components/ui/GlassPanel';
import { Field, Input } from '@/components/ui/Field';
import { Button } from '@/components/ui/Button';
import { forgotPassword } from '@/lib/api/auth';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await forgotPassword(email);
      setSent(true);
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
          Reset your password
        </h1>
        {sent ? (
          <p className="text-[13px]" role="status" style={{ color: 'var(--color-text-muted)' }}>
            If {email} has an account, we&apos;ve sent it a link. The link works for one hour. Check
            your spam folder if you don&apos;t see it.
          </p>
        ) : (
          <>
            <p className="mb-6 text-[13px]" style={{ color: 'var(--color-text-muted)' }}>
              We&apos;ll email you a link to choose a new one.
            </p>
            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
              <Field label="Email" htmlFor="email">
                <Input
                  id="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </Field>
              {error && (
                <p className="field__error" role="alert">
                  {error}
                </p>
              )}
              <Button type="submit" variant="primary" loading={loading} className="mt-2 w-full">
                Send link
              </Button>
            </form>
          </>
        )}
        <p className="mt-5 text-center text-[13px]" style={{ color: 'var(--color-text-muted)' }}>
          <Link href="/login" style={{ color: 'var(--color-accent)' }}>
            Back to log in
          </Link>
        </p>
      </GlassPanel>
    </div>
  );
}

'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { GlassPanel } from '@/components/ui/GlassPanel';
import { Field, Input } from '@/components/ui/Field';
import { Button } from '@/components/ui/Button';
import { APP_NAME } from '@/lib/env';
import { signup } from '@/lib/api/auth';

export default function SignupPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await signup(email, password);
      router.push('/settings');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Signup failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative z-10 flex min-h-screen items-center justify-center p-6">
      <GlassPanel variant="elevated" className="w-full max-w-[380px] p-8">
        <h1 className="mb-1 text-[20px] font-medium" style={{ color: 'var(--fg-ink)' }}>
          Create your {APP_NAME} account
        </h1>
        <p className="mb-6 text-[13px]" style={{ color: 'var(--color-text-muted)' }}>
          Your agents, calls, and API keys are private to your account.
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
          <Field label="Password" htmlFor="password" hint="At least 8 characters">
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
          {error && <p className="field__error">{error}</p>}
          <Button type="submit" variant="primary" loading={loading} className="mt-2 w-full">
            Sign up
          </Button>
          <p className="text-center text-[12px]" style={{ color: 'var(--color-text-muted)' }}>
            By signing up you agree to the{' '}
            <Link href="/terms" className="underline">
              terms
            </Link>{' '}
            and{' '}
            <Link href="/privacy" className="underline">
              privacy policy
            </Link>
            .
          </p>
        </form>
        <p className="mt-5 text-center text-[13px]" style={{ color: 'var(--color-text-muted)' }}>
          Already have an account?{' '}
          <Link href="/login" style={{ color: 'var(--color-accent)' }}>
            Log in
          </Link>
        </p>
      </GlassPanel>
    </div>
  );
}

'use client';

import { useState, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { GlassPanel } from '@/components/ui/GlassPanel';
import { Field, Input } from '@/components/ui/Field';
import { Button } from '@/components/ui/Button';
import { APP_NAME } from '@/lib/env';
import { login } from '@/lib/api/auth';

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await login(email, password);
      router.push(params.get('next') ?? '/dashboard');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <GlassPanel variant="elevated" className="w-full max-w-[380px] p-8">
      <h1 className="mb-1 text-[20px] font-medium" style={{ color: 'var(--fg-ink)' }}>
        Log in to {APP_NAME}
      </h1>
      <p className="mb-6 text-[13px]" style={{ color: 'var(--color-text-muted)' }}>
        Bring your own OpenAI, Anthropic, ElevenLabs, Cartesia, or Deepgram key.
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
        <Field label="Password" htmlFor="password">
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        {error && <p className="field__error">{error}</p>}
        <Button type="submit" variant="primary" loading={loading} className="mt-2 w-full">
          Log in
        </Button>
      </form>
      <p className="mt-5 text-center text-[13px]" style={{ color: 'var(--color-text-muted)' }}>
        No account?{' '}
        <Link href="/signup" style={{ color: 'var(--color-accent)' }}>
          Sign up
        </Link>
      </p>
    </GlassPanel>
  );
}

export default function LoginPage() {
  return (
    <div className="relative z-10 flex min-h-screen items-center justify-center p-6">
      <Suspense>
        <LoginForm />
      </Suspense>
    </div>
  );
}

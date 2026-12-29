import type { ConfigService } from '@nestjs/config';

interface EmailSettings {
  apiKey: string;
  from: string;
  appUrl: string;
}

/** Null until the operator has configured all three (docs/CONFIGURATION.md). */
export function emailSettings(config: ConfigService): EmailSettings | null {
  const apiKey = config.get<string>('email.resendApiKey');
  const from = config.get<string>('email.from');
  const appUrl = config.get<string>('email.appUrl');
  return apiKey && from && appUrl ? { apiKey, from, appUrl } : null;
}

export async function sendResetEmail(
  { apiKey, from, appUrl }: EmailSettings,
  to: string,
  token: string,
): Promise<void> {
  // In the fragment, which browsers never send: the token stays out of server
  // logs and Referer headers. The host is configured, never taken from the
  // request, or a forged Host header would mail out an attacker's link.
  const link = `${appUrl.replace(/\/+$/, '')}/reset-password#token=${token}`;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject: 'Reset your password',
      text:
        'Someone asked to reset the password for this account. To choose a new one, ' +
        `open this link within an hour:\n\n${link}\n\n` +
        "If it wasn't you, ignore this email. Your password stays the same.",
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(
      `Resend answered ${res.status}: ${(await res.text()).slice(0, 200)}`,
    );
  }
}

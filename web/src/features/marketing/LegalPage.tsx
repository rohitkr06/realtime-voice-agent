import type { ReactNode } from 'react';
import Link from 'next/link';
import { APP_NAME, CONTACT_EMAIL } from '@/lib/env';
import { YumiLogo } from '@/components/brand/YumiLogo';
import { ariaFonts } from './fonts';
import './aria-home.css';

/** How to reach whoever runs this site. */
export function Contact() {
  return CONTACT_EMAIL ? (
    <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
  ) : (
    <>the person who invited you to {APP_NAME}</>
  );
}

export function LegalPage({
  title,
  updated,
  children,
}: {
  title: string;
  updated: string;
  children: ReactNode;
}) {
  return (
    <div className={`aria ${ariaFonts}`}>
      <main className="legal">
        <Link href="/" className="logo" aria-label={`${APP_NAME} home`}>
          <YumiLogo size={18} />
        </Link>
        <h1>{title}</h1>
        <p>Last updated {updated}</p>
        {children}
        <p>
          <Link href="/privacy">Privacy</Link> · <Link href="/terms">Terms</Link>
        </p>
      </main>
    </div>
  );
}

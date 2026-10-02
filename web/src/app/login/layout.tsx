import type { Metadata } from 'next';
import { ariaFonts } from '@/features/marketing/fonts';
import { APP_NAME } from '@/lib/env';

export const metadata: Metadata = { title: `Log in — ${APP_NAME}` };

// The page is a client component, which can't call next/font; the font
// variables are set here and inherited by the page's `.aria` root.
export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return <div className={ariaFonts}>{children}</div>;
}

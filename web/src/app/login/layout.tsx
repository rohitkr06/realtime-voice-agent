import type { Metadata } from 'next';
import { ariaFonts } from '@/features/marketing/fonts';

export const metadata: Metadata = { title: 'Log in — Aria' };

// The page is a client component, which can't call next/font; the font
// variables are set here and inherited by the page's `.aria` root.
export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return <div className={ariaFonts}>{children}</div>;
}

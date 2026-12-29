import type { Metadata } from 'next';
import { AriaHome } from '@/features/marketing/AriaHome';
import { ariaFonts } from '@/features/marketing/fonts';
import { APP_NAME } from '@/lib/env';

export const metadata: Metadata = {
  title: `${APP_NAME} — AI voice agents for real phone calls`,
  description:
    'Build AI agents that answer your phone calls, and test them from your browser. Use the speech, language and voice providers you prefer.',
};

export default function HomePage() {
  return <AriaHome headline="A" autoplay className={ariaFonts} />;
}

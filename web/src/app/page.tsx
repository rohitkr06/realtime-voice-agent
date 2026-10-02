import type { Metadata } from 'next';
import { AriaHome } from '@/features/marketing/AriaHome';
import { ariaFonts } from '@/features/marketing/fonts';
import { APP_NAME } from '@/lib/env';

export const metadata: Metadata = {
  title: `${APP_NAME} — AI voice agents for real phone calls`,
  description:
    'Build, test and ship AI phone agents from one API. Swap the speech, language and telephony providers underneath without rewriting your app.',
};

export default function HomePage() {
  return <AriaHome headline="A" autoplay className={ariaFonts} />;
}

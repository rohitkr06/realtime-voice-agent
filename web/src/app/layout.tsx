import type { Metadata, Viewport } from 'next';
import { Space_Grotesk } from 'next/font/google';
import { ThemeProvider } from '@/components/ThemeProvider';
import { DevAnnotator } from '@/components/DevAnnotator';
import { ariaFonts } from '@/features/marketing/fonts';
import { APP_NAME } from '@/lib/env';
import '@livekit/components-styles';
import './globals.css';

/* Geist (UI) and Geist Mono (IDs, numbers, durations) run the entire app —
   the same pair as the marketing pages, loaded once here. */

/* The display face, reserved for the 48px voice-stage headline — the one
   product moment where a heavier, more expressive type idiom is used on
   purpose. Page titles are Inter 500. */
/* 600/700 exist for the marketing homepage headings only — the product UI
   still caps the display face at 500. */
const spaceGrotesk = Space_Grotesk({
  subsets: ['latin'],
  variable: '--font-grotesk',
  weight: ['300', '400', '500', '600', '700'],
  display: 'swap',
});

export const metadata: Metadata = {
  title: APP_NAME,
  description: `${APP_NAME} — an intelligent voice assistant for real conversations.`,
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#111111' },
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
  ],
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${ariaFonts} ${spaceGrotesk.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/* Runs before paint — reads localStorage and sets data-theme on <html>
            so the correct theme is applied before React hydrates, preventing flash. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('voice-agent-theme');if(t==='light'){document.documentElement.setAttribute('data-theme','light');}else if(t==='dark'){document.documentElement.setAttribute('data-theme','dark');}else if(!window.matchMedia('(prefers-color-scheme: dark)').matches){document.documentElement.setAttribute('data-theme','light');}}catch(e){}})();`,
          }}
        />
      </head>
      <body>
        <ThemeProvider>
          {/* The canvas is flat. The radial gradient wash, particle field and
              film grain that used to sit here are decoration this language
              does not have — neutral and high-contrast is rule 1. */}
          <div className="ambient-backdrop" />
          {children}
          <DevAnnotator />
        </ThemeProvider>
      </body>
    </html>
  );
}

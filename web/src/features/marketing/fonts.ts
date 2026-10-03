import { Geist, Geist_Mono } from 'next/font/google';

const geist = Geist({ subsets: ['latin'], weight: ['400', '500', '600', '700'], variable: '--font-geist' });
const geistMono = Geist_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-geist-mono' });

/** CSS variables (--font-geist, --font-geist-mono) the `.aria` styles read. */
export const ariaFonts = `${geist.variable} ${geistMono.variable}`;

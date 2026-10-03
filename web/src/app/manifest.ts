import type { MetadataRoute } from 'next';
import { APP_NAME } from '@/lib/env';

/** Android / PWA install icons. The browser tab uses app/icon.svg and iOS app/apple-icon.png. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: APP_NAME,
    short_name: APP_NAME,
    start_url: '/dashboard',
    display: 'standalone',
    background_color: '#0a0b0d',
    theme_color: '#0a0b0d',
    icons: [
      { src: '/icons/yumi-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/yumi-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
}

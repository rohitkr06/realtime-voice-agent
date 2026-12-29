import { NextResponse, type NextRequest } from 'next/server';

// Duplicated from lib/api/backend.ts rather than imported — that module pulls
// in next/headers, which isn't valid in the Edge middleware runtime.
const SESSION_COOKIE = 'session';

// Presence check only — real verification stays server-side in the NestJS
// backend (every request the BFF proxies already carries the bearer token
// and gets a real 401 if the token is invalid/expired). This just keeps a
// logged-out visitor from seeing the app shell before that round trip.
export function middleware(request: NextRequest) {
  // `/` is the public marketing homepage. Expressing this as a matcher
  // exclusion would need a lookahead against the empty string; a path check
  // is the honest version.
  if (request.nextUrl.pathname === '/') return NextResponse.next();

  const hasSession = request.cookies.has(SESSION_COOKIE);
  if (!hasSession) {
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('next', request.nextUrl.pathname);
    return NextResponse.redirect(loginUrl);
  }
  return NextResponse.next();
}

export const config = {
  // API routes are deliberately excluded: they should return a real 401 JSON
  // body from the backend's own guard when unauthenticated, not an HTML
  // redirect — a stale/expired cookie mid-session should fail the fetch
  // call cleanly rather than hand the client a redirect response.
  // Icons and the manifest are public too: browsers fetch them for the
  // logged-out homepage and login page, and a redirect there means no favicon.
  matcher: [
    '/((?!login|signup|forgot-password|reset-password|privacy|terms|api|_next/static|_next/image|favicon.ico|icon\\.svg|apple-icon\\.png|manifest\\.webmanifest|icons/).*)',
  ],
};

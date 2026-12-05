import { isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { net, protocol } from 'electron';
import { PRODUCTION_CSP } from './csp';

/**
 * Production renderer is served from a privileged custom scheme instead of
 * file:// (Electron security checklist #18). This gives the renderer a real
 * origin (`app://termhub`) and lets us attach the CSP header ourselves.
 */
export const APP_SCHEME = 'app';
export const APP_HOST = 'termhub';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
export const APP_INDEX_URL = `${APP_ORIGIN}/index.html`;

/** Must run before `app.whenReady()`. */
export function registerAppSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true },
    },
  ]);
}

/** Must run after `app.whenReady()`. Serves files from `rendererRoot` only. */
export function registerAppProtocolHandler(rendererRoot: string): void {
  const root = resolve(rendererRoot);

  protocol.handle(APP_SCHEME, async (request) => {
    if (request.method !== 'GET') return new Response(null, { status: 405 });

    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      return new Response(null, { status: 400 });
    }
    if (url.host !== APP_HOST) return new Response(null, { status: 404 });

    let pathname: string;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return new Response(null, { status: 400 });
    }
    if (pathname === '/' || pathname === '') pathname = '/index.html';

    // Path traversal guard: the resolved file must stay inside the root.
    const filePath = resolve(join(root, pathname));
    const rel = relative(root, filePath);
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
      return new Response(null, { status: 404 });
    }

    let upstream: Response;
    try {
      upstream = await net.fetch(pathToFileURL(filePath).toString());
    } catch {
      return new Response(null, { status: 404 });
    }
    const headers = new Headers(upstream.headers);
    headers.set('Content-Security-Policy', PRODUCTION_CSP);
    headers.set('X-Content-Type-Options', 'nosniff');
    return new Response(upstream.body, { status: upstream.status, headers });
  });
}

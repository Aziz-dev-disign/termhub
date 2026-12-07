import { session } from 'electron';

export const PRODUCTION_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  // Phase 9: no form submission, no frames; workers only from the app itself.
  "form-action 'none'",
  "frame-src 'none'",
  "worker-src 'self'",
].join('; ');

/**
 * Dev-only relaxations required by Vite: HMR websocket and the inline
 * react-refresh preamble injected into index.html.
 */
export function buildDevCsp(devServer: URL): string {
  const wsProtocol = devServer.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = `${wsProtocol}//${devServer.host}`;
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data:",
    `connect-src 'self' ${ws} ws://localhost:* ws://127.0.0.1:*`,
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    "worker-src 'self'",
  ].join('; ');
}

/**
 * Enforces the CSP through response headers for every document/resource
 * loaded in the default session (dev server responses in development; the
 * `app://` protocol handler additionally sets it for production loads).
 * Any CSP already present on the response is replaced.
 */
export function installCspHeaders(csp: string): void {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const responseHeaders: Record<string, string[]> = {};
    for (const [key, value] of Object.entries(details.responseHeaders ?? {})) {
      if (key.toLowerCase() === 'content-security-policy') continue;
      responseHeaders[key] = value;
    }
    responseHeaders['Content-Security-Policy'] = [csp];
    callback({ responseHeaders });
  });
}

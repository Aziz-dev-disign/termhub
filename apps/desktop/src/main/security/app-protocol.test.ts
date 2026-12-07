import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

type Handler = (request: Request) => Promise<Response>;
const handlers = new Map<string, Handler>();
const fetched: string[] = [];

vi.mock('electron', () => ({
  protocol: {
    handle: (scheme: string, handler: Handler) => void handlers.set(scheme, handler),
    registerSchemesAsPrivileged: vi.fn(),
  },
  net: {
    fetch: async (url: string) => {
      fetched.push(url);
      const { readFile } = await import('node:fs/promises');
      try {
        return new Response(await readFile(fileURLToPath(url)), { status: 200, headers: { 'Content-Type': 'text/html' } });
      } catch {
        throw new Error('not found');
      }
    },
  },
}));

const { registerAppProtocolHandler } = await import('./app-protocol');
const { PRODUCTION_CSP } = await import('./csp');

const base = mkdtempSync(join(tmpdir(), 'termhub-app-protocol-'));
const root = join(base, 'out', 'renderer');

beforeAll(() => {
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, 'index.html'), '<!doctype html><p>app</p>');
  writeFileSync(join(root, 'assets', 'a.js'), 'console.log(1)');
  // Siblings outside the renderer root that traversal attempts would reach.
  mkdirSync(join(base, 'out', 'main'), { recursive: true });
  writeFileSync(join(base, 'out', 'main', 'index.js'), 'SECRET_MAIN');
  writeFileSync(join(base, 'out', 'renderer-evil.txt'), 'SECRET_SIBLING');
  registerAppProtocolHandler(root);
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

const get = (url: string, method = 'GET') => handlers.get('app')!(new Request(url, { method }));

describe('app:// protocol handler (Phase 9 regression)', () => {
  it('serves files inside the renderer root with the production CSP and nosniff', async () => {
    for (const url of ['app://termhub/', 'app://termhub/index.html', 'app://termhub/assets/a.js']) {
      const res = await get(url);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-security-policy')).toBe(PRODUCTION_CSP);
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    }
    expect(PRODUCTION_CSP).toContain("form-action 'none'");
    expect(PRODUCTION_CSP).toContain("frame-src 'none'");
    expect(PRODUCTION_CSP).toContain("worker-src 'self'");
  });

  it('never serves a file outside the root (traversal, encoded traversal, absolute paths)', async () => {
    fetched.length = 0;
    const attempts = [
      'app://termhub/../../etc/passwd',
      'app://termhub/%2e%2e/%2e%2e/etc/passwd',
      'app://termhub/%2e%2e%2f%2e%2e%2fetc%2fpasswd',
      'app://termhub/..%2fmain%2findex.js',
      'app://termhub/%2e%2e/main/index.js',
      'app://termhub/..%5cmain%5cindex.js',
      'app://termhub/%2F..%2F..%2Fetc%2Fpasswd',
      'app://termhub/%2e%2e%2frenderer-evil.txt',
      'app://termhub//etc/passwd',
    ];
    for (const url of attempts) {
      const res = await get(url);
      const body = res.status === 200 ? await res.text() : '';
      expect(body, url).not.toContain('SECRET');
      expect(body, url).not.toContain('root:');
    }
    for (const url of fetched) {
      expect(fileURLToPath(url).startsWith(root + '/'), url).toBe(true);
    }
  });

  it('rejects other hosts (404), other methods (405) and malformed encodings (400)', async () => {
    expect((await get('app://evil/index.html')).status).toBe(404);
    expect((await get('app://termhub/index.html', 'POST')).status).toBe(405);
    expect((await get('app://termhub/%E0%A4%A')).status).toBe(400);
    expect((await get('app://termhub/missing.js')).status).toBe(404);
  });
});

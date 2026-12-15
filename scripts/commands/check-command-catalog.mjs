#!/usr/bin/env node
/**
 * Agent Intelligence phase 3 — DEVELOPMENT ONLY maintenance script (never
 * bundled, never run by the app). Compares the static command catalogs with
 * the official documentation and prints a report of differences.
 *
 *   node scripts/commands/check-command-catalog.mjs [--from <dir>] [--index-out <file>]
 *
 * --from <dir>       read the pages from <dir>/<page id>.md instead of downloading them
 * --index-out <file> also write the extracted name index (test fixture) to <file>
 *
 * It NEVER modifies the catalog files: updating them stays a reviewed, manual change.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DOC_PAGES, indexPage } from './doc-index.mjs';

const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const fromDir = option('--from');
const indexOut = option('--index-out');

async function loadPage(page) {
  if (fromDir) return readFileSync(path.join(fromDir, `${page.id}.md`), 'utf8');
  const response = await fetch(page.url, { headers: { 'user-agent': 'termhub-catalog-check' }, redirect: 'follow' });
  if (!response.ok) throw new Error(`${page.url}: HTTP ${response.status}`);
  return response.text();
}

const index = { generatedOn: new Date().toISOString().slice(0, 10), pages: {} };
for (const page of DOC_PAGES) {
  const markdown = await loadPage(page);
  const sha256 = createHash('sha256').update(markdown).digest('hex');
  index.pages[page.id] = { agent: page.agent, url: page.url, sha256, ...indexPage(page.id, markdown) };
}

// Compare with the catalog via the compiled-free path: the catalog is TypeScript,
// so the comparison itself lives in the unit test (packages/agents/test/commands-catalog.test.ts)
// which reads the index fixture. This script reports page-level changes.
let fixture = null;
try {
  fixture = JSON.parse(readFileSync(new URL('../../packages/agents/test/fixtures/commands/doc-index.json', import.meta.url), 'utf8'));
} catch {
  console.log('no committed doc-index.json fixture to compare with');
}
let changes = 0;
for (const [id, page] of Object.entries(index.pages)) {
  const before = fixture?.pages?.[id];
  if (!before) continue;
  const names = (p) => new Set(p.rows.flatMap((row) => row.names));
  const now = names(page);
  const then = names(before);
  const added = [...now].filter((n) => !then.has(n));
  const removed = [...then].filter((n) => !now.has(n));
  const changed = before.sha256 !== page.sha256;
  console.log(`\n== ${id}: ${changed ? 'page CHANGED' : 'page unchanged'} (${page.rows.length} rows)`);
  if (added.length) console.log(`  added:   ${added.join(', ')}`);
  if (removed.length) console.log(`  removed: ${removed.join(', ')}`);
  changes += added.length + removed.length + (changed ? 1 : 0);
}
if (indexOut) {
  writeFileSync(indexOut, `${JSON.stringify(index, null, 2)}\n`);
  console.log(`index written to ${indexOut}`);
}
console.log(changes === 0 ? '\nno difference with the committed index' : '\ndifferences found: review the catalog by hand, then regenerate the index fixture with --index-out');

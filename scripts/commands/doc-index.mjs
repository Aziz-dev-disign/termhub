/**
 * Agent Intelligence phase 3 — DEVELOPMENT ONLY (never bundled).
 * Extracts the names listed by the official command documentation Markdown
 * pages, so the static catalog can be compared with them. Pure functions of
 * the page text: no network, no file access.
 */

/** Official pages read by the maintenance script (Markdown variants). */
export const DOC_PAGES = [
  { id: 'claude-cli-reference', agent: 'claude-code', url: 'https://code.claude.com/docs/en/cli-reference.md' },
  { id: 'claude-commands', agent: 'claude-code', url: 'https://code.claude.com/docs/en/commands.md' },
  { id: 'codex-developer-commands', agent: 'codex', url: 'https://learn.chatgpt.com/docs/developer-commands.md?surface=cli' },
];

/** Splits a Markdown table row on unescaped pipes. */
export function splitRow(line) {
  const cells = [];
  let cur = '';
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '\\' && line[i + 1] === '|') {
      cur += '|';
      i += 1;
    } else if (ch === '|') {
      cells.push(cur);
      cur = '';
    } else cur += ch;
  }
  cells.push(cur);
  return cells.slice(1, -1).map((cell) => cell.trim());
}

/** Rows (cells) of the first table after the heading line `heading`, until the next heading. */
export function tableRows(markdown, heading) {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start < 0) return [];
  const rows = [];
  let inTable = false;
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^#{1,6} /.test(line)) break;
    if (line.startsWith('|')) {
      inTable = true;
      const cells = splitRow(line);
      if (cells.every((cell) => /^:?-+:?$/.test(cell))) continue; // separator
      rows.push(cells);
    } else if (inTable) break;
  }
  return rows.slice(1); // drop the header row
}

/** Backticked segments of a cell (links unwrapped). */
export function codeSpans(cell) {
  return [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1].trim());
}

/** `/advisor [model|off]` → `/advisor`; `--add-dir <x>` → `--add-dir`. */
export function firstToken(text) {
  return text.split(/\s+/)[0];
}

/** `claude mcp add --web` → `claude mcp add`; `claude "query"` → `claude`; `cat file | …` → null. */
export function commandKey(text, exe) {
  const tokens = text.split(/\s+/);
  if (tokens[0] !== exe) return null;
  const out = [exe];
  for (const token of tokens.slice(1)) {
    if (/^[<["'\-|]/.test(token) || !/^[a-z][a-z0-9-]*$/.test(token)) break;
    out.push(token);
  }
  return out.join(' ');
}

/** Every `Requires [Claude Code ]vX.Y.Z or later` of a cell. */
export function minVersions(cell = '') {
  return [...cell.matchAll(/[Rr]equires?\b[^.|]*?\bv(\d+\.\d+\.\d+)/g)].map((m) => m[1]);
}

/** The row says the entry was removed (`Removed in vX.` or a bare `Removed.`). */
export function isRemoved(cell = '') {
  return /^Removed(?: in v\d+\.\d+\.\d+)?\./.test(cell.trim());
}

/** `/design consent` stays two words; `/add-dir <path>` → `/add-dir`. */
export function sessionName(span) {
  const tokens = span.split(/\s+/);
  const out = [tokens[0]];
  for (const token of tokens.slice(1)) {
    if (!/^[a-z][a-z0-9-]*$/.test(token)) break;
    out.push(token);
  }
  return out.join(' ');
}

/** `Removed in vX.Y.Z` of a cell, or null. */
export function removedIn(cell = '') {
  return /Removed in v(\d+\.\d+\.\d+)/.exec(cell)?.[1] ?? null;
}

/**
 * Every spelling the page writes in code anywhere (prose included), normalized
 * like row names: `/bg`, `--allowed-tools`, `claude plugins`. Used to accept
 * aliases the docs give in prose, never to accept a primary name.
 */
export function spellings(markdown, exe) {
  const out = new Set();
  for (const match of markdown.matchAll(/`([^`\n]+)`/g)) {
    const span = match[1].trim();
    if (span.startsWith('-')) out.add(firstToken(span));
    if (span.startsWith('/')) {
      out.add(firstToken(span));
      out.add(sessionName(span));
    }
    const key = commandKey(span, exe);
    if (key) out.add(key);
  }
  return [...out].sort();
}

/** Index of names per page: { rows: [{ table, key, names[] , text }], mentions: [...] }. */
export function indexPage(id, markdown) {
  const rows = [];
  if (id === 'claude-cli-reference') {
    for (const cells of tableRows(markdown, '## CLI commands')) {
      const text = codeSpans(cells[0])[0] ?? cells[0];
      rows.push({
        table: 'CLI commands',
        text,
        names: [commandKey(text, 'claude') ?? text],
        minVersions: minVersions(cells[1]),
        removedIn: removedIn(cells[1]),
        removed: isRemoved(cells[1]),
      });
    }
    for (const [heading, table] of [
      ['## CLI flags', 'CLI flags'],
      ['### System prompt flags', 'System prompt flags'],
    ]) {
      for (const cells of tableRows(markdown, heading)) {
        const spans = codeSpans(cells[0]);
        rows.push({
          table,
          text: cells[0],
          names: spans.map(firstToken),
          minVersions: minVersions(cells[1]),
          removedIn: removedIn(cells[1]),
          removed: isRemoved(cells[1]),
        });
      }
    }
  } else if (id === 'claude-commands') {
    for (const cells of tableRows(markdown, '## All commands')) {
      const spans = codeSpans(cells[0]);
      const marker = /\*\*\[Skill\]/.test(cells[1] ?? '') ? 'skill' : /\*\*\[Workflow\]/.test(cells[1] ?? '') ? 'workflow' : 'command';

      rows.push({
        table: 'All commands',
        text: cells[0],
        names: [...new Set(spans.map(sessionName))],
        marker,
        removed: isRemoved(cells[1]),
        removedIn: removedIn(cells[1]),
        minVersions: minVersions(cells[1]),
      });
    }
  } else if (id === 'codex-developer-commands') {
    for (const cells of tableRows(markdown, '## Built-in slash commands')) {
      const spans = codeSpans(cells[0]);
      rows.push({ table: 'Built-in slash commands', text: cells[0], names: [...new Set(spans.map(firstToken))] });
    }
    for (const match of markdown.matchAll(/^### (.+)$/gm)) {
      const spans = codeSpans(match[1]).filter((span) => span.startsWith('codex'));
      for (const span of spans) {
        rows.push({ table: 'Command details', text: match[1], names: [commandKey(span, 'codex') ?? span] });
      }
    }
  }
  // Every option token written inside a code span (`codex --ask-for-approval on-request` counts).
  const mentions = [
    ...new Set(
      [...markdown.matchAll(/`([^`\n]+)`/g)].flatMap((m) =>
        [...m[1].matchAll(/(?:^|\s)(--?[A-Za-z][A-Za-z0-9-]*)/g)].map((t) => t[1]),
      ),
    ),
  ].sort();
  const exe = id.startsWith('codex') ? 'codex' : 'claude';
  return { rows, mentions, spellings: spellings(markdown, exe) };
}

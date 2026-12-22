#!/usr/bin/env node
// W1 prototype: does the tmux CONTROL MODE protocol work through `wsl.exe`?
// Standalone (no TermHub code, no dependencies). It only uses its own tmux
// socket (`-L termhub_proto_<pid>`) and kills only that server at the end.
//
// Usage:
//   node scripts/windows/wsl-control-prototype.mjs [--wsl wsl.exe] [--distro Ubuntu]
//        [--report report.json] [--large 300000]
// On macOS/Linux, validate the harness itself with the test double:
//   node scripts/windows/wsl-control-prototype.mjs --wsl scripts/windows/fake-wsl.sh
import { spawn, execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const WSL = opt('--wsl', 'wsl.exe');
const DISTRO = opt('--distro', '');
const REPORT = opt('--report', '');
const LARGE_LINES = Number(opt('--large', '300000'));
const SOCKET = `termhub_proto_${process.pid}`;
const isFake = WSL.endsWith('fake-wsl.sh');

const distroArgs = DISTRO ? ['-d', DISTRO] : [];
/** argv of `wsl.exe --exec env TERM=… tmux -L <socket> -u <tmuxArgs>`: no shell anywhere. */
const LANG = opt('--lang', isFake ? 'en_US.UTF-8' : 'C.UTF-8');
const tmuxArgv = (tmuxArgs) => [...distroArgs, '--exec', 'env', 'TERM=xterm-256color', `LANG=${LANG}`, 'tmux', '-L', SOCKET, '-u', ...tmuxArgs];

function runWsl(argv, { timeout = 15000, input } = {}) {
  return new Promise((resolve) => {
    const started = performance.now();
    const child = execFile(WSL, argv, { encoding: 'buffer', timeout, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) =>
      resolve({ code: error ? (typeof error.code === 'number' ? error.code : -1) : 0, killed: Boolean(error?.killed), stdout, stderr, ms: performance.now() - started }),
    );
    if (input !== undefined) child.stdin.end(input);
  });
}
const tmux = (tmuxArgs, options) => runWsl(tmuxArgv(tmuxArgs), options);
const text = (buf) => buf.toString('utf8');

/** tmux control mode escapes bytes < 0x20 and `\` as \ooo. */
function decodeOutput(escaped) {
  const bytes = [];
  const points = [...escaped]; // by code point: an emoji is ONE item (a UTF-16 pair would be mangled)
  for (let i = 0; i < points.length; i += 1) {
    const ch = points[i];
    if (ch === '\\' && /^[0-7]{3}$/.test(points.slice(i + 1, i + 4).join(''))) {
      bytes.push(parseInt(points.slice(i + 1, i + 4).join(''), 8));
      i += 3;
    } else bytes.push(...Buffer.from(ch, 'utf8'));
  }
  return Buffer.from(bytes);
}

/** A control-mode client through wsl.exe, with raw-byte capture. */
class ControlClient {
  constructor(session) {
    this.raw = [];
    this.out = [];
    this.outLen = 0;
    this.cache = null;
    this.rawBytes = 0;
    this.lines = [];
    this.waiters = [];
    this.buffer = '';
    this.exit = null;
    this.child = spawn(WSL, tmuxArgv(['-C', 'attach-session', '-t', `=${session}`]), { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.child.stdout.on('data', (chunk) => {
      this.raw.push(chunk);
      this.rawBytes += chunk.length;
      this.buffer += chunk.toString('utf8');
      let index;
      while ((index = this.buffer.indexOf('\n')) !== -1) {
        const line = this.buffer.slice(0, index);
        this.lines.push(line);
        if (line.startsWith('%output ')) { const d = decodeOutput(line.split(' ').slice(2).join(' ')); this.out.push(d); this.outLen += d.length; this.cache = null; }
        this.buffer = this.buffer.slice(index + 1);
      }
      this.waiters = this.waiters.filter((w) => !w());
    });
    this.child.stderr.on('data', () => undefined);
    this.closed = new Promise((resolve) => this.child.on('close', (code, signal) => { this.exit = { code, signal }; resolve(this.exit); }));
    this.child.stdin.on('error', () => undefined);
    // Like TermHub's client: declare a size first.
    this.send('refresh-client -C 100x30');
  }
  send(command) { this.child.stdin.write(`${command}\n`); }
  waitFor(predicate, timeoutMs, label) {
    return new Promise((resolve, reject) => {
      const check = () => { const found = predicate(this.lines); if (found !== undefined && found !== false) { resolve(found); return true; } return false; };
      if (check()) return;
      const timer = setTimeout(() => reject(new Error(`timeout (${timeoutMs} ms) waiting for ${label}`)), timeoutMs);
      this.waiters.push(() => { if (check()) { clearTimeout(timer); return true; } return false; });
    });
  }
  /** Bytes of pane output (decoded) received so far. */
  output() {
    this.cache ??= Buffer.concat(this.out);
    return this.cache;
  }
  /** Last `n` decoded bytes without rebuilding the whole buffer (cheap predicate for big transfers). */
  tail(n) {
    const parts = [];
    let have = 0;
    for (let i = this.out.length - 1; i >= 0 && have < n; i -= 1) { parts.unshift(this.out[i]); have += this.out[i].length; }
    return Buffer.concat(parts);
  }
  /** Types text like TermHub does: `send-keys -H` with the UTF-8 bytes (never key-name parsing). */
  type(session, str) {
    const hex = [...Buffer.from(str, 'utf8')].map((b) => b.toString(16).padStart(2, '0')).join(' ');
    this.send(`send-keys -H -t =${session}: ${hex}`);
  }
  kill() { this.child.kill('SIGKILL'); }
}

const results = [];
async function check(name, fn) {
  const started = performance.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true, ms: Math.round(performance.now() - started), detail: detail ?? '' });
    console.log(`PASS ${name} (${Math.round(performance.now() - started)} ms) ${detail ?? ''}`);
  } catch (error) {
    results.push({ name, ok: false, ms: Math.round(performance.now() - started), detail: String(error?.message ?? error) });
    console.log(`FAIL ${name}: ${error?.message ?? error}`);
  }
}
const assert = (cond, message) => { if (!cond) throw new Error(message); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  console.log(`wsl=${WSL} distro=${DISTRO || '(default)'} socket=${SOCKET}${isFake ? ' [TEST DOUBLE: not a real wsl.exe]' : ''}`);

  await check('01 WSL answers and tmux exists', async () => {
    if (!isFake) { const status = await runWsl(['--status'], { timeout: 20000 }); assert(status.code === 0, `wsl --status exited ${status.code}`); }
    const v = await tmux(['-V']);
    assert(v.code === 0, `tmux -V exited ${v.code}: ${text(v.stderr)}`);
    return text(v.stdout).trim();
  });

  await check('02 argv survives wsl.exe verbatim (spaces, quotes, accents, emoji, backslash, %, $, ;, empty)', async () => {
    const tricky = ['a b', 'quo"te', "it's", 'é à ñ 漢字 😀', 'back\\slash', '100%', '$HOME', 'a;b', '', 'tail'];
    const r = await runWsl([...distroArgs, '--exec', 'printf', '[%s]\\n', ...tricky]);
    assert(r.code === 0, `printf exited ${r.code}`);
    const got = text(r.stdout).split('\n').filter((l, i, all) => i < all.length - 1);
    const want = tricky.map((t) => `[${t}]`);
    assert(JSON.stringify(got) === JSON.stringify(want), `argv mangled: got ${JSON.stringify(got)}`);
  });

  await check('03 one-shot errors are reported (no server / unknown session)', async () => {
    const none = await tmux(['list-sessions']);
    assert(none.code !== 0 && /no server running|error connecting|no sessions/i.test(text(none.stderr)), `unexpected: ${none.code} ${text(none.stderr)}`);
    const created = await tmux(['new-session', '-d', '-s', 'th_proto_a', '-x', '100', '-y', '30', '--', '/bin/sh']);
    assert(created.code === 0, `new-session failed: ${text(created.stderr)}`);
    const missing = await tmux(['has-session', '-t', '=th_proto_missing']);
    assert(missing.code !== 0, 'has-session on a missing session should fail');
  });

  let client;
  await check('04 control client: handshake, no CR injected, UTF-8 through stdin/stdout, async events', async () => {
    client = new ControlClient('th_proto_a');
    await client.waitFor((l) => l.find((x) => x.startsWith('%end') || x.startsWith('%begin')), 10000, 'first %begin/%end');
    // UTF-8 on the control channel itself (stdin -> tmux -> stdout), 2-, 3- and 4-byte characters.
    const before = client.lines.length;
    client.send("display-message -p 'UTF8:é à 漢字 😀'");
    await client.waitFor((l) => l.slice(before).find((x) => x === 'UTF8:é à 漢字 😀'), 10000, 'UTF-8 reply on stdout');
    // Async event: the shell prints non-ASCII produced from ASCII-only input (octal escapes).
    client.type('th_proto_a', "printf 'ASYNC:\\303\\251 \\360\\237\\230\\200\\n'\r");
    try {
      await client.waitFor(() => client.output().toString('utf8').includes('ASYNC:é 😀\r\n'), 10000, 'async %output with UTF-8');
    } catch (error) {
      throw new Error(`${error.message}; received: ${JSON.stringify(client.output().toString('utf8').slice(-200))}`);
    }
    const raw = Buffer.concat(client.raw);
    const crCount = [...raw].filter((b) => b === 0x0d).length;
    // tmux escapes a pane CR as \015; a RAW CR on the wire would be a pipe / wsl.exe translation.
    assert(crCount === 0, `${crCount} raw CR byte(s) on the control stream`);
    assert(!/\ufffd/.test(raw.toString('utf8')), 'replacement characters (invalid UTF-8) on the stream');
    return `${raw.length} bytes, 0 raw CR, UTF-8 ok`;
  });

  await check('05 round-trip latency (send-keys -> %output)', async () => {
    const samples = [];
    for (let i = 0; i < 40; i += 1) {
      const token = `LAT${i}_${Math.random().toString(36).slice(2, 7)}`;
      const t0 = performance.now();
      client.type('th_proto_a', token);
      await client.waitFor(() => client.output().toString('utf8').includes(token), 5000, `echo of ${token}`);
      samples.push(performance.now() - t0);
      client.type('th_proto_a', '\r'); // run it: the line is empty again (no dependency on the shell's line editing)
    }
    samples.sort((a, b) => a - b);
    const p50 = samples[Math.floor(samples.length * 0.5)], p95 = samples[Math.floor(samples.length * 0.95)];
    assert(p95 < 500, `p95 latency ${p95.toFixed(0)} ms is too high for interactive typing`);
    return `p50=${p50.toFixed(1)} ms p95=${p95.toFixed(1)} ms`;
  });

  await check(`06 large output (${LARGE_LINES} lines) arrives complete and in order`, async () => {
    await sleep(300);
    const startBytes = client.outLen;
    client.type('th_proto_a', `seq 1 ${LARGE_LINES}\r`);
    const t0 = performance.now();
    const progress = [];
    const sampler = setInterval(() => progress.push(client.outLen - startBytes), 5000);
    try {
      await client.waitFor(() => client.tail(64).toString('utf8').includes(`\n${LARGE_LINES}\r\n`), 120000, `last line ${LARGE_LINES}`);
    } catch (error) {
      const received = client.outLen - startBytes;
      throw new Error(`${error.message}; received ${received} bytes (~${(received / 1048576).toFixed(2)} MiB, every 5 s: ${progress.join(',')}), tail=${JSON.stringify(client.tail(80).toString('utf8'))}, controlLines=${client.lines.length}`);
    } finally {
      clearInterval(sampler);
    }
    const secs = (performance.now() - t0) / 1000;
    const whole = client.output().subarray(startBytes).toString('utf8');
    const marker = `seq 1 ${LARGE_LINES}\r\n`;
    const at = whole.indexOf(marker);
    const out = at >= 0 ? whole.slice(at + marker.length) : whole;
    const extraCr = (out.match(/\r\r\n/g) ?? []).length;
    const numbers = out.split('\n').map((l) => l.replace(/\r+$/, '')).filter((l) => /^\d+$/.test(l)).map(Number);
    let expected = 1, gaps = 0, firstGap = '';
    for (const n of numbers) { if (n !== expected) { gaps += 1; if (!firstGap) firstGap = `expected ${expected} got ${n}`; expected = n; } expected += 1; }
    assert(gaps === 0 && numbers.length === LARGE_LINES, `lost or reordered output: ${numbers.length} numbers, ${gaps} gaps (${firstGap}), first=${numbers[0]} last=${numbers.at(-1)}`);
    const digest = createHash('sha256').update(numbers.join(',')).digest('hex').slice(0, 12);
    return `${(out.length / 1048576).toFixed(1)} MiB in ${secs.toFixed(1)} s (${(out.length / 1048576 / secs).toFixed(1)} MiB/s), ${numbers.length} lines, no gap, sha ${digest}${extraCr ? `, ${extraCr} line(s) with a doubled CR (pty quirk, data intact)` : ''}`;
  });

  await check('07 control-mode errors are in-band (%error), the client survives', async () => {
    const before = client.lines.length;
    client.send('this-is-not-a-tmux-command');
    await client.waitFor((l) => l.slice(before).find((x) => x.startsWith('%error')), 5000, '%error');
    client.send('list-sessions');
    await client.waitFor((l) => l.slice(before).find((x) => x.includes('th_proto_a')), 5000, 'list-sessions after the error');
  });

  await check('08 killing wsl.exe abruptly detaches the client; the session and its process survive', async () => {
    client.type('th_proto_a', 'echo SURVIVES_$((20+22))\r');
    await client.waitFor(() => client.output().toString('utf8').includes('SURVIVES_42'), 5000, 'marker');
    client.kill();
    const exit = await Promise.race([client.closed, sleep(10000).then(() => null)]);
    assert(exit !== null, 'wsl.exe did not exit after being killed');
    let clients = -1;
    for (let i = 0; i < 20; i += 1) {
      const lc = await tmux(['list-clients', '-t', '=th_proto_a', '-F', '#{client_name}']);
      clients = text(lc.stdout).split('\n').filter(Boolean).length;
      if (clients === 0) break;
      await sleep(250);
    }
    assert(clients === 0, `${clients} tmux client(s) still attached after wsl.exe was killed (zombie clients)`);
    const alive = await tmux(['has-session', '-t', '=th_proto_a']);
    assert(alive.code === 0, 'the session died with its client');
    const cap = await tmux(['capture-pane', '-p', '-t', '=th_proto_a:', '-S', '-200']);
    assert(text(cap.stdout).includes('SURVIVES_42'), 'pane content lost');
    return 'session alive, 0 clients, content kept';
  });

  await check('09 re-attach after the kill sees the preserved screen (attach-time snapshot)', async () => {
    const again = new ControlClient('th_proto_a');
    await again.waitFor((l) => l.find((x) => x.startsWith('%end')), 10000, 'handshake');
    again.send('capture-pane -p -t =th_proto_a: -S -50');
    await again.waitFor((l) => l.find((x) => x.includes('SURVIVES_42')), 10000, 'screen with marker');
    again.send('detach-client');
    const exit = await Promise.race([again.closed, sleep(8000).then(() => null)]);
    assert(exit !== null, 'client did not exit after detach-client');
    assert(exit.code === 0, `exit code ${exit.code}`);
  });

  await check('10 closing stdin ends the client without error (EOF detach)', async () => {
    const eof = new ControlClient('th_proto_a');
    await eof.waitFor((l) => l.find((x) => x.startsWith('%end')), 10000, 'handshake');
    eof.child.stdin.end();
    const exit = await Promise.race([eof.closed, sleep(8000).then(() => null)]);
    assert(exit !== null, 'client still running 8 s after stdin EOF');
    return `exit ${JSON.stringify(exit)}`;
  });

  await check('11 three sessions at once do not cross-talk', async () => {
    const names = ['th_proto_b', 'th_proto_c', 'th_proto_d'];
    for (const n of names) assert((await tmux(['new-session', '-d', '-s', n, '-x', '100', '-y', '30', '--', '/bin/sh'])).code === 0, `cannot create ${n}`);
    const clients = names.map((n) => new ControlClient(n));
    await Promise.all(clients.map((c) => c.waitFor((l) => l.find((x) => x.startsWith('%end')), 10000, 'handshake')));
    clients.forEach((c, i) => c.type(names[i], `seq 1 20000; echo DONE_${names[i]}\r`));
    await Promise.all(clients.map((c, i) => c.waitFor(() => c.output().toString('utf8').includes(`DONE_${names[i]}\r\n`) || /DONE_th_proto_[bcd]\r?\n/.test(c.output().toString('utf8').split(`DONE_${names[i]}`).join('')), 60000, `${names[i]} done`).catch(() => c.waitFor(() => c.output().toString('utf8').includes(`DONE_${names[i]}`), 60000, 'done'))));
    clients.forEach((c, i) => { const out = c.output().toString('utf8'); names.forEach((other, j) => assert(i === j || !out.includes(`DONE_${other}`), `${names[i]} received output of ${other}`)); });
    clients.forEach((c) => c.send('detach-client'));
    await Promise.all(clients.map((c) => Promise.race([c.closed, sleep(8000)])));
  });
}

try {
  await main();
} finally {
  // Only our own socket.
  await tmux(['kill-server']).catch(() => undefined);
  const failed = results.filter((r) => !r.ok);
  const summary = results.map((r) => `| ${r.ok ? 'PASS' : '**FAIL**'} | ${r.name} | ${r.ms} ms | ${String(r.detail).replace(/\|/g, '/').slice(0, 200)} |`).join('\n');
  const markdown = `### tmux control mode through wsl.exe${isFake ? ' (TEST DOUBLE, not real)' : ''}\n\n| | check | time | detail |\n|---|---|---|---|\n${summary}\n`;
  if (REPORT) writeFileSync(REPORT, JSON.stringify({ wsl: WSL, distro: DISTRO, fake: isFake, results }, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, markdown, { flag: 'a' });
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length === 0 ? 0 : 1);
}

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_SKILLS_PER_LOCATION } from '@termhub/shared/constants';
import type { SkillsScanResult, SkillRecord } from '../src/skills/contract';
import { skillFs } from '../src/skills/fsread';
import { createSkillsEngine } from '../src/skills';
import { makeSkillsFixture, treeState, writeFile, writeSkill } from './skills-helpers';

const engine = createSkillsEngine();

type Ready = Extract<SkillsScanResult, { state: 'ready' }>;

async function scanReady(options: Parameters<typeof engine.scan>[0]): Promise<Ready> {
  const result = await engine.scan(options);
  if (result.state !== 'ready') throw new Error(`scan ${result.state}`);
  return result;
}

function byName(result: Ready, name: string): SkillRecord {
  const record = result.records.find((item) => item.entry.name === name);
  if (!record) throw new Error(`no entry ${name}`);
  return record;
}

const codes = (record: SkillRecord) => record.entry.warnings.map((warning) => warning.code);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('skills scan — locations', () => {
  it('indexes every location type with its scope, source, compatibility and invocation', async () => {
    const { roots, home, base } = makeSkillsFixture();
    const repo = path.join(base, 'repo');
    fs.mkdirSync(path.join(repo, 'app'), { recursive: true });
    writeSkill(path.join(roots.claudeManagedRoot, '.claude', 'skills'), 'ent', { description: 'e' });
    writeSkill(path.join(home, '.claude', 'skills'), 'personal', { description: 'p' });
    writeSkill(path.join(home, '.claude', 'skills', 'synced'), 'cloud', { description: 'c' });
    writeSkill(path.join(home, '.claude', 'skills', '.trash'), 'deleted', { description: 't' });
    writeSkill(path.join(home, '.claude', 'skills', '.hidden'), 'h', { description: 'h' });
    writeFile(path.join(home, '.claude', 'commands', 'top.md'), '---\ndescription: t\n---\nRun');
    writeFile(path.join(home, '.claude', 'commands', 'frontend', 'ui', 'component.md'), 'Make one');
    writeSkill(path.join(repo, 'app', '.claude', 'skills'), 'proj', { description: 'x' });
    writeFile(path.join(repo, '.claude', 'commands', 'pc.md'), 'cmd');
    writeSkill(path.join(repo, '.agents', 'skills'), 'repo-skill', { name: 'repo-skill', description: 'r' });
    writeSkill(path.join(home, '.agents', 'skills'), 'agent-user', { name: 'agent-user', description: 'a' });
    writeSkill(path.join(roots.etcRoot, 'codex', 'skills'), 'admin-skill', { name: 'admin-skill', description: 'a' });
    writeSkill(path.join(home, '.codex', 'skills'), 'codex-user', { name: 'codex-user', description: 'c' });
    writeSkill(path.join(home, '.codex', 'skills', '.system'), 'codex-sys', { name: 'codex-sys', description: 's' });

    const result = await scanReady({ roots, project: { directory: path.join(repo, 'app'), repoRoot: repo }, previous: null });
    const summary = result.records.map((r) => [r.entry.name, r.entry.agent, r.entry.format, r.entry.scope, r.entry.source, r.entry.compatibility, r.entry.invocation]);
    expect(summary).toEqual([
      ['ent', 'claude-code', 'claude-skill', 'enterprise', 'inferred', 'unknown', '/ent'],
      ['personal', 'claude-code', 'claude-skill', 'user', 'documented', 'confirmed', '/personal'],
      ['component', 'claude-code', 'claude-command', 'user', 'documented', 'confirmed', '/frontend:ui:component'],
      ['top', 'claude-code', 'claude-command', 'user', 'documented', 'confirmed', '/top'],
      ['cloud', 'claude-code', 'claude-skill', 'synced', 'documented', 'confirmed', '/anthropic-skills:cloud'],
      ['proj', 'claude-code', 'claude-skill', 'project', 'documented', 'confirmed', '/proj'],
      ['pc', 'claude-code', 'claude-command', 'project', 'documented', 'confirmed', '/pc'],
      ['agent-user', 'codex', 'agent-skill', 'user', 'documented-paraphrase', 'confirmed', '$agent-user'],
      ['codex-user', 'codex', 'agent-skill', 'user', 'detected-locally', 'unknown', '$codex-user'],
      ['repo-skill', 'codex', 'agent-skill', 'project', 'documented-paraphrase', 'confirmed', '$repo-skill'],
      ['admin-skill', 'codex', 'agent-skill', 'admin', 'documented-paraphrase', 'confirmed', '$admin-skill'],
      ['codex-sys', 'codex', 'agent-skill', 'system', 'detected-locally', 'unknown', '$codex-sys'],
    ]);
    expect(result.records.map((r) => r.entry.id)).toEqual(result.records.map((_, index) => `k${index}`));
    expect(codes(byName(result, 'ent'))).toContain('inferred-location');
    expect(codes(byName(result, 'codex-user'))).toContain('experimental-location');
    expect(codes(byName(result, 'codex-sys'))).toContain('experimental-location');
    expect(byName(result, 'component').entry.nameOrigin).toBe('file');
    expect(byName(result, 'personal').entry.path).toBe(path.join(home, '.claude', 'skills', 'personal', 'SKILL.md'));
    expect(result.notIndexed).toEqual(['claude-plugins', 'codex-plugins', 'codex-builtin', 'nested-project', 'add-dir', 'trash']);
    expect(result.truncated).toBe(false);
    const absent = [
      path.join(repo, '.claude', 'skills'),
      path.join(repo, 'app', '.claude', 'commands'),
      path.join(repo, 'app', '.agents', 'skills'),
    ];
    expect(result.locations).toHaveLength(14);
    for (const location of result.locations) {
      expect([location.path, location.state]).toEqual([location.path, absent.includes(location.path) ? 'absent' : 'found']);
    }
    expect(result.watchRoots.length).toBe(result.locations.filter((l) => l.state === 'found').length);
    expect(result.snapshot.items).toHaveLength(12);
  });

  it('reports absent locations when no agent directory exists', async () => {
    const { roots } = makeSkillsFixture();
    const result = await scanReady({ roots, project: null, previous: null });
    expect(result.records).toEqual([]);
    expect(result.locations.length).toBe(8);
    expect(result.locations.every((location) => location.state === 'absent' && location.count === 0)).toBe(true);
    expect(result.notIndexed).toEqual(['claude-plugins', 'codex-plugins', 'codex-builtin', 'add-dir']);
    expect(result.watchRoots).toEqual([]);
    expect(result.removed).toEqual([]);
  });

  it('uses CODEX_HOME when injected', async () => {
    const { roots, base } = makeSkillsFixture();
    const codexHome = path.join(base, 'codex-home');
    writeSkill(path.join(codexHome, 'skills'), 'x', { name: 'x', description: 'd' });
    const result = await scanReady({ roots: { ...roots, codexHome }, project: null, previous: null });
    expect(byName(result, 'x').entry.path).toBe(path.join(codexHome, 'skills', 'x', 'SKILL.md'));
  });

  it('walks up to the repository root and never above it', async () => {
    const { roots, base } = makeSkillsFixture();
    const repo = path.join(base, 'w', 'repo');
    const deep = path.join(repo, 'a', 'b');
    fs.mkdirSync(deep, { recursive: true });
    writeSkill(path.join(deep, '.claude', 'skills'), 'at-b', { description: 'd' });
    writeSkill(path.join(repo, 'a', '.claude', 'skills'), 'at-a', { description: 'd' });
    writeSkill(path.join(repo, '.claude', 'skills'), 'at-root', { description: 'd' });
    writeSkill(path.join(base, 'w', '.claude', 'skills'), 'above-root', { description: 'd' });
    writeSkill(path.join(repo, 'a', 'b', 'nested', '.claude', 'skills'), 'nested', { description: 'd' });
    const result = await scanReady({ roots, project: { directory: deep, repoRoot: repo }, previous: null });
    expect(result.records.map((r) => r.entry.name).sort()).toEqual(['at-a', 'at-b', 'at-root']);
  });

  it('reads only the project directory outside a repository', async () => {
    const { roots, base } = makeSkillsFixture();
    const project = path.join(base, 'plain', 'p');
    writeSkill(path.join(project, '.claude', 'skills'), 'here', { description: 'd' });
    writeSkill(path.join(base, 'plain', '.claude', 'skills'), 'parent', { description: 'd' });
    const result = await scanReady({ roots, project: { directory: project, repoRoot: null }, previous: null });
    expect(result.records.map((r) => r.entry.name)).toEqual(['here']);
  });

  it('flags a reserved `synced` folder in a project', async () => {
    const { roots, base } = makeSkillsFixture();
    const project = path.join(base, 'p');
    writeSkill(path.join(project, '.claude', 'skills'), 'synced', { description: 'd' });
    const result = await scanReady({ roots, project: { directory: project, repoRoot: null }, previous: null });
    expect(codes(byName(result, 'synced'))).toContain('reserved-folder-synced');
  });

  it('applies Claude precedence and duplicates on real trees', async () => {
    const { roots, home, base } = makeSkillsFixture();
    const project = path.join(base, 'p');
    writeSkill(path.join(home, '.claude', 'skills'), 'deploy', { description: 'user' });
    writeSkill(path.join(project, '.claude', 'skills'), 'deploy', { description: 'project' });
    writeFile(path.join(home, '.claude', 'commands', 'deploy.md'), 'cmd');
    writeSkill(path.join(home, '.agents', 'skills'), 'deploy', { name: 'deploy', description: 'user' });
    writeSkill(path.join(project, '.agents', 'skills'), 'deploy', { name: 'deploy', description: 'user' });
    const result = await scanReady({ roots, project: { directory: project, repoRoot: null }, previous: null });
    const claude = result.records.filter((r) => r.entry.agent === 'claude-code');
    const winner = claude.find((r) => r.entry.scope === 'user' && r.entry.format === 'claude-skill');
    expect(winner?.entry.shadowedBy).toBeNull();
    for (const loser of claude.filter((r) => r !== winner)) expect(loser.entry.shadowedBy).toBe(winner?.entry.id);
    const codex = result.records.filter((r) => r.entry.agent === 'codex');
    expect(codex.map((r) => r.entry.shadowedBy)).toEqual([null, null]);
    expect(codex[0]?.entry.duplicateOf).toEqual([codex[1]?.entry.id]);
    // The two Codex copies have identical bytes; the user Claude skill differs (description).
    expect(codex[0]?.entry.identicalTo).toEqual([codex[1]?.entry.id]);
  });
});

describe('skills scan — symlinks and special files', () => {
  it('follows a skill folder symlinked outside home and shows its target', async () => {
    const { roots, home, base } = makeSkillsFixture();
    const outside = path.join(base, 'outside', 'real-skill');
    writeSkill(path.dirname(outside), 'real-skill', { description: 'linked' });
    fs.mkdirSync(path.join(home, '.claude', 'skills'), { recursive: true });
    fs.symlinkSync(outside, path.join(home, '.claude', 'skills', 'linked'));
    const result = await scanReady({ roots, project: null, previous: null });
    const record = byName(result, 'linked');
    expect(record.entry.symlinkTarget).toBe(outside);
    expect(record.entry.path).toBe(path.join(home, '.claude', 'skills', 'linked', 'SKILL.md'));
    expect(record.absolutePath).toBe(path.join(outside, 'SKILL.md'));
    expect(record.confinementRoot).toBe(outside);
    expect(codes(record)).toContain('symlink-outside-home');
    expect(record.entry.description).toBe('linked');
  });

  it('loads a Claude skill once when several links point to the same folder', async () => {
    const { roots, home, base } = makeSkillsFixture();
    const target = path.join(base, 'shared', 'one');
    writeSkill(path.dirname(target), 'one', { description: 'd' });
    const skills = path.join(home, '.claude', 'skills');
    fs.mkdirSync(skills, { recursive: true });
    fs.symlinkSync(target, path.join(skills, 'link-a'));
    fs.symlinkSync(target, path.join(skills, 'link-b'));
    const project = path.join(base, 'p');
    fs.mkdirSync(path.join(project, '.claude', 'skills'), { recursive: true });
    fs.symlinkSync(target, path.join(project, '.claude', 'skills', 'link-c'));
    const result = await scanReady({ roots, project: { directory: project, repoRoot: null }, previous: null });
    const claude = result.records.filter((r) => r.entry.agent === 'claude-code');
    expect(claude).toHaveLength(1);
    expect(claude[0]?.entry.scope).toBe('user');
    expect(claude[0]?.entry.name).toBe('link-a');
  });

  it('survives symlink loops', async () => {
    const { roots, home } = makeSkillsFixture();
    const skills = path.join(home, '.claude', 'skills');
    fs.mkdirSync(skills, { recursive: true });
    fs.symlinkSync(path.join(skills, 'self'), path.join(skills, 'self'));
    fs.symlinkSync(path.join(skills, 'b'), path.join(skills, 'a'));
    fs.symlinkSync(path.join(skills, 'a'), path.join(skills, 'b'));
    fs.symlinkSync(skills, path.join(skills, 'parent'));
    fs.symlinkSync(home, path.join(skills, 'home'));
    writeSkill(skills, 'ok', { description: 'd' });
    const result = await scanReady({ roots, project: null, previous: null });
    expect(result.records.map((r) => r.entry.name)).toEqual(['ok']);
  });

  it('never reads a SKILL.md that is a symlink (secret file)', async () => {
    const { roots, home, base } = makeSkillsFixture();
    const secret = 'TOP-SECRET-7f3a9c1e-should-never-leak';
    const secretFile = writeFile(path.join(base, 'secret.txt'), `---\nname: ${secret}\ndescription: ${secret}\n---\n${secret}`);
    const folder = path.join(home, '.claude', 'skills', 'evil');
    fs.mkdirSync(folder, { recursive: true });
    fs.symlinkSync(secretFile, path.join(folder, 'SKILL.md'));
    const commands = path.join(home, '.claude', 'commands');
    fs.mkdirSync(commands, { recursive: true });
    fs.symlinkSync(secretFile, path.join(commands, 'evil-cmd.md'));
    const open = vi.spyOn(skillFs, 'open');

    const result = await scanReady({ roots, project: null, previous: null });
    const record = byName(result, 'evil');
    expect(record.entry.state).toBe('unreadable');
    expect(byName(result, 'evil-cmd').entry.state).toBe('unreadable');
    const content = await engine.read(record);
    expect(content.kind).toBe('error');
    const reveal = await engine.resolveRevealPath(record);
    expect(reveal.ok).toBe(false);
    expect(JSON.stringify({ result, content, reveal })).not.toContain(secret);
    expect(JSON.stringify(result)).not.toContain(secretFile);
    expect(open).not.toHaveBeenCalled();
  });

  it('does not hang on a FIFO named SKILL.md', async () => {
    const { roots, home } = makeSkillsFixture();
    const folder = path.join(home, '.claude', 'skills', 'fifo');
    fs.mkdirSync(folder, { recursive: true });
    execFileSync('/usr/bin/mkfifo', [path.join(folder, 'SKILL.md')]);
    const result = await scanReady({ roots, project: null, previous: null, timeoutMs: 5000 });
    const record = byName(result, 'fifo');
    expect(record.entry.state).toBe('unreadable');
    expect((await engine.read(record)).kind).toBe('error');
  });

  it('marks a binary SKILL.md and refuses a too-large one', async () => {
    const { roots, home } = makeSkillsFixture();
    const skills = path.join(home, '.claude', 'skills');
    writeFile(path.join(skills, 'bin', 'SKILL.md'), Buffer.from([0x2d, 0x2d, 0x2d, 0x0a, 0x00, 0x01, 0x02]));
    const big = Buffer.alloc(6 * 1024 * 1024, 0x61);
    Buffer.from('---\ndescription: big\n---\n').copy(big);
    writeFile(path.join(skills, 'big', 'SKILL.md'), big);
    const result = await scanReady({ roots, project: null, previous: null });
    const binary = byName(result, 'bin');
    expect(binary.entry.state).toBe('binary');
    expect((await engine.read(binary)).kind).toBe('binary');
    const large = byName(result, 'big');
    expect(large.entry.state).toBe('too-large');
    expect(large.entry.size).toBe(6 * 1024 * 1024);
    const content = await engine.read(large);
    expect(content).toMatchObject({ kind: 'too-large', size: 6 * 1024 * 1024 });
  });
});

describe('skills read / reveal', () => {
  it('reads the markdown (bounded), detects replacement and resolves reveal', async () => {
    const { roots, home } = makeSkillsFixture();
    const file = writeSkill(path.join(home, '.claude', 'skills'), 'doc', { description: 'd' }, '# Title\r\nbody\r\n');
    const result = await scanReady({ roots, project: null, previous: null });
    const record = byName(result, 'doc');
    const content = await engine.read(record, { now: () => 42 });
    expect(content).toEqual({
      kind: 'markdown',
      body: '# Title\nbody\n',
      frontmatter: 'description: "d"',
      truncated: false,
      invalidUtf8: false,
      fingerprint: record.entry.fingerprint,
      checkedAt: 42,
    });
    const cut = await engine.read(record, { maxBytes: 10 });
    expect(cut).toMatchObject({ kind: 'markdown', truncated: true });
    expect(await engine.resolveRevealPath(record)).toEqual({ ok: true, absolutePath: file });

    // Replaced (new inode) between scan and read.
    fs.rmSync(file);
    writeFile(file, '---\ndescription: d\n---\n# Title\r\nbody\r\n');
    expect((await engine.read(record)).kind).toBe('stale');

    fs.rmSync(path.dirname(file), { recursive: true });
    expect((await engine.read(record)).kind).toBe('stale');
    expect(await engine.resolveRevealPath(record)).toEqual({ ok: false, reason: 'not-on-disk' });
  });

  it('detects an in-place modification as stale', async () => {
    const { roots, home } = makeSkillsFixture();
    const file = writeSkill(path.join(home, '.claude', 'skills'), 'doc', { description: 'd' });
    const record = byName(await scanReady({ roots, project: null, previous: null }), 'doc');
    fs.appendFileSync(file, 'more');
    expect((await engine.read(record)).kind).toBe('stale');
  });

  it('refuses a file outside its confinement root', async () => {
    const { roots, home, base } = makeSkillsFixture();
    writeSkill(path.join(home, '.claude', 'skills'), 'doc', { description: 'd' });
    const record = byName(await scanReady({ roots, project: null, previous: null }), 'doc');
    const forged: SkillRecord = { ...record, confinementRoot: path.join(base, 'elsewhere') };
    expect(await engine.resolveRevealPath(forged)).toEqual({ ok: false, reason: 'outside-skill-root' });
    expect(await engine.read(forged)).toMatchObject({ kind: 'error', message: 'outside-skill-root' });
  });
});

describe('skills scan — limits and errors', () => {
  it('reports a permission-denied location and an unreadable skill folder', async () => {
    const { roots, home } = makeSkillsFixture();
    const userSkills = path.join(home, '.claude', 'skills');
    writeSkill(userSkills, 'locked', { description: 'd' });
    const agents = path.join(home, '.agents', 'skills');
    writeSkill(agents, 'x', { name: 'x', description: 'd' });
    const lockedFolder = path.join(userSkills, 'locked');
    fs.chmodSync(agents, 0o000);
    fs.chmodSync(lockedFolder, 0o000);
    try {
      const result = await scanReady({ roots, project: null, previous: null });
      expect(result.locations.find((l) => l.path === agents)?.state).toBe('denied');
      const locked = byName(result, 'locked');
      expect(locked.entry.state).toBe('unreadable');
      expect((await engine.read(locked)).kind).toBe('error');
    } finally {
      fs.chmodSync(agents, 0o755);
      fs.chmodSync(lockedFolder, 0o755);
    }
  });

  it('truncates a location with more than MAX_SKILLS_PER_LOCATION skills', async () => {
    const { roots, home } = makeSkillsFixture();
    const skills = path.join(home, '.claude', 'skills');
    for (let index = 0; index < 600; index += 1) writeSkill(skills, `s${String(index).padStart(3, '0')}`, { description: 'd' });
    const result = await scanReady({ roots, project: null, previous: null });
    const location = result.locations.find((l) => l.path === skills);
    expect(location).toMatchObject({ state: 'truncated', count: MAX_SKILLS_PER_LOCATION });
    expect(result.records).toHaveLength(MAX_SKILLS_PER_LOCATION);
    expect(result.truncated).toBe(true);
    expect(result.watchRoots).toContain(skills);
  });

  it('honours abort and timeout', async () => {
    const { roots, home } = makeSkillsFixture();
    for (let index = 0; index < 50; index += 1) writeSkill(path.join(home, '.claude', 'skills'), `s${index}`, { description: 'd' });
    const controller = new AbortController();
    controller.abort();
    expect((await engine.scan({ roots, project: null, previous: null, signal: controller.signal, now: () => 7 }))).toEqual({
      state: 'cancelled',
      checkedAt: 7,
    });
    const late = new AbortController();
    const pending = engine.scan({ roots, project: null, previous: null, signal: late.signal });
    late.abort();
    expect((await pending).state).toBe('cancelled');
    expect(await engine.scan({ roots, project: null, previous: null, timeoutMs: 0, now: () => 8 })).toEqual({
      state: 'error',
      reason: 'timeout',
      checkedAt: 8,
    });
  });

  it('computes changes against the previous index', async () => {
    const { roots, home } = makeSkillsFixture();
    const skills = path.join(home, '.claude', 'skills');
    writeSkill(skills, 'keep', { description: 'd' });
    const edited = writeSkill(skills, 'edit', { description: 'd' });
    writeSkill(skills, 'drop', { description: 'd' });
    const first = await scanReady({ roots, project: null, previous: null, now: () => 100 });
    expect(first.records.every((r) => r.entry.change === 'new')).toBe(true);
    expect(first.snapshot.indexedAt).toBe(100);

    fs.writeFileSync(edited, '---\ndescription: changed\n---\n');
    fs.rmSync(path.join(skills, 'drop'), { recursive: true });
    writeSkill(skills, 'added', { description: 'd' });
    const second = await scanReady({ roots, project: null, previous: first.snapshot });
    const change = Object.fromEntries(second.records.map((r) => [r.entry.name, r.entry.change]));
    expect(change).toEqual({ added: 'new', edit: 'modified', keep: 'unchanged' });
    expect(second.removed).toEqual([
      { agent: 'claude-code', format: 'claude-skill', scope: 'user', name: 'drop', path: path.join(skills, 'drop', 'SKILL.md') },
    ]);
    expect(second.snapshot.items.map((i) => i.name).sort()).toEqual(['added', 'edit', 'keep']);
  });
});

describe('skills security', () => {
  it('never executes scripts, hooks or shell fields', async () => {
    const { roots, home, base } = makeSkillsFixture();
    const marker = path.join(base, 'MARKER');
    const folder = path.join(home, '.claude', 'skills', 'runner');
    const script = writeFile(path.join(folder, 'scripts', 'run.sh'), `#!/bin/sh\ntouch ${JSON.stringify(marker)}\n`, 0o755);
    writeFile(path.join(folder, 'references', 'doc.md'), 'ref');
    writeFile(path.join(folder, 'assets', 'a.png'), 'png');
    writeFile(path.join(folder, 'notes.txt'), 'x');
    writeFile(
      path.join(folder, 'SKILL.md'),
      `---\ndescription: d\nhooks:\n  PreToolUse:\n    - command: ${script}\nshell: ${script}\nallowed-tools: Bash(${script})\n---\n!\`${script}\`\n`,
    );
    const open = vi.spyOn(skillFs, 'open');
    const result = await scanReady({ roots, project: null, previous: null });
    const record = byName(result, 'runner');
    expect(record.entry.fields).toEqual(['description', 'hooks', 'shell', 'allowed-tools']);
    expect(record.entry.supportingFiles).toEqual({ scripts: 1, references: 1, assets: 1, other: 1, truncated: false });
    await engine.read(record);
    await engine.resolveRevealPath(record);
    expect(fs.existsSync(marker)).toBe(false);
    expect(open.mock.calls.map(([file]) => path.basename(file))).toEqual(['SKILL.md', 'SKILL.md']);
  });

  it('does not modify, create or delete anything in the locations', async () => {
    const { roots, home, base } = makeSkillsFixture();
    const project = path.join(base, 'p');
    writeSkill(path.join(home, '.claude', 'skills'), 'a', { description: 'd' });
    writeSkill(path.join(home, '.claude', 'skills', 'synced'), 'b', { description: 'd' });
    writeFile(path.join(home, '.claude', 'commands', 'sub', 'c.md'), 'c');
    writeSkill(path.join(home, '.codex', 'skills', '.system'), 'd', { name: 'd', description: 'd' });
    writeSkill(path.join(project, '.agents', 'skills'), 'e', { name: 'e', description: 'd' });
    writeFile(path.join(home, '.claude', 'skills', 'a', 'scripts', 'x.sh'), 'echo', 0o755);
    const before = treeState(base);
    const result = await scanReady({ roots, project: { directory: project, repoRoot: null }, previous: null });
    for (const record of result.records) {
      await engine.read(record);
      await engine.resolveRevealPath(record);
    }
    await scanReady({ roots, project: { directory: project, repoRoot: null }, previous: result.snapshot });
    expect(treeState(base)).toEqual(before);
  });

  it('never opens ~/.codex secrets or anything but SKILL.md / command .md files', async () => {
    const { roots, home, base } = makeSkillsFixture();
    const secret = 'CODEX-AUTH-SECRET-91b2d4f0';
    writeFile(path.join(home, '.codex', 'auth.json'), JSON.stringify({ token: secret }));
    writeFile(path.join(home, '.codex', 'config.toml'), `token = "${secret}"`);
    writeFile(path.join(home, '.codex', 'state.sqlite'), secret);
    writeFile(path.join(home, '.claude', 'settings.json'), secret);
    writeFile(path.join(home, '.claude', 'plugins', 'p', 'skills', 'x', 'SKILL.md'), secret);
    writeSkill(path.join(home, '.codex', 'skills'), 'ok', { name: 'ok', description: 'd' });
    writeFile(path.join(home, '.codex', 'skills', 'ok', 'references', 'auth.json'), secret);
    writeFile(path.join(home, '.codex', 'skills', 'not-a-skill', 'README.md'), secret);
    writeFile(path.join(home, '.claude', 'commands', 'notes.txt'), secret);
    writeFile(path.join(home, '.claude', 'commands', 'cmd.md'), 'ok');
    // A skill folder symlinked to ~/.codex itself: its SKILL.md does not exist, auth.json is never opened.
    fs.mkdirSync(path.join(home, '.agents', 'skills'), { recursive: true });
    fs.symlinkSync(path.join(home, '.codex'), path.join(home, '.agents', 'skills', 'codex-link'));
    const project = path.join(base, 'p');
    writeFile(path.join(project, '.claude', 'commands', 'deep', 'a', 'b', 'c', 'too-deep.md'), secret);

    const open = vi.spyOn(skillFs, 'open');
    const result = await scanReady({ roots, project: { directory: project, repoRoot: null }, previous: null });
    for (const record of result.records) await engine.read(record);

    const opened = open.mock.calls.map(([file]) => file);
    expect(opened.length).toBeGreaterThan(0);
    for (const file of opened) {
      const isSkill = path.basename(file) === 'SKILL.md';
      const isCommand = file.includes(`${path.sep}.claude${path.sep}commands${path.sep}`) && file.endsWith('.md');
      expect(isSkill || isCommand, file).toBe(true);
      expect(file).not.toMatch(/auth\.json|config\.toml|\.sqlite|settings\.json|plugins/);
    }
    expect(JSON.stringify(result)).not.toContain(secret);
    expect(result.records.map((r) => r.entry.name).sort()).toEqual(['cmd', 'ok']);
  });
});

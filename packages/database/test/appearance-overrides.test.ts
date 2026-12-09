import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { insertProject, insertSession, makeTmpDir, openRaw, openTestDb } from './helpers';

function setup() {
  const file = path.join(makeTmpDir(), 'termhub.db');
  const db = openTestDb(file);
  const raw = openRaw(file);
  insertProject(raw, 'p1');
  insertProject(raw, 'p2');
  insertSession(raw, 's1', 'p1');
  insertSession(raw, 's2', 'p1');
  return { db, raw };
}

describe('appearance overrides repository', () => {
  it('get: null for a missing row, value null when nothing is stored', () => {
    const { db } = setup();
    expect(db.appearanceOverrides.get('project', 'nope')).toBeNull();
    expect(db.appearanceOverrides.get('session', 'nope')).toBeNull();
    expect(db.appearanceOverrides.get('project', 'p1')).toEqual({ value: null, unreadable: false });
    expect(db.appearanceOverrides.get('session', 's1')).toEqual({ value: null, unreadable: false });
  });

  it('set / get / list per target; set(null) clears; other columns unchanged', () => {
    const { db, raw } = setup();
    const projectBefore = raw.prepare("SELECT * FROM projects WHERE id = 'p1'").get() as Record<string, unknown>;
    const sessionBefore = raw.prepare("SELECT * FROM sessions WHERE id = 's2'").get() as Record<string, unknown>;

    expect(db.appearanceOverrides.set('project', 'p1', { themeId: 'nord', fontSize: 14 })).toBe(true);
    expect(db.appearanceOverrides.set('session', 's2', { cursorBlink: false })).toBe(true);
    expect(db.appearanceOverrides.get('project', 'p1')).toEqual({ value: { themeId: 'nord', fontSize: 14 }, unreadable: false });
    expect(db.appearanceOverrides.list('project')).toEqual([
      { id: 'p1', value: { themeId: 'nord', fontSize: 14 }, unreadable: false },
    ]);
    expect(db.appearanceOverrides.list('session')).toEqual([{ id: 's2', value: { cursorBlink: false }, unreadable: false }]);

    expect(raw.prepare("SELECT * FROM projects WHERE id = 'p1'").get()).toEqual({
      ...projectBefore,
      appearance_overrides: '{"themeId":"nord","fontSize":14}',
    });
    expect(raw.prepare("SELECT * FROM sessions WHERE id = 's2'").get()).toEqual({
      ...sessionBefore,
      appearance_overrides: '{"cursorBlink":false}',
    });

    expect(db.appearanceOverrides.set('project', 'p1', null)).toBe(true);
    expect(raw.prepare("SELECT appearance_overrides FROM projects WHERE id = 'p1'").pluck().get()).toBeNull();
    expect(db.appearanceOverrides.list('project')).toEqual([]);
  });

  it('set on a missing row returns false and writes nothing', () => {
    const { db } = setup();
    expect(db.appearanceOverrides.set('project', 'nope', { fontSize: 12 })).toBe(false);
    expect(db.appearanceOverrides.set('session', 'nope', { fontSize: 12 })).toBe(false);
    expect(db.appearanceOverrides.list('project')).toEqual([]);
  });

  it('a stored value that is not JSON is reported unreadable (not thrown, not echoed)', () => {
    const { db, raw } = setup();
    raw.prepare("UPDATE sessions SET appearance_overrides = '{oops' WHERE id = 's1'").run();
    raw.prepare("UPDATE projects SET appearance_overrides = X'00ff' WHERE id = 'p2'").run();
    expect(db.appearanceOverrides.get('session', 's1')).toEqual({ value: null, unreadable: true });
    expect(db.appearanceOverrides.list('session')).toEqual([{ id: 's1', value: null, unreadable: true }]);
    expect(db.appearanceOverrides.list('project')).toEqual([{ id: 'p2', value: null, unreadable: true }]);
  });

  it('deleting the row deletes its overrides', () => {
    const { db } = setup();
    db.appearanceOverrides.set('session', 's1', { fontSize: 20 });
    db.appearanceOverrides.set('project', 'p2', { fontSize: 20 });
    expect(db.sessions.delete('s1')).toBe(true);
    expect(db.projects.delete('p2')).toBe(true);
    expect(db.appearanceOverrides.list('session')).toEqual([]);
    expect(db.appearanceOverrides.list('project')).toEqual([]);
  });

  it('the column is not exposed by the project / session records', () => {
    const { db } = setup();
    db.appearanceOverrides.set('project', 'p1', { fontSize: 20 });
    db.appearanceOverrides.set('session', 's1', { fontSize: 20 });
    expect(Object.keys(db.projects.get('p1') ?? {})).not.toContain('appearanceOverrides');
    expect(Object.keys(db.sessions.getById('s1') ?? {})).not.toContain('appearanceOverrides');
  });

  it('rejects invalid arguments', () => {
    const { db } = setup();
    expect(() => db.appearanceOverrides.get('workspace' as never, 'p1')).toThrow(TypeError);
    expect(() => db.appearanceOverrides.set('project', '', {})).toThrow(TypeError);
    expect(() => db.appearanceOverrides.set('project', 'p1', { bad: Number.NaN })).toThrow(TypeError);
  });
});

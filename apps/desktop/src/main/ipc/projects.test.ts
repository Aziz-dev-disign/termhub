import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ BrowserWindow: { fromWebContents: vi.fn() }, dialog: { showOpenDialog: vi.fn() } }));

const { existingDirectory, pickDirectoryOptions } = await import('./projects');
const { MAIN_MESSAGES } = await import('../i18n');

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'termhub-picker-')));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('pick-directory defaultPath', () => {
  it('is only used when it is an existing directory', async () => {
    writeFileSync(join(dir, 'file.txt'), 'x');
    await expect(existingDirectory(dir)).resolves.toBe(dir);
    await expect(existingDirectory(join(dir, 'missing'))).resolves.toBeUndefined();
    await expect(existingDirectory(join(dir, 'file.txt'))).resolves.toBeUndefined();
    await expect(existingDirectory(undefined)).resolves.toBeUndefined();
  });
});

describe('pick-directory options', () => {
  it('folder picker in the interface language; defaultPath only when given', () => {
    expect(pickDirectoryOptions(MAIN_MESSAGES.en.pickDirectory)).toEqual({
      title: 'Choose a folder',
      buttonLabel: 'Choose',
      properties: ['openDirectory', 'createDirectory'],
    });
    expect(pickDirectoryOptions(MAIN_MESSAGES.fr.pickDirectory, dir)).toEqual({
      title: 'Choisir un dossier',
      buttonLabel: 'Choisir',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: dir,
    });
  });
});

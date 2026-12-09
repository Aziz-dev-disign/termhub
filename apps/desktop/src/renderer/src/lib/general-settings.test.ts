import { describe, expect, it } from 'vitest';

import { describeLoginItem, describeStartup, sessionDeletionMode } from './general-settings';

describe('sessionDeletionMode', () => {
  const on = { confirmSessionDeletion: true };
  const off = { confirmSessionDeletion: false };

  it('always uses the dialog while the confirmation is on', () => {
    expect(sessionDeletionMode(on, { status: 'process_exited' })).toBe('dialog');
    expect(sessionDeletionMode(on, { status: 'running' })).toBe('dialog');
  });

  it('deletes a stopped / ended session directly when the confirmation is off', () => {
    expect(sessionDeletionMode(off, { status: 'process_exited' })).toBe('direct');
    expect(sessionDeletionMode(off, { status: 'recovery_required' })).toBe('direct');
    expect(sessionDeletionMode(off, { status: 'error' })).toBe('direct');
  });

  it('keeps the dialog for a live session or an unknown one even when the confirmation is off', () => {
    expect(sessionDeletionMode(off, { status: 'running' })).toBe('dialog');
    expect(sessionDeletionMode(off, { status: 'detached' })).toBe('dialog');
    expect(sessionDeletionMode(off, undefined)).toBe('dialog');
  });
});

describe('describeLoginItem', () => {
  it('is disabled while unknown', () => {
    expect(describeLoginItem(null)).toMatchObject({ checked: false, disabled: true, requiresApproval: false });
  });

  it('explains the development build', () => {
    const view = describeLoginItem({ supported: false, reason: 'development' });
    expect(view).toMatchObject({ checked: false, disabled: true, requiresApproval: false });
    expect(view.description).toContain('Available in the installed app');
  });

  it('explains an unsupported system', () => {
    const view = describeLoginItem({ supported: false, reason: 'unsupported' });
    expect(view.disabled).toBe(true);
    expect(view.description).toContain('Not supported');
  });

  it('reflects the real enabled state', () => {
    expect(describeLoginItem({ supported: true, enabled: true, requiresApproval: false })).toMatchObject({
      checked: true,
      disabled: false,
      requiresApproval: false,
    });
    expect(describeLoginItem({ supported: true, enabled: false, requiresApproval: false })).toMatchObject({
      checked: false,
      disabled: false,
    });
  });

  it('asks for approval in System Settings', () => {
    const view = describeLoginItem({ supported: true, enabled: false, requiresApproval: true });
    expect(view.requiresApproval).toBe(true);
    expect(view.disabled).toBe(false);
    expect(view.description).toContain('Login Items');
  });
});

describe('describeStartup', () => {
  it('describes both values and always mentions the reconciliation of lost sessions', () => {
    expect(describeStartup(true)).toContain('last workspace is restored');
    expect(describeStartup(false)).toContain('empty workspace');
    expect(describeStartup(false)).toContain('tmux');
  });
});

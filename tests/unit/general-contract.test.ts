import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GENERAL_PREFERENCES,
  GeneralPreferencesSchema,
  SetGeneralPreferencesRequestSchema,
  SetLaunchAtLoginRequestSchema,
} from '../../packages/shared/src';

describe('general preferences contract', () => {
  it('defaults: restore on, confirmations on', () => {
    expect(GeneralPreferencesSchema.parse(DEFAULT_GENERAL_PREFERENCES)).toEqual({
      restoreWorkspace: true,
      confirmBeforeQuit: true,
      confirmSessionDeletion: true,
    });
    expect(Object.isFrozen(DEFAULT_GENERAL_PREFERENCES)).toBe(true);
  });

  it('patches are partial and strict', () => {
    expect(SetGeneralPreferencesRequestSchema.safeParse({ patch: {} }).success).toBe(true);
    expect(SetGeneralPreferencesRequestSchema.safeParse({ patch: { confirmBeforeQuit: false } }).success).toBe(true);
    expect(SetGeneralPreferencesRequestSchema.safeParse({ patch: { confirmBeforeQuit: 'no' } }).success).toBe(false);
    // Project deletion is always confirmed: there is no such preference.
    expect(SetGeneralPreferencesRequestSchema.safeParse({ patch: { confirmProjectDeletion: false } }).success).toBe(false);
    expect(SetGeneralPreferencesRequestSchema.safeParse({ patch: {}, extra: 1 }).success).toBe(false);
  });

  it('launch at login takes a boolean only', () => {
    expect(SetLaunchAtLoginRequestSchema.safeParse({ enabled: true }).success).toBe(true);
    expect(SetLaunchAtLoginRequestSchema.safeParse({ enabled: 'yes' }).success).toBe(false);
    expect(SetLaunchAtLoginRequestSchema.safeParse({ enabled: true, path: '/x' }).success).toBe(false);
  });
});

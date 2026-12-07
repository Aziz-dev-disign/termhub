import { describe, expect, it } from 'vitest';
import {
  AckRequestSchema,
  AttachRequestSchema,
  CreateTermHubSessionRequestSchema,
  DeleteProjectRequestSchema,
  MAX_WRITE_LENGTH,
  ResizeRequestSchema,
  SaveWorkspaceLayoutRequestSchema,
  StopSessionRequestSchema,
  WriteRequestSchema,
} from '@termhub/shared';

const ID = '3f0b7a52-8a8f-4c55-9a4a-0d1b2a3c4d5e';
const CLIENT = '6f1c2b3a-4d5e-4f60-8a1b-2c3d4e5f6a7b';

describe('Phase 9 IPC contract hardening', () => {
  it('projects:delete requires confirm: true (literal)', () => {
    expect(DeleteProjectRequestSchema.safeParse({ id: ID }).success).toBe(false);
    expect(DeleteProjectRequestSchema.safeParse({ id: ID, confirm: false }).success).toBe(false);
    expect(DeleteProjectRequestSchema.safeParse({ id: ID, confirm: 'true' }).success).toBe(false);
    expect(DeleteProjectRequestSchema.safeParse({ id: ID, confirm: true }).success).toBe(true);
    expect(DeleteProjectRequestSchema.safeParse({ id: ID, confirm: true, confirmDeleteSessionMetadata: true }).success).toBe(true);
  });

  it('request schemas are strict: unknown keys are rejected, also in nested objects', () => {
    expect(StopSessionRequestSchema.safeParse({ id: ID, confirm: true, extra: 1 }).success).toBe(false);
    expect(AttachRequestSchema.safeParse({ sessionName: 'termhub_a', cols: 80, rows: 24, x: 1 }).success).toBe(false);
    expect(ResizeRequestSchema.safeParse({ clientId: CLIENT, cols: 80, rows: 24, x: 1 }).success).toBe(false);
    const create = { projectId: ID, agentType: 'shell', startup: { mode: 'shell' }, cols: 80, rows: 24 };
    expect(CreateTermHubSessionRequestSchema.safeParse(create).success).toBe(true);
    expect(CreateTermHubSessionRequestSchema.safeParse({ ...create, startup: { mode: 'shell', command: 'x' } }).success).toBe(false);
    const layout = {
      version: 1,
      tabs: [{ id: 't', root: { type: 'pane', paneId: 'p', target: { kind: 'empty' } }, activePaneId: 'p' }],
      activeTabId: 't',
    };
    expect(SaveWorkspaceLayoutRequestSchema.safeParse({ layout }).success).toBe(true);
    const extraInPane = { ...layout, tabs: [{ ...layout.tabs[0], root: { ...layout.tabs[0]!.root, html: '<b>' } }] };
    expect(SaveWorkspaceLayoutRequestSchema.safeParse({ layout: extraInPane }).success).toBe(false);
  });

  it('terminal:write is bounded by MAX_WRITE_LENGTH; resize / ack are bounded', () => {
    expect(WriteRequestSchema.safeParse({ clientId: CLIENT, data: 'x'.repeat(MAX_WRITE_LENGTH) }).success).toBe(true);
    expect(WriteRequestSchema.safeParse({ clientId: CLIENT, data: 'x'.repeat(MAX_WRITE_LENGTH + 1) }).success).toBe(false);
    for (const size of [
      { cols: 1, rows: 24 },
      { cols: 1001, rows: 24 },
      { cols: 80, rows: 0 },
      { cols: 80, rows: 501 },
      { cols: 80.5, rows: 24 },
    ]) {
      expect(ResizeRequestSchema.safeParse({ clientId: CLIENT, ...size }).success, JSON.stringify(size)).toBe(false);
    }
    expect(AckRequestSchema.safeParse({ clientId: CLIENT, bytes: 0 }).success).toBe(false);
  });
});

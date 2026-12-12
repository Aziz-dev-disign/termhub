import { useEffect, useRef, useState } from 'react';
import type { PaneTarget } from '@termhub/shared/constants';
import { X } from 'lucide-react';

import { SessionAgent } from '@renderer/components/agents/AgentIcon';
import { TerminalView } from '@renderer/components/terminal/TerminalView';
import { IconButton } from '@renderer/components/ui/icon-button';
import { StatusIndicator } from '@renderer/components/ui/status-indicator';
import { usePaneSession, type PaneSession } from '@renderer/hooks/use-shown-session';
import { useTerminalAppearance } from '@renderer/hooks/use-terminal-appearance';
import { modalSurfaceOpen } from '@renderer/lib/focus-guard';
import { PANE_STATE_META } from '@renderer/lib/pane-state-meta';
import { fontMetricsKey } from '@renderer/lib/terminal-appearance';
import { estimateTerminalSize, terminalActions } from '@renderer/lib/terminal-registry';
import { cn } from '@renderer/lib/utils';
import { useTerminalArtStore } from '@renderer/stores/terminal-art-store';
import { useTerminalStore } from '@renderer/stores/terminal-store';
import { useWorkspaceStore } from '@renderer/stores/workspace-store';

import { PaneLoader } from './PaneLoader';
import { PaneSessionPicker } from './PaneSessionPicker';
import { SessionEndedPanel } from './SessionEndedPanel';
import { TerminalArtBackdrop } from './TerminalArtBackdrop';
import { TerminalEmptyState } from './TerminalEmptyState';
import type { Messages } from '@renderer/lib/i18n/messages';
import { useMessages } from '@renderer/stores/language-store';

/** The loader gives up waiting for the first output after this delay (an idle client may send nothing). */
const FIRST_OUTPUT_TIMEOUT_MS = 1500;

/** Padding around xterm inside a pane (must match the host classes below). */
const PAD_X = 16;
const PAD_Y = 12;

interface PaneViewProps {
  paneId: string;
  target: PaneTarget;
  active: boolean;
  /** The tab holds more than one pane: show the pane header and the active ring. */
  split: boolean;
  /** The workspace view is shown (focus is only given while visible). */
  visible: boolean;
}

function paneLabel(pane: PaneSession, m: Messages['workspace']['pane']): string {
  if (pane.record) return pane.record.name;
  if (pane.tmuxName) return pane.tmuxName;
  return pane.target.kind === 'empty' ? m.empty : m.unknownSession;
}

function PaneHeader({ pane, active }: { pane: PaneSession; active: boolean }) {
  const meta = PANE_STATE_META[pane.state];
  const m = useMessages();
  return (
    <div
      data-testid="pane-header"
      className={cn(
        'flex h-6 shrink-0 items-center gap-1.5 border-b border-border-subtle pr-1 pl-2.5 text-xs',
        active ? 'bg-surface/80 text-foreground/90' : 'bg-background text-muted-foreground',
      )}
    >
      <StatusIndicator state={meta.indicator} label={m.workspace.paneState[pane.state]} />
      {pane.record ? <SessionAgent agentType={pane.record.agentType} /> : null}
      <span className={cn('min-w-0 flex-1 truncate', !pane.record && pane.tmuxName && 'font-mono text-2xs')}>
        {paneLabel(pane, m.workspace.pane)}
      </span>
      <IconButton
        size="sm"
        label={m.workspace.pane.close}
        data-testid="pane-close-btn"
        onClick={(event) => {
          event.stopPropagation();
          void useWorkspaceStore.getState().closePane(pane.paneId);
        }}
      >
        <X />
      </IconButton>
    </div>
  );
}

/**
 * One pane: its own TerminalView + tmux client when attached, otherwise its
 * state (picker, not attached, disconnected, ended). Clicking or focusing it
 * makes it the active pane.
 */
export function PaneView({ paneId, target, active, split, visible }: PaneViewProps) {
  const pane = usePaneSession(paneId, target);
  const m = useMessages();
  const focusRequest = useWorkspaceStore((s) => s.focusRequest);
  const hostRef = useRef<HTMLDivElement>(null);
  const client = pane.client?.client ?? null;
  // Settings lot 2: effective appearance of this pane's session (Session >
  // Project > Global); a pane without a TermHub record uses the global one.
  const sessionId = pane.record?.id ?? (target.kind === 'session' ? target.sessionId : null);
  const { resolved, theme, behavior } = useTerminalAppearance(sessionId);
  const metricsKey = fontMetricsKey(resolved.value);
  const terminalArtActive = useTerminalArtStore((s) => Boolean(s.preferences?.enabled && s.rendered?.available));

  // Client whose first output is on screen: until then the loader covers the
  // (still empty) terminal.
  const [paintedClientId, setPaintedClientId] = useState<string | null>(null);
  const clientId = client?.clientId ?? null;
  useEffect(() => {
    if (clientId === null) return;
    const timer = setTimeout(() => setPaintedClientId(clientId), FIRST_OUTPUT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [clientId]);
  const loading = pane.state === 'attaching' || (clientId !== null && paintedClientId !== clientId);

  // The terminal fitted to another size than its attach size: re-attach once
  // at the fitted size (exact screen), at most once per 2 s per pane.
  const lastReattach = useRef(0);
  const onAttachSizeMismatch = (): void => {
    const now = Date.now();
    if (now - lastReattach.current < 2000) return;
    lastReattach.current = now;
    void useTerminalStore.getState().reattachPane(paneId);
  };

  // Estimated size for the first attach of a pane never measured by a terminal
  // (a measured size always wins: see terminal-store setPaneSize).
  useEffect(() => {
    const host = hostRef.current;
    if (!host || client) return;
    const measure = (): void => {
      const width = host.clientWidth - PAD_X;
      const height = host.clientHeight - PAD_Y;
      if (width <= 0 || height <= 0) return;
      useTerminalStore.getState().setPaneSize(paneId, estimateTerminalSize(metricsKey, width, height), 'estimate');
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [paneId, client, metricsKey]);

  // The active pane's terminal takes the keyboard focus when asked (tab /
  // pane switch, open from the sidebar or the palette). Retried once: a
  // closing dialog restores its own focus first.
  useEffect(() => {
    if (!active || !visible) return;
    const focus = (): void => {
      // A menu opened on this pane (right-click activates it) keeps the
      // focus: taking it would dismiss the menu. Closing it focuses the terminal.
      if (document.activeElement?.closest('[role="menu"]')) return;
      // An open modal (palette, dialog) owns the keyboard: typing meant for it
      // must never reach the shell. Its own close restores the focus.
      if (modalSurfaceOpen()) return;
      const actions = terminalActions(paneId);
      if (actions && !actions.hasFocus()) actions.focus();
    };
    const frame = requestAnimationFrame(focus);
    const timer = setTimeout(focus, 180);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [active, visible, focusRequest, paneId, client?.clientId]);

  const activate = (): void => useWorkspaceStore.getState().activatePane(paneId);

  return (
    <div
      data-testid="pane"
      data-pane-id={paneId}
      data-active={active ? 'true' : 'false'}
      data-session-id={target.kind === 'session' ? target.sessionId : ''}
      data-tmux-name={pane.tmuxName ?? ''}
      data-client-id={client?.clientId ?? ''}
      data-pane-state={pane.state}
      onPointerDownCapture={activate}
      onFocusCapture={activate}
      className={cn(
        'relative flex min-h-0 min-w-0 flex-1 flex-col bg-background',
        split &&
          (active
            ? 'after:pointer-events-none after:absolute after:inset-0 after:z-10 after:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_55%,transparent)]'
            : // Dimmed inactive pane; not on the light theme, where the white
            // backdrop would wash out the terminal's own (dark) colors.
            'opacity-[0.93] in-data-[theme=light]:opacity-100'),
      )}
    >
      {split ? <PaneHeader pane={pane} active={active} /> : null}
      <div
        ref={hostRef}
        className="relative min-h-0 flex-1"
        // Terminal Art makes xterm transparent: the art then sits on the
        // terminal theme background, never on the app theme (Settings lot 4:
        // a light app theme must not show through a dark terminal theme).
        style={client && terminalArtActive ? { backgroundColor: theme.colors.background } : undefined}
      >
        {/* Behind everything, including an attached xterm.js instance made transparent for it (TerminalView). */}
        <TerminalArtBackdrop />
        {client ? (
          <div
            data-testid="terminal-host"
            // The padding around xterm takes the theme background (a light
            // theme has no dark frame), except while Terminal Art shows through.
            style={terminalArtActive ? undefined : { backgroundColor: theme.colors.background }}
            // Subtle focus indicator: a faint inset ring while the terminal has focus.
            className="absolute inset-0 pt-2 pr-1 pb-1 pl-3 shadow-[inset_0_0_0_1px_transparent] transition-shadow duration-150 has-[[data-focused=true]]:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_22%,transparent)]"
          >
            <TerminalView
              key={client.clientId}
              paneId={paneId}
              clientId={client.clientId}
              initialSize={client.attachSize}
              autoFocus={active && visible}
              onFirstOutput={() => setPaintedClientId(client.clientId)}
              onAttachSizeMismatch={onAttachSizeMismatch}
              appearance={resolved.value}
              theme={theme}
              behavior={behavior}
            />
            {loading ? <PaneLoader label={paneLabel(pane, m.workspace.pane)} /> : null}
          </div>
        ) : pane.state === 'attaching' ? (
          <PaneLoader label={paneLabel(pane, m.workspace.pane)} />
        ) : target.kind === 'empty' ? (
          <div className="relative h-full">
            <PaneSessionPicker paneId={paneId} />
          </div>
        ) : pane.state === 'ended' && pane.record ? (
          <div className="relative h-full">
            <SessionEndedPanel session={pane.record} lastExit={pane.client?.lastExit ?? null} />
          </div>
        ) : (
          <div className="relative h-full">
            <TerminalEmptyState pane={pane} />
          </div>
        )}
      </div>
    </div>
  );
}

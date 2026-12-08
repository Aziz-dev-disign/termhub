import { LIVE_WORKSPACE_TABS } from '@termhub/shared/constants';

import { Panel, PanelContent, PanelHeader } from '@renderer/components/ui/panel';
import { SCROLLBACK_LINES, TERMINAL_FONT_SIZE, TERMINAL_LINE_HEIGHT } from '@renderer/lib/terminal-defaults';

import { Row } from './settings-ui';

/**
 * Read-only descriptions of behavior that is fixed today. Every line must
 * describe what TermHub really does (TERMHUB_SETTINGS_PREFERENCES.md §2:
 * no setting is shown before it is implemented).
 */

export function WindowAndQuitPanel() {
  return (
    <Panel data-testid="settings-window-quit">
      <PanelHeader
        title="Window and quitting"
        description="Closing the window and quitting TermHub are different actions."
      />
      <PanelContent>
        <dl>
          <Row label="Close the window">
            <span className="text-sm text-foreground/90">
              ⇧⌘W or the red button: TermHub stays active and every session keeps running.
            </span>
          </Row>
          <Row label="Quit TermHub">
            <span className="text-sm text-foreground/90">
              ⌘Q: terminal views are detached, tmux sessions keep running and are re-attached at the next launch.
            </span>
          </Row>
          <Row label="Stop a process">
            <span className="text-sm text-foreground/90">
              Only from a session’s menu, always with a confirmation.
            </span>
          </Row>
        </dl>
      </PanelContent>
    </Panel>
  );
}

export function TerminalDefaultsPanel() {
  return (
    <Panel data-testid="settings-terminal-defaults">
      <PanelHeader title="Current behavior" description="These terminal options are not configurable yet." />
      <PanelContent>
        <dl>
          <Row label="Font">
            <span className="text-sm text-foreground/90">
              JetBrains Mono (Menlo when unavailable), {TERMINAL_FONT_SIZE} px, line height {TERMINAL_LINE_HEIGHT}
            </span>
          </Row>
          <Row label="Cursor">
            <span className="text-sm text-foreground/90">Blinking block</span>
          </Row>
          <Row label="Scrollback">
            <span className="text-sm text-foreground/90">
              {SCROLLBACK_LINES.toLocaleString('en-US')} lines in the view; tmux keeps the session history
            </span>
          </Row>
          <Row label="Option key">
            <span className="text-sm text-foreground/90">Acts as Meta (Esc prefix), as in most terminals</span>
          </Row>
          <Row label="Dropped files">
            <span className="text-sm text-foreground/90">Their quoted path is inserted, never run</span>
          </Row>
        </dl>
      </PanelContent>
    </Panel>
  );
}

export function WorkspaceDefaultsPanel() {
  return (
    <Panel data-testid="settings-workspace-defaults">
      <PanelHeader title="Current behavior" description="These workspace options are not configurable yet." />
      <PanelContent>
        <dl>
          <Row label="Opening a session">
            <span className="text-sm text-foreground/90">
              A click opens it in a new tab; ⌥-click shows it in the current pane
            </span>
          </Row>
          <Row label="Live tabs">
            <span className="text-sm text-foreground/90">
              The {LIVE_WORKSPACE_TABS} most recent tabs stay attached for instant switching; older tabs re-attach when shown
            </span>
          </Row>
          <Row label="Closing a pane or tab">
            <span className="text-sm text-foreground/90">Detaches the view only: the tmux session keeps running</span>
          </Row>
          <Row label="Startup">
            <span className="text-sm text-foreground/90">
              The last workspace is restored; sessions lost after a restart are listed for an explicit restart
            </span>
          </Row>
        </dl>
      </PanelContent>
    </Panel>
  );
}

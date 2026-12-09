import { LIVE_WORKSPACE_TABS } from '@termhub/shared/constants';

import { Panel, PanelContent, PanelHeader } from '@renderer/components/ui/panel';
import { describeStartup } from '@renderer/lib/general-settings';
import { useGeneralStore } from '@renderer/stores/general-store';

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
              Asks first unless turned off in Confirmations.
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

/**
 * Terminal behavior that stays fixed (Settings lot 2 made font, colors,
 * cursor, scrollback, scrolling, copy on selection and the Option key
 * configurable: they are no longer listed here).
 */
export function TerminalDefaultsPanel() {
  return (
    <Panel data-testid="settings-terminal-defaults">
      <PanelHeader title="Current behavior" description="These terminal behaviors are not configurable." />
      <PanelContent>
        <dl>
          <Row label="Dropped files">
            <span className="text-sm text-foreground/90">Their quoted path is inserted, never run</span>
          </Row>
          <Row label="Clear (⇧⌘K)">
            <span className="text-sm text-foreground/90">
              Clears the terminal view only; the tmux session history is kept
            </span>
          </Row>
          <Row label="Font, colors, cursor">
            <span className="text-sm text-foreground/90">Settings › Appearance › Terminal appearance</span>
          </Row>
        </dl>
      </PanelContent>
    </Panel>
  );
}

export function WorkspaceDefaultsPanel() {
  const restoreWorkspace = useGeneralStore((s) => s.preferences.restoreWorkspace);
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
            <span data-testid="workspace-startup-behavior" className="text-sm text-foreground/90">
              {describeStartup(restoreWorkspace)}
            </span>
          </Row>
        </dl>
      </PanelContent>
    </Panel>
  );
}

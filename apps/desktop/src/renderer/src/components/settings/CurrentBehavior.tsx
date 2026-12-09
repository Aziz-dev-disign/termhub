import { Panel, PanelContent, PanelHeader } from '@renderer/components/ui/panel';
import { describeStartup } from '@renderer/lib/general-settings';
import { useGeneralStore } from '@renderer/stores/general-store';
import { useMessages } from '@renderer/stores/language-store';

import { Row } from './settings-ui';

/**
 * Read-only descriptions of behavior that is fixed today. Every line must
 * describe what TermHub really does (TERMHUB_SETTINGS_PREFERENCES.md §2:
 * no setting is shown before it is implemented).
 */

export function WindowAndQuitPanel() {
  const t = useMessages().settings.currentBehavior;
  return (
    <Panel data-testid="settings-window-quit">
      <PanelHeader
        title={t.windowTitle}
        description={t.windowDescription}
      />
      <PanelContent>
        <dl>
          <Row label={t.closeWindow}>
            <span className="text-sm text-foreground/90">{t.closeWindowText}</span>
          </Row>
          <Row label={t.quit}>
            <span className="text-sm text-foreground/90">{t.quitText}</span>
          </Row>
          <Row label={t.stopProcess}>
            <span className="text-sm text-foreground/90">{t.stopProcessText}</span>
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
  const t = useMessages().settings.currentBehavior;
  return (
    <Panel data-testid="settings-terminal-defaults">
      <PanelHeader title={t.title} description={t.terminalDescription} />
      <PanelContent>
        <dl>
          <Row label={t.droppedFiles}>
            <span className="text-sm text-foreground/90">{t.droppedFilesText}</span>
          </Row>
          <Row label={t.clear}>
            <span className="text-sm text-foreground/90">{t.clearText}</span>
          </Row>
          <Row label={t.fontColorsCursor}>
            <span className="text-sm text-foreground/90">{t.fontColorsCursorText}</span>
          </Row>
        </dl>
      </PanelContent>
    </Panel>
  );
}

/** Workspace behavior that stays fixed (Settings lot 5 made opening, live tabs and the default agent configurable). */
export function WorkspaceDefaultsPanel() {
  const restoreWorkspace = useGeneralStore((s) => s.preferences.restoreWorkspace);
  const m = useMessages();
  const t = m.settings.currentBehavior;
  return (
    <Panel data-testid="settings-workspace-defaults">
      <PanelHeader title={t.title} description={t.workspaceDescription} />
      <PanelContent>
        <dl>
          <Row label={t.closingPane}>
            <span className="text-sm text-foreground/90">{t.closingPaneText}</span>
          </Row>
          <Row label={t.startup}>
            <span data-testid="workspace-startup-behavior" className="text-sm text-foreground/90">
              {describeStartup(restoreWorkspace, m.settings.general)}
            </span>
          </Row>
        </dl>
      </PanelContent>
    </Panel>
  );
}

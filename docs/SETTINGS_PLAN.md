# Settings & Preferences: plan and progress

Specification: [`TERMHUB_SETTINGS_PREFERENCES.md`](../TERMHUB_SETTINGS_PREFERENCES.md).
This file records the audit decisions validated by the user (2026-12-08) and
the progress of each lot. One branch from an up-to-date `main` and one PR per lot.

## Decisions validated by the user

1. **Project instead of Workspace.** TermHub has a single workspace (tabs and
   splits); the intermediate level of the appearance inheritance is the
   project: **Session > Project > Global**.
2. **Deletion confirmations.** The "confirm before deleting" switches only skip
   the confirmation for removing the metadata of a session that is already
   stopped. Stopping a live process and deleting a project are always
   confirmed (CLAUDE.md §5 rule 9).
3. **Fonts.** A list of common developer fonts, each detected as installed or
   not (`document.fonts.check`), plus free entry and a Menlo fallback. No
   Local Font Access permission (every renderer permission stays denied).
4. **Postponed.** Font ligatures (the xterm addon reads font files from Node:
   incompatible with the sandboxed renderer), environment variables holding
   secrets (needs the macOS Keychain), free launch arguments for agents
   (only verified options, later), customizable shortcuts (read-only list
   first).

## Architecture constraints

- Global preferences: the existing `preferences` table (key / JSON value),
  no migration.
- Project / session appearance overrides: one nullable JSON column on
  `projects` and `sessions` (versioned migration), so deletion cascades.
- Appearance changes only update xterm options at runtime: no tmux, process,
  buffer or scrollback change.
- Theme import: file picker in the renderer + Zod validation and preview;
  export through a narrow Main IPC (save dialog).

## Lots

| Lot | Content | Status |
|---|---|---|
| 1 | Seven-section navigation, Diagnostics, read-only Shortcuts | Done, awaiting review |
| 2 | Terminal + terminal appearance (themes, typography, cursor, scrolling, inheritance, editor, JSON import/export) | To do |
| 3 | General (launch at login, confirm before quitting, restore and deletion switches) | To do |
| 4 | Application appearance (accent, UI font size, animations, light theme) | To do |
| 5 | Workspace & Sessions, Agents & CLI | To do |
| 6 | Language (System / English / Français) | To do |

## Lot 1: what was delivered

- **Navigation.** Settings shows a list of seven sections on the left
  (`settings-nav-<id>`) and one section at a time (`settings-section`,
  `data-section`). It opens on General; the last section shown is kept while
  the app runs (`ui-store.settingsSection`, `openSettings(section?)`).
- **Existing cards, moved without loss:**
  - General: Updates (unchanged), plus a read-only "Window and quitting" panel.
  - Appearance: Terminal Art (unchanged).
  - Agents & CLI: agent detection with Refresh and documentation links.
  - Diagnostics: Application, Terminal engine, Database, and the system
    information Refresh (moved from the header).
- **Status bar.** The engine and database items open Settings > Diagnostics.
  The floating database notice is hidden only in Diagnostics, which shows the
  same details.
- **Terminal and Workspace & Sessions.** Read-only "Current behavior" panels
  describing today's fixed behavior. No setting is shown before it exists.
- **Shortcuts.** A read-only, searchable list built from
  `lib/shortcut-catalog.ts`. A unit test checks every entry against the real
  handlers: `matchShortcut` for window-level keys, `buildAppMenuTemplate` for
  menu keys.
- **Terminal defaults.** The fixed values (font, size, line height,
  scrollback) moved to `lib/terminal-defaults.ts`, shared by TerminalView and
  Settings.

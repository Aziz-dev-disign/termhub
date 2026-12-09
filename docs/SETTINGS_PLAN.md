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
   not by comparing canvas text widths with the generic fallbacks
   (`document.fonts.check` reports missing local fonts as present), plus free
   entry; a missing font falls back to the bundled JetBrains Mono, then Menlo.
   No Local Font Access permission (every renderer permission stays denied).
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
| 1 | Seven-section navigation, Diagnostics, read-only Shortcuts | Done (PR #15) |
| 2 | Terminal + terminal appearance (themes, typography, cursor, scrolling, inheritance, editor, JSON import/export) | Done (PR #16) |
| 3 | General (launch at login, confirm before quitting, restore and deletion switches) | Done (PR #17) |
| 4 | Application appearance (accent, UI font size, animations, light theme) | Done (PR #18) |
| 5 | Workspace & Sessions, Agents & CLI | Done (PR #19) |
| 6 | Language (System / English / Français) | Done, awaiting review |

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

## Lot 2: what was delivered

- **Contract** (`packages/shared/src/appearance.ts`, subpath
  `@termhub/shared/appearance`): 7 immutable built-in themes (TermHub default,
  Dracula, One Dark, Solarized Dark, GitHub Light, Ubuntu, Nord), the strict
  JSON theme format, scoped appearance (theme, font, size, weight, line
  height, letter spacing, cursor) resolved per property Session > Project >
  Global, global behavior (scrollback, scroll sensitivity, smooth scrolling,
  copy on selection, Option as Meta). Defaults = the previous look.
- **Main.** Migration `0002_appearance_overrides` (nullable JSON column on
  `projects` and `sessions`, removed with the row); global values and custom
  themes in `preferences`; `appearance-service` validates on read (invalid
  stored values ignored, never logged), refuses changes to built-ins and
  silent overwrites, moves every reference of a deleted theme to its
  replacement in one transaction, exports through a native save dialog.
  Channels `appearance:*`, event `appearance:changed` to every window.
- **Renderer.** Options are applied live through `term.options` (the
  Terminal, its tmux client and the process are untouched; a font metric
  change refits like a window resize); scrollback applies to terminals opened
  afterwards. Remembered fitted sizes are keyed by font metrics.
  Settings > Appearance: scope selector (Global / project / session) with
  inherited values, per-property "Use inherited" and "Reset all overrides";
  theme grid; typography with detected fonts; cursor; static preview; theme
  editor (duplicate, edit custom, colour picker + HEX, restore original);
  delete with replacement; JSON import with preview and id collision
  renaming; export. Settings > Terminal: behavior. Session and project menus:
  "Terminal appearance…".
- **Fix.** Esc inside a Settings dropdown or dialog no longer leaves Settings.

Known limits: deleting a project or session does not broadcast
`appearance:changed` (its stale override entry is harmless: lookups are by
id); the "bold" weight asks for 800, rendered as 700 (bundled) or synthetic.

## Lot 3: what was delivered

- **Contract** (`@termhub/shared/general`): `restoreWorkspace`,
  `confirmBeforeQuit`, `confirmSessionDeletion` (all on by default) stored
  under `general.preferences`; the macOS login item is never stored, it is
  read from the system every time.
- **Launch at login.** SMAppService main app service
  (`app.get/setLoginItemSettings({type:'mainAppService'})`); unsupported in
  development builds; "requires approval" offers a button that opens System
  Settings > Login Items (fixed URL). A change that macOS did not apply is
  reported as `LOGIN_ITEM_FAILED`, never as a success. Tests use the
  `TERMHUB_LOGIN_ITEM_FAKE` hook (ignored when packaged), never the real
  login items.
- **Restore workspace on startup.** Off: the window starts with no tab and no
  selected project; Main still reconciles sessions with tmux; nothing saved
  is deleted until the workspace changes. The dev-data import (explicit user
  action) always restores what it imported.
- **Confirm before quitting.** The TermHub > Quit menu item (⌘Q) is a custom
  item: dialog Quit / Cancel (Cancel by default) with "Don't ask again".
  Closing the window, Dock quit, shutdown, signals and `app.quit()` from code
  never ask. The detach-on-quit logic is unchanged.
- **Confirm before deleting sessions.** Off: removing the metadata of a
  session that is already stopped happens without a dialog (single entry
  point `requestDelete`); live or unknown sessions still get the dialog and
  Main still refuses live ones. Deleting a project is always confirmed.

Known limits: the real login item of the installed app is verified by the
user only; if reading the login item status throws, it is shown as
unsupported (logged).

## Lot 4: what was delivered

- **Contract** (`@termhub/shared/ui-appearance`): `theme` (dark default /
  light / system), `accentColor` (`#RRGGBB`, 7 presets, violet default),
  `uiFontSize` (small / default / large / larger: −1 to +2 px on the whole
  interface type scale), `motion` (system / full / reduced). Stored under
  `ui.appearance`. Defaults = the previous look.
- **Main.** `nativeTheme.themeSource` follows the choice (native dialogs and
  menus match); every window background follows the theme (`#171719` dark,
  `#F7F7F8` light), also at creation, so there is no flash; with 'system',
  a macOS light/dark switch is broadcast live. Test hook
  `TERMHUB_SYSTEM_APPEARANCE_FAKE` (ignored when packaged) fakes the macOS
  value; tests never change the real appearance.
- **Renderer.** Light palette on `:root[data-theme="light"]` (body text
  15.9:1, hints ≥ 4.5:1, status colors ≥ 4.5:1); hard-coded colors moved to
  tokens. The type scale is variable (`--th-font-offset`). The stored
  appearance is cached in localStorage and applied before React renders.
  An accent below 4.5:1 against the theme background is shown darker
  (light) or lighter (dark) and the panel says so; text on the accent is
  dark or white by contrast. Reduced motion turns interface animations off
  (never the terminal). Terminal colors stay per terminal theme; with
  Terminal Art, the pane now shows the terminal theme background behind the
  art. Settings > Appearance: "Application" panel above Terminal appearance.

Not in this lot: UI density and sidebar appearance (§4.1), `color-scheme`
for native form controls. Known limits: the real macOS appearance switch and
Reduce motion are covered by unit tests and the fake only.

## Lot 5: what was delivered

- **Contract** (`@termhub/shared/workspace-preferences`), stored under
  `workspace.preferences`; defaults = previous behavior.
- **Open sessions in** New tab / Current pane: plain click in the sidebar
  and palette, and new sessions from the dialog, follow it; ⌥-click does the
  other one. The project view "Open" button follows it too (⌥-click: the
  other one; follow-up). Empty active pane / no tab / tab limit → active
  pane, as before.
- **Live tabs** 1–6: lowering detaches the older tabs' clients at once
  (tmux is never stopped); showing such a tab re-attaches behind the loader;
  raising re-attaches at once.
- **Default agent** preselected in New session when enabled and available,
  otherwise the shell (with a note in Settings).
- **Enabled agents**: Claude Code and Codex can be disabled for new sessions
  only. The dialog shows "Disabled in Settings" with a link; Main refuses
  `sessions.create` with `AGENT_DISABLED` before any detection, tmux or
  database work. Existing sessions (stop, restart, resume) are untouched; the
  shell is always enabled; nothing installs or authenticates an agent.

Not in this lot (decision): manual executable paths, free launch
arguments, customizable shortcuts.

### Lot 5 follow-up: discoverable actions

- **Native menu bar** exposes every app action: TermHub (About, Settings…,
  Hide, Quit), File (New Session…, New Project…, New Tab, Close Pane ⌘W,
  Close Window ⇧⌘W), Edit (roles, Find…, Clear Terminal), View (Command
  Palette…, Split Right, Split Down, Next / Previous Tab, Move Focus ›
  Left / Right / Up / Down, full screen), Window, Help (Keyboard Shortcuts →
  Settings > Shortcuts). Each new item has a stable id (`menu-<command>`),
  sends a `menu:command` (closed list `MENU_COMMANDS`, checked again in the
  renderer) and runs the same code path and guards as its shortcut (no-op
  while a dialog or the palette is open).
- **No accelerator on these items** (decision): on macOS
  `registerAccelerator: false` is not supported, so a declared key would be
  consumed by the menu before the page (swallowed or run twice). The keys are
  shown in the context menu, tooltips, the palette and Settings > Shortcuts.
  Only Close Pane (⌘W), Close Window (⇧⌘W) and Quit (⌘Q) declare one, as
  before.
- **Terminal right-click menu**: Split right ⌘D, Split down ⇧⌘D, New tab ⌘T,
  Close pane ⌘W (detach only), after Copy / Paste / Select all / Clear / Find.
  Right-clicking an inactive pane no longer loses the menu (the pane's focus
  request now leaves an open menu alone).
- **Tab bar**: Split right / Split down buttons on the right, disabled with
  the reason in the tooltip when the tab holds 4 panes.
- **Command palette**: New tab, Split right, Split down, Next / Previous tab,
  Find in terminal, Clear terminal, Keyboard shortcuts (with their keys).


## Lot 6: what was delivered

- **Contract** (`@termhub/shared/language`): preference `system` (default) /
  `en` / `fr`, stored under `ui.language`. `system` takes the first macOS
  preferred language TermHub supports (`app.getPreferredSystemLanguages()`),
  else English. Settings > General > Language; changes apply at once, no
  restart.
- **Renderer.** One catalog file per area in
  `renderer/src/lib/i18n/messages/{en,fr}/`; French is typed against English
  (a missing or extra key fails typecheck) and a unit test checks the shape and
  empty strings. `useMessages()` / `getMessages()` in `stores/language-store.ts`;
  plurals in `lib/i18n/plural.ts`, dates and relative times through Intl
  (`lib/i18n/format.ts`). The last language is cached and applied before React
  renders (`<html lang>` too). Error messages are localized by error code
  (`errorMessage(error, language)` in `lib/app-error.ts`); unknown codes keep
  Main's message.
- **Main.** Native menu (rebuilt on change, same ids and accelerators), quit
  confirmation and other native dialogs from `main/i18n/{en,fr}.ts`.
- **Never translated:** terminal output, commands, CLI output, project and
  session names, paths, tmux names, theme and font names, product names.
- **Tests.** `TERMHUB_SYSTEM_LANGUAGES_FAKE` (ignored when packaged) fakes the
  macOS languages; the e2e helper defaults to `en-US` and `--lang=en-US`, so
  the suite never depends on the machine language. `settings-language.spec.ts`
  covers System (fr / unsupported), explicit French live (terminal untouched),
  persistence and the first frame.

Also on this branch: the command palette hides actions that would do nothing.

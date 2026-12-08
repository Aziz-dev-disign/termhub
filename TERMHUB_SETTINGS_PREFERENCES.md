# TermHub --- Settings & Preferences

**Document type:** Functional and technical specification\
**Product:** TermHub\
**Platform:** macOS\
**Status:** Working specification\
**Language:** English for implementation identifiers; French for product
discussions

------------------------------------------------------------------------

## 1. Purpose

The Settings area gives users control over TermHub's global behavior,
visual appearance, terminal configuration, CLI tools, workspaces,
sessions and keyboard shortcuts.

The Settings interface is divided into seven sections:

    \# Section                Purpose
  ---- ---------------------- -----------------------------
     1 General                Global application behavior
     2 Appearance             Visual customization
     3 Terminal               Terminal configuration
     4 Agents & CLI           Tool configuration
     5 Workspace & Sessions   Environment management
     6 Shortcuts              Productivity
     7 Diagnostics            Technical information

The existing technical information currently displayed in Settings
(application runtime, tmux, database and agent detection) belongs in
**Diagnostics**. Preserve useful existing diagnostics and refresh
actions when reorganizing the interface.

## 2. Product principles

-   Keep TermHub local-first.
-   Persist user preferences locally.
-   Apply visual preferences immediately whenever technically possible.
-   Clearly distinguish visual preferences from process and session
    lifecycle settings.
-   Do not silently overwrite more specific preferences.
-   Do not restart, reset or terminate terminal processes when changing
    appearance settings.
-   Validate imported or user-provided configuration.
-   Keep the interface understandable: each setting should have a clear
    label, short description and sensible default.
-   Do not expose secrets in logs or store them as plaintext.

------------------------------------------------------------------------

# 3. General

**Purpose:** Configure the global behavior of TermHub.

## 3.1 Language

Available choices:

-   System
-   English
-   Français

Default: **System**.

Behavior: - System follows the macOS preferred language when
supported. - English is the fallback when the system language is not
supported. - Changing the language should not require an application
restart. - Translate TermHub UI elements, menus, notifications, dialogs
and application-generated messages. - Do not translate terminal output,
shell commands, CLI output, project names or user-created content.

## 3.2 Launch at login

Setting: **Launch TermHub at login**

-   Available on macOS when supported by the installed application.
-   Disabled by default.
-   The user can enable or disable it from Settings.
-   Use Electron's supported macOS login-item mechanism.
-   The displayed state must reflect the actual system configuration.
-   Handle system restrictions or failures without blocking the
    application.
-   Verify behavior in the packaged application, not only in
    development.

## 3.3 Restore workspace on startup

Setting: **Restore workspace on startup**

-   Enabled by default.
-   Restore the last workspace layout, selected project, open session
    tabs and supported view state.
-   Reconnect to TermHub-managed tmux sessions when they still exist.
-   Do not claim that an interrupted process has been restored after a
    macOS reboot.
-   Do not automatically rerun arbitrary commands or restart agents if
    doing so could cause side effects.
-   Reconcile persisted metadata with the actual tmux state.

## 3.4 Window closing and application quitting

Expected behavior:

-   Closing the main window hides/closes the window while TermHub
    remains active in the background.
-   Existing tmux sessions remain alive.
-   `Cmd+Q` quits the TermHub application.
-   On quit, detach terminal clients and preserve TermHub-managed tmux
    sessions.
-   Quitting TermHub must not implicitly kill tmux processes.

The UI must make the distinction between closing the window and quitting
the application clear.

## 3.5 Confirm before quitting

Setting: **Confirm before quitting**

-   Enabled by default.
-   Show a confirmation dialog when the user invokes the actual
    application quit action.
-   Do not show this dialog merely because the main window is closed.
-   Offer a "Don't ask again" option.
-   Persist the user's choice.

## 3.6 Deletion confirmations

Both settings are enabled by default:

-   **Confirm before deleting projects**
-   **Confirm before deleting sessions**

Confirmation dialogs must explain what is being deleted and the
consequences.

Important lifecycle rule: - Deleting project or session metadata must
not silently terminate a still-running tmux process. - Process
termination, detachment, metadata deletion and project deletion are
distinct operations. - Any destructive process action requires explicit
confirmation.

## 3.7 Updates

The user has indicated that update management is already implemented in
the MVP.

-   Preserve the existing update implementation.
-   Do not rebuild or duplicate it as part of this Settings work.
-   Keep its current behavior unless a separate task explicitly requests
    changes.

------------------------------------------------------------------------

# 4. Appearance

**Purpose:** Customize the visual appearance of TermHub and the
rendering of terminal sessions.

Appearance is divided into two areas:

1.  **Application Appearance** --- the TermHub interface.
2.  **Terminal Appearance** --- terminal colors, typography and
    rendering.

The user has approved advanced terminal customization inspired by Visual
Studio Code.

## 4.1 Application Appearance

Proposed settings:

  Setting              Options / behavior
  -------------------- ------------------------------------------------
  Application theme    Light / Dark / System
  Accent color         Preset colors and custom color, if implemented
  UI density           Comfortable / Compact
  Sidebar appearance   Expanded / Collapsed / Auto, where applicable
  UI font size         Configurable
  Animations           Enabled / Disabled

The existing TermHub visual identity should remain the default. The
exact default theme and accent color should be taken from the current
MVP implementation rather than invented during implementation.

## 4.2 Terminal theme scope and inheritance

The user has explicitly selected all three configuration scopes:

-   Global
-   Workspace
-   Session

Effective configuration priority:

**Session \> Workspace \> Global**

Behavior: - Global defines the default terminal appearance. - A
Workspace can override selected global properties. - A Session can
override selected Workspace properties. - If a property is not
overridden at a more specific scope, inherit it from the next level. -
Changing a global value must not overwrite explicit Workspace or Session
overrides. - Provide a clear way to reset a scope to inherited/default
values.

Conceptual model:

``` text
Global terminal preferences
        |
        v
Workspace overrides (optional)
        |
        v
Session overrides (optional)
        |
        v
Effective terminal appearance
```

## 4.3 Built-in terminal color themes

The first version should include a curated set of built-in themes, for
example:

-   Dracula
-   One Dark
-   Solarized Dark
-   GitHub Light
-   Ubuntu
-   Nord

These are proposed built-in choices. Their exact palettes must be
implemented as complete, internally consistent theme definitions.

Each theme should define: - Background - Foreground - Cursor - Cursor
accent - Selection background - ANSI colors 0--7 - Bright ANSI colors
8--15

Built-in themes are immutable. Users customize them by creating a copy.

The visual previews in product discussions are illustrative; they are
not authoritative color specifications.

## 4.4 Custom theme editor

The user has selected **built-in themes plus a custom color editor**.

Users should be able to: - Select a built-in theme. - Duplicate a
built-in or custom theme. - Edit supported colors individually. - Use a
color picker. - Enter a HEX color value directly. - Preview changes
immediately. - Save a custom theme. - Restore the original values of the
current editing draft. - Delete a custom theme. - Never modify a
built-in theme in place.

Deleting a custom theme that is currently assigned should trigger a
clear fallback choice or confirmation. Do not silently leave broken
references.

## 4.5 Terminal typography

Proposed configurable properties:

  Setting          Proposed behavior
  ---------------- -----------------------------------------------------
  Font family      Select an installed font
  Font size        Configurable, proposed range 10--24 px
  Font weight      Normal / Medium / Bold, subject to renderer support
  Line height      Configurable
  Letter spacing   Configurable
  Font ligatures   Enabled / Disabled

Font choices should be based on fonts actually available on the user's
Mac. Provide a fallback font if the selected font is unavailable.

Examples of fonts developers may commonly use include JetBrains Mono,
Fira Code and Meslo, but do not assume they are installed.

## 4.6 Cursor and terminal rendering

Proposed settings:

  Setting                Options
  ---------------------- ---------------------------------------
  Cursor style           Block / Underline / Bar
  Cursor blinking        Enabled / Disabled
  Scrollback             Configurable number of retained lines
  Smooth scrolling       Enabled / Disabled, if supported
  Copy on selection      Enabled / Disabled, if supported
  Selection appearance   Theme color or custom supported color

Only expose settings that can be implemented reliably with the current
xterm.js version and TermHub architecture.

## 4.7 Live preview and safe application

Appearance changes should update the terminal renderer without
restarting the shell, tmux session or agent.

Changing a theme or visual preference must never: - Kill or restart a
tmux process. - Recreate a terminal process. - Reset terminal content. -
Clear scrollback. - Execute shell commands. - Change agent conversation
state.

Preserve terminal buffer and process state while applying supported
xterm.js option updates.

If a setting cannot be changed safely at runtime, explain that
limitation in the UI rather than silently restarting a session.

## 4.8 Theme import and export

The user has selected:

**Built-in themes + JSON import/export.**

Users can: - Export a custom theme to JSON. - Import a theme from
JSON. - Validate the file before saving. - Preview the imported theme
before applying it. - Cancel an import without changing existing
preferences.

Security and validation: - Validate imported data with Zod. - Validate
color formats and required properties. - Reject malformed or unsupported
data. - Do not execute code from theme files. - Prevent duplicate
identifiers. - Never overwrite an existing theme silently. - Do not
allow imported themes to modify application behavior, commands,
environment variables or filesystem paths.

### Proposed JSON format

This is a proposed schema example; align the final TypeScript/Zod schema
with the existing codebase.

``` json
{
  "id": "my-custom-theme",
  "name": "My Custom Theme",
  "type": "dark",
  "version": 1,
  "colors": {
    "background": "#1E1E2E",
    "foreground": "#CDD6F4",
    "cursor": "#F5E0DC",
    "cursorAccent": "#1E1E2E",
    "selectionBackground": "#45475A",
    "ansi": [
      "#45475A",
      "#F38BA8",
      "#A6E3A1",
      "#F9E2AF",
      "#89B4FA",
      "#F5C2E7",
      "#94E2D5",
      "#BAC2DE",
      "#585B70",
      "#F38BA8",
      "#A6E3A1",
      "#F9E2AF",
      "#89B4FA",
      "#F5C2E7",
      "#94E2D5",
      "#A6ADC8"
    ]
  }
}
```

The `ansi` array contains exactly 16 entries, with indices 0--7
representing standard ANSI colors and 8--15 representing bright colors.

## 4.9 Appearance acceptance criteria

-   [ ] User can select an application theme.
-   [ ] User can select a global terminal theme.
-   [ ] User can override terminal appearance per Workspace.
-   [ ] User can override terminal appearance per Session.
-   [ ] Session \> Workspace \> Global inheritance works per property.
-   [ ] User can create and save custom themes.
-   [ ] Built-in themes cannot be modified in place.
-   [ ] User can import and export custom themes as JSON.
-   [ ] Invalid theme files are rejected safely.
-   [ ] Preview updates without a page reload.
-   [ ] Terminal buffer and scrollback remain intact.
-   [ ] tmux processes and agents remain untouched.
-   [ ] Preferences persist after restarting TermHub.

------------------------------------------------------------------------

# 5. Terminal

**Purpose:** Configure terminal operation and behavior. This section is
distinct from Terminal Appearance, which controls colors and visual
rendering.

The exact options in this section must be reconciled with the current
terminal engine and xterm.js implementation before development.

Potential areas to specify:

-   Default shell.
-   Shell executable path.
-   Shell launch arguments.
-   Default working directory behavior.
-   Environment variables, with secure handling for sensitive values.
-   Terminal scrollback behavior, if not managed under Appearance.
-   Copy/paste behavior.
-   Right-click behavior.
-   New terminal behavior.
-   Terminal process and tmux connection behavior.

Do not expose a setting unless its behavior is defined and supported.
Avoid duplicating a setting in both Terminal and Appearance; choose one
canonical location.

------------------------------------------------------------------------

# 6. Agents & CLI

**Purpose:** Configure the command-line tools supported by TermHub.

The MVP supports: - Claude Code - OpenAI Codex CLI - Ordinary shell

Potential configuration areas:

-   Detect installed CLI tools.
-   Display detected executable path and version.
-   Allow manual executable path configuration where needed.
-   Enable or disable an agent integration.
-   Configure supported launch arguments.
-   Configure tool-specific options only when supported by the installed
    CLI.
-   Display clear status when a CLI is missing or unavailable.

Technical rules: - Use provider-specific adapters. - Keep agent identity
separate from TermHub session identity and tmux session identity. - Do
not invent or assume CLI flags. - Verify supported commands and resume
behavior against the installed CLI and its official documentation. -
Never automatically rerun an agent command after restoration if this
could create side effects. - Do not store credentials or secrets in
plaintext.

The exact settings and supported options for each CLI remain to be
specified after auditing the current adapters.

------------------------------------------------------------------------

# 7. Workspace & Sessions

**Purpose:** Manage the user's working environment and session behavior.

This section complements the General startup restoration setting.

Potential areas:

-   Default workspace behavior.
-   Workspace-specific defaults.
-   Session tab behavior.
-   Split-view behavior.
-   Default layout for new sessions.
-   Session naming and organization.
-   Session restoration and reconnection preferences.
-   Behavior when a session is closed, detached or stopped.
-   Workspace deletion behavior.

Critical lifecycle distinctions:

  -----------------------------------------------------------------------
  Operation                           Meaning
  ----------------------------------- -----------------------------------
  Close tab                           Remove the view from the current UI

  Detach                              Disconnect the terminal client
                                      while preserving the tmux session

  Stop process                        Explicitly terminate the relevant
                                      process

  Delete metadata                     Remove TermHub's stored record

  Delete project                      Remove the project from TermHub
  -----------------------------------------------------------------------

These operations must not be conflated.

Never kill unknown tmux sessions or sessions not owned by TermHub.
Destructive operations require explicit confirmation.

The exact user-facing options remain to be specified after reviewing the
existing Workspace and Session implementation.

------------------------------------------------------------------------

# 8. Shortcuts

**Purpose:** Improve productivity through keyboard shortcuts.

Potential capabilities:

-   Display all available shortcuts.
-   Search shortcuts by name or action.
-   Customize supported shortcuts.
-   Detect conflicting key combinations.
-   Restore default shortcuts.
-   Provide platform-appropriate labels for macOS.

Candidate actions to document and verify against the actual UI:

-   New project.
-   New terminal session.
-   Close current tab.
-   Switch between tabs.
-   Split terminal.
-   Toggle sidebar.
-   Open Settings.
-   Focus terminal.
-   Search sessions.

Do not document a shortcut as available until it is implemented and
tested.

------------------------------------------------------------------------

# 9. Diagnostics

**Purpose:** Display technical information about TermHub and its
dependencies.

Move the existing diagnostic information into this section without
losing current capabilities.

## 9.1 Application

Preserve the existing information where available: - TermHub version. -
Platform. - Electron version. - Node.js version. - Chromium version.

## 9.2 Terminal engine

Preserve: - tmux availability. - tmux version. - Executable path. -
Socket information. - Existing refresh or diagnostic actions.

## 9.3 Database

Preserve: - SQLite status. - Database location. - Migration status. -
Existing refresh or diagnostic actions.

## 9.4 Agents

Preserve: - Detected CLI tools. - Availability status. - Version and
executable path where available. - Existing refresh or diagnostic
actions.

## 9.5 Diagnostic safety

-   Do not display secrets.
-   Avoid exposing sensitive environment variables.
-   Treat local paths as diagnostic information.
-   Do not run destructive repair operations automatically.
-   Clearly distinguish a warning from an error.
-   Refresh diagnostics without disrupting active terminal sessions.

------------------------------------------------------------------------

# 10. Technical architecture guidance

The following is guidance to reconcile with the existing implementation,
not permission to introduce a parallel architecture.

  -----------------------------------------------------------------------
  Layer                               Responsibility
  ----------------------------------- -----------------------------------
  React                               Settings pages and controls

  Zustand                             Frontend preference state

  xterm.js                            Terminal rendering and supported
                                      runtime options

  Zod                                 Validation of settings and imported
                                      themes

  SQLite + Drizzle                    Local persistence

  Electron Main                       System integration and trusted
                                      filesystem operations

  Preload + IPC                       Minimal, validated communication
                                      between Renderer and Main
  -----------------------------------------------------------------------

Implementation requirements: - Inspect existing stores, services,
database schema and IPC before changing them. - Reuse existing
abstractions where appropriate. - Keep Renderer isolated from Node.js
and filesystem access. - Validate IPC inputs. - Do not expose broad
process or filesystem APIs to the Renderer. - Avoid storing secrets in
plaintext. - Add migrations safely and preserve existing user data.

------------------------------------------------------------------------

# 11. Implementation plan

Implement incrementally. Do not attempt to build all seven sections in
one large change.

## Phase 1 --- Audit existing Settings

-   Inspect the current Settings screen.
-   Identify existing settings and diagnostic cards.
-   Identify existing persistence and IPC mechanisms.
-   Map current terminal and agent configuration.
-   Produce a list of reusable components and required changes.
-   Identify any conflicts with existing MVP behavior.

**Deliverable:** audit report and implementation plan.

## Phase 2 --- Settings navigation and structure

-   Organize the seven Settings sections.
-   Move existing technical cards to Diagnostics.
-   Preserve existing diagnostic actions.
-   Add section navigation and consistent layouts.

**Deliverable:** reorganized Settings interface without regressions.

## Phase 3 --- General

-   Implement language preference if not already present.
-   Implement launch-at-login setting.
-   Implement startup restoration preference.
-   Implement close/quit behavior and confirmation preferences.
-   Implement deletion confirmations.
-   Preserve existing update management.

**Deliverable:** General preferences with persistence and tests.

## Phase 4 --- Appearance

-   Implement application appearance.
-   Implement terminal theme model and built-in themes.
-   Implement Global / Workspace / Session inheritance.
-   Implement terminal typography and cursor preferences.
-   Implement live preview.
-   Implement custom theme editor.
-   Implement JSON import/export.

**Deliverable:** complete Appearance module.

## Phase 5 --- Terminal

-   Audit existing terminal settings.
-   Implement only supported and non-duplicated operational preferences.
-   Add validation and persistence.

**Deliverable:** Terminal configuration.

## Phase 6 --- Agents & CLI

-   Audit current adapters and detection.
-   Add supported executable and launch configuration.
-   Verify behavior for each supported CLI.

**Deliverable:** Agents & CLI settings.

## Phase 7 --- Workspace & Sessions

-   Implement supported workspace/session preferences.
-   Preserve process lifecycle guarantees.
-   Test detach, reconnect and restoration.

**Deliverable:** Workspace & Sessions preferences.

## Phase 8 --- Shortcuts

-   Document existing shortcuts.
-   Add customization only where supported.
-   Validate conflicts and reset behavior.

**Deliverable:** Shortcuts settings.

## Phase 9 --- Diagnostics

-   Consolidate current diagnostic cards.
-   Preserve refresh actions.
-   Improve error and warning states.
-   Verify diagnostics do not disrupt sessions.

**Deliverable:** Diagnostics section.

## Phase 10 --- Quality assurance

Test: - Preference persistence after application restart. - Default
values for new and existing users. - Migration from existing database
versions. - Language changes. - Launch-at-login behavior in packaged
macOS builds. - Window close versus application quit. - Project/session
deletion confirmations. - Appearance inheritance and overrides. - Theme
import/export and invalid files. - Runtime theme updates without
terminal resets. - CLI missing/unavailable cases. - Workspace/session
restoration. - Diagnostic refresh while terminals are active.

------------------------------------------------------------------------

# 12. Definition of Done

A Settings section is complete only when:

-   Its behavior is clearly defined.
-   Its defaults are documented.
-   Its values persist correctly.
-   Its UI reflects the effective value.
-   Invalid values are rejected safely.
-   Existing MVP behavior is preserved.
-   Relevant automated tests pass.
-   Destructive actions are protected.
-   No terminal or tmux lifecycle regression is introduced.

------------------------------------------------------------------------

# 13. Instructions for Claude Code

Before implementing:

1.  Read `CLAUDE.md`, `CAHIER_DES_CHARGES.md` and
    `IMPLEMENTATION_PLAN.md` if they exist in the repository.
2.  Inspect the current codebase and existing Settings implementation.
3.  Compare the implementation with this specification.
4.  Identify existing features that are already implemented.
5.  Do not rebuild features that already work.
6.  Report missing, partial and complete features separately.
7.  Identify schema migrations and IPC changes required.
8.  Propose a phased implementation plan.

Start with the audit and the Settings navigation structure. Do not begin
a large refactor or implement all sections at once.

Wait for approval before moving from the audit to implementation.

**Priority:** preserve the working MVP, protect terminal sessions and
avoid duplicating existing functionality.

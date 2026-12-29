import type { WslDistroSettingsService } from '../wsl/wsl-distro-settings';
import type { WslInstaller } from '../wsl/wsl-installer';
import type { WslRuntime } from '../wsl/wsl-runtime';
import type { AppConfig } from '../config';
import type { createLogger } from '../logger';
import type { SenderValidator } from '../security/sender';
import type { AgentService } from './agent-service';
import type { CommandsService } from './commands-service';
import type { ShellHistoryService } from './shell-history-service';
import type { InspectorService } from './inspector-service';
import type { AppearanceService } from './appearance-service';
import type { ChangesService } from './changes-service';
import type { ClaudeUsageService } from './claude-usage-service';
import type { DatabaseRecovery } from './database-recovery';
import type { DatabaseService } from './database-service';
import type { DevDataImportService } from './dev-data-import';
import type { GeneralService } from './general-service';
import type { GitService } from './git-service';
import type { LanguageService } from './language-service';
import type { ProjectService } from './project-service';
import type { SessionService } from './session-service';
import type { SkillsService } from './skills-service';
import type { SystemInfoService } from './system-info-service';
import type { TerminalArtService } from './terminal-art-service';
import type { TerminalService } from './terminal-service';
import type { TmuxRecheck } from './tmux-recheck';
import type { UiAppearanceService } from './ui-appearance-service';
import type { UnreadableRecordsService } from './unreadable-records-service';
import type { UpdateCheckService } from './update-check-service';
import type { WorkspacePreferencesService } from './workspace-preferences-service';
import type { WorkspaceService } from './workspace-service';

/**
 * Typed container of the application services, built once by the startup
 * sequence and passed explicitly to IPC handlers and windows (no globals).
 */
export interface AppContext {
  readonly config: AppConfig;
  /** Scoped logger factory. */
  readonly createLogger: typeof createLogger;
  readonly senderValidator: SenderValidator;
  readonly database: DatabaseService;
  readonly terminal: TerminalService;
  readonly systemInfo: SystemInfoService;
  readonly projects: ProjectService;
  readonly workspace: WorkspaceService;
  /** Phase 4: TermHub sessions (records + reconciled tmux status). */
  readonly sessions: SessionService;
  /** Phase 8: `system:recover-database` (serialized; sets the unreadable file aside, never deletes). */
  readonly recovery: DatabaseRecovery;
  /** Phase 8 (review fix): unreadable rows still holding a unique key (listed, explicitly deletable). */
  readonly records: UnreadableRecordsService;
  /** Phase 5: agent registry (cached detection) and agent command planning. */
  readonly agents: AgentService;
  /** Phase 10: `system:recheck-tmux` (serialized; engine start + reconciliation when tmux appears). */
  readonly tmuxRecheck: TmuxRecheck;
  /** Windows: guided WSL + Ubuntu + tmux installation (explicit confirmation, never automatic). */
  readonly wslInstaller: WslInstaller;
  /** Windows: the lazily detected WSL setup (null on macOS). */
  readonly wslRuntime: WslRuntime | null;
  readonly wslDistroSettings: WslDistroSettingsService;
  /** Phase 10: one-time import of the development build's data into an empty database. */
  readonly devImport: DevDataImportService;
  /** Phase 7: READ-ONLY Git status (dedup + short cache). */
  readonly git: GitService;
  /** Agent Intelligence phase 1: READ-ONLY File Changes Explorer (scan registry, per-window diff, reveal). */
  readonly changes: ChangesService;
  /** Agent Intelligence phase 2: READ-ONLY Skills Explorer (scan registry, persisted index, per-window read and watch, reveal). */
  readonly skills: SkillsService;
  /** Agent Intelligence phase 3: READ-ONLY Agent Command Center (static catalogs resolved against the cached agent detection). */
  readonly commands: CommandsService;
  readonly shellHistory: ShellHistoryService;
  /** Agent Intelligence phase 4: READ-ONLY Agent Inspector (one fresh snapshot per session from existing services). */
  readonly inspector: InspectorService;
  /** Post-MVP: "new version available" notice (asks GitHub only; never downloads nor installs). */
  readonly updates: UpdateCheckService;
  /** Phase 11: best-effort Claude Code context usage (accepted-risk feature). */
  readonly claudeUsage: ClaudeUsageService;
  /** Phase 12: background ASCII art preferences, imported images, rendering (v1 reduced scope). */
  readonly terminalArt: TerminalArtService;
  /** Settings lot 2: terminal appearance (Session > Project > Global) and behavior preferences. */
  readonly appearance: AppearanceService;
  /** Settings lot 3: General preferences (restore, quit / deletion confirmations) and the macOS login item. */
  readonly general: GeneralService;
  /** Settings lot 4: appearance of the TermHub interface (theme, accent, text size, motion); never the terminals. */
  readonly uiAppearance: UiAppearanceService;
  /** Settings lot 5: workspace & sessions and agents-enabled preferences (sessions.create refuses a disabled agent). */
  readonly workspacePreferences: WorkspacePreferencesService;
  /** Settings lot 6: interface language (System / English / Français); Main's menu and native dialogs follow it. */
  readonly language: LanguageService;
}

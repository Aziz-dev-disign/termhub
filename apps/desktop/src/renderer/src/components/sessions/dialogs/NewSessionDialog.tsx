import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import type { AgentInfo, AgentLaunch, AgentType, Project, SessionStartup } from '@termhub/shared';
import { MAX_STARTUP_COMMAND_LENGTH } from '@termhub/shared/constants';
import { BookOpen, FolderOpen, Info, Loader2, RefreshCw, Settings2, Undo2 } from 'lucide-react';

import { AgentIcon } from '@renderer/components/agents/AgentIcon';
import { Button } from '@renderer/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@renderer/components/ui/dialog';
import { Input } from '@renderer/components/ui/input';
import { NativeSelect } from '@renderer/components/ui/select';
import {
  AGENT_TYPES,
  DEFAULT_NAME_PREFIX,
  EXTERNAL_SESSION_ID_MAX_LENGTH,
  findAgent,
  isAgentSession,
  supportsLaunchMode,
  validateExternalSessionId,
  type LaunchMode,
} from '@renderer/lib/agents';
import { errorMessage, fromThrown, preloadMissing, toAppError, type AppError } from '@renderer/lib/app-error';
import type { Messages } from '@renderer/lib/i18n/messages';
import {
  AGENT_LABEL,
  defaultSessionName,
  SESSION_NAME_MAX_LENGTH,
  validateSessionName,
  validateStartupCommand,
} from '@renderer/lib/session-status';
import { getTermHubApi } from '@renderer/lib/termhub-api';
import { cn } from '@renderer/lib/utils';
import { initialAgent, isAgentSelectable } from '@renderer/lib/workspace-preferences';
import { useAgentsStore } from '@renderer/stores/agents-store';
import { useLanguage, useMessages } from '@renderer/stores/language-store';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useTerminalStore } from '@renderer/stores/terminal-store';
import { useUiStore } from '@renderer/stores/ui-store';
import { useWorkspacePreferencesStore } from '@renderer/stores/workspace-preferences-store';

import { DialogError, FieldHint, FieldLabel } from './form';

type StartMode = SessionStartup['mode'];

/** Order of the launch modes (labels: `m.sessions.create.launchModes`). */
const LAUNCH_MODES: readonly LaunchMode[] = ['new', 'continue-last', 'resume', 'picker'];

type CreateMessages = Messages['sessions']['create'];

interface NewSessionDialogProps {
  /** Preselected project (the selected one), or null to default to the first usable project. */
  initialProjectId: string | null;
  onClose: () => void;
}

/**
 * Creates a TermHub session (CDC §8.4): name, project, agent, working
 * directory, then either the start mode (shell) or the launch mode (agent).
 * Agents are enabled only when Main detected them as available and they are
 * not disabled in Settings > Agents & CLI; detection is refreshed when the
 * dialog opens and on demand. The default agent (Settings > Workspace &
 * Sessions) is preselected when it can be chosen, else the shell.
 */
export function NewSessionDialog({ initialProjectId, onClose }: NewSessionDialogProps) {
  const projects = useProjectsStore((s) => s.projects);
  const sessions = useSessionsStore((s) => s.sessions);
  const create = useSessionsStore((s) => s.create);
  const agents = useAgentsStore((s) => s.agents);
  const agentsLoading = useAgentsStore((s) => s.loading);
  const agentsError = useAgentsStore((s) => s.error);
  const loadAgents = useAgentsStore((s) => s.load);
  const openDocs = useAgentsStore((s) => s.openDocs);
  const workspacePrefs = useWorkspacePreferencesStore((s) => s.preferences);
  const loadWorkspacePrefs = useWorkspacePreferencesStore((s) => s.load);
  const m = useMessages();
  const language = useLanguage();
  const t = m.sessions.create;

  useEffect(() => {
    void loadAgents({ refresh: true });
  }, [loadAgents]);

  const usable = (p: Project): boolean => p.availability === 'available';
  const [projectId, setProjectId] = useState<string>(
    () =>
      projects.find((p) => p.id === initialProjectId)?.id ?? projects.find(usable)?.id ?? projects[0]?.id ?? '',
  );
  const project = projects.find((p) => p.id === projectId) ?? null;

  const [name, setName] = useState('');
  /** null = the project folder (default, follows the project). */
  const [customCwd, setCustomCwd] = useState<string | null>(null);
  const [mode, setMode] = useState<StartMode>('shell');
  const [command, setCommand] = useState('');
  /** null = not chosen yet: follows the default agent (detection may still be running). */
  const [selectedAgent, setSelectedAgent] = useState<AgentType | null>(null);
  const [selectedLaunch, setSelectedLaunch] = useState<LaunchMode>('new');
  const [externalId, setExternalId] = useState('');
  const [error, setError] = useState<AppError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [browsing, setBrowsing] = useState(false);

  const nameId = useId();
  const projectFieldId = useId();
  const agentLabelId = useId();
  const cwdLabelId = useId();
  const modeLabelId = useId();
  const commandId = useId();
  const commandHintId = useId();
  const commandErrorId = useId();
  const nameErrorId = useId();
  const launchLabelId = useId();
  const externalIdId = useId();
  const externalIdErrorId = useId();
  const externalIdHintId = useId();

  // Effective choices: a choice that detection or Settings no longer allow
  // falls back (agent -> shell, launch mode -> new) instead of being sent.
  const wantedAgent = selectedAgent ?? initialAgent(workspacePrefs, agents);
  const agentType: AgentType = isAgentSelectable(wantedAgent, findAgent(agents, wantedAgent), workspacePrefs)
    ? wantedAgent
    : 'shell';
  const agentInfo = findAgent(agents, agentType);
  const isAgent = isAgentSession(agentType);
  const launchMode: LaunchMode =
    isAgent && agentInfo && supportsLaunchMode(agentInfo.capabilities, selectedLaunch) ? selectedLaunch : 'new';
  const agentName = AGENT_LABEL[agentType];

  const placeholderName = defaultSessionName(
    sessions.filter((s) => s.projectId === projectId).map((s) => s.name),
    DEFAULT_NAME_PREFIX[agentType],
  );
  const nameError = name.trim() === '' ? null : validateSessionName(name, m.sessions.validation);
  const commandError = !isAgent && mode === 'command' ? validateStartupCommand(command, m.sessions.validation) : null;
  /** An empty command just keeps the submit disabled; other problems are explained. */
  const showCommandError = commandError !== null && command !== '';
  const externalIdError = isAgent && launchMode === 'resume' ? validateExternalSessionId(externalId, m.agents.validation) : null;
  /** Same rule as the command: empty only keeps the submit disabled. */
  const showExternalIdError = externalIdError !== null && externalId.trim() !== '';
  const cwd = customCwd ?? project?.path ?? '';
  const projectError =
    project === null
      ? t.chooseProject
      : !usable(project) && customCwd === null
        ? t.projectUnavailable
        : null;
  const canSubmit =
    !submitting && nameError === null && commandError === null && externalIdError === null && projectError === null;

  const showDocs = async (type: AgentType): Promise<void> => {
    const result = await openDocs(type);
    if (!result.ok) setError(result.error);
  };

  const buildLaunch = (): AgentLaunch => {
    switch (launchMode) {
      case 'resume':
        return { mode: 'resume', externalSessionId: externalId.trim() };
      case 'continue-last':
        return { mode: 'continue-last' };
      case 'picker':
        return { mode: 'picker' };
      case 'new':
        return { mode: 'new' };
    }
  };

  const browse = async (): Promise<void> => {
    const api = getTermHubApi();
    if (!api) {
      setError(preloadMissing('session'));
      return;
    }
    if (browsing) return;
    setBrowsing(true);
    try {
      const defaultPath = customCwd ?? (project && usable(project) ? project.path : undefined);
      const result = await api.projects.pickDirectory(defaultPath ? { defaultPath } : undefined);
      if (!result.ok) setError(toAppError('session', result));
      else if (!result.data.canceled) {
        setCustomCwd(result.data.path === project?.path ? null : result.data.path);
        setError(null);
      }
    } catch (cause) {
      setError(fromThrown('session', cause));
    } finally {
      setBrowsing(false);
    }
  };

  const onSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!canSubmit || !project) return;
    setSubmitting(true);
    setError(null);
    const trimmedName = name.trim();
    const result = await create({
      ...useTerminalStore.getState().terminalSize,
      projectId: project.id,
      agentType,
      ...(trimmedName ? { name: trimmedName } : {}),
      ...(customCwd !== null ? { workingDirectory: customCwd } : {}),
      // Agents: the login shell starts, then Main types the agent command once.
      startup: !isAgent && mode === 'command' ? { mode: 'command', command: command.trim() } : { mode: 'shell' },
      ...(isAgent ? { agentLaunch: buildLaunch() } : {}),
    });
    setSubmitting(false);
    if (result.ok) {
      onClose();
      return;
    }
    setError(result.error);
    // Detection was stale (agent removed / changed): show the current state.
    if (result.error.code === 'AGENT_UNAVAILABLE' || result.error.code === 'AGENT_RESUME_UNSUPPORTED') {
      void loadAgents({ refresh: true });
    }
    // Disabled in Settings meanwhile (e.g. from another window): show it as disabled.
    if (result.error.code === 'AGENT_DISABLED') void loadWorkspacePrefs();
  };

  return (
    <Dialog open onOpenChange={(open) => (open || submitting ? undefined : onClose())}>
      <DialogContent data-testid="new-session-dialog" className="sm:max-w-lg">
        <form
          onSubmit={(event) => void onSubmit(event)}
          className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4"
          noValidate
        >
          <DialogHeader>
            <DialogTitle>{t.title}</DialogTitle>
            <DialogDescription>{t.description}</DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid content-start gap-1.5">
              <FieldLabel htmlFor={nameId}>{m.sessions.fields.name}</FieldLabel>
              <Input
                id={nameId}
                data-testid="new-session-name"
                value={name}
                placeholder={placeholderName}
                maxLength={SESSION_NAME_MAX_LENGTH}
                autoFocus
                onChange={(event) => setName(event.target.value)}
                aria-invalid={nameError !== null ? true : undefined}
                aria-describedby={nameError ? nameErrorId : undefined}
              />
              {nameError ? (
                <FieldHint id={nameErrorId} tone="error">
                  {nameError}
                </FieldHint>
              ) : null}
            </div>
            <div className="grid content-start gap-1.5">
              <FieldLabel htmlFor={projectFieldId}>{m.sessions.fields.project}</FieldLabel>
              <NativeSelect
                id={projectFieldId}
                data-testid="new-session-project"
                value={projectId}
                onChange={(event) => {
                  setProjectId(event.target.value);
                  setError(null);
                }}
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {usable(p) ? '' : t.folderUnavailableSuffix}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>

          <div className="grid gap-1.5">
            <div className="flex items-center gap-2">
              <span id={agentLabelId} className="flex-1 text-sm font-medium text-foreground/90">
                {t.agent}
              </span>
              <Button
                variant="ghost"
                size="sm"
                data-testid="agents-refresh"
                disabled={agentsLoading}
                title={t.detectAgain}
                onClick={() => void loadAgents({ refresh: true })}
              >
                <RefreshCw className={cn(agentsLoading && 'animate-spin')} />
                {agentsLoading ? t.detecting : t.refresh}
              </Button>
            </div>
            <div role="radiogroup" aria-labelledby={agentLabelId} className="grid grid-cols-3 gap-2">
              {AGENT_TYPES.map((type) => {
                const info = findAgent(agents, type);
                return (
                  <AgentCard
                    key={type}
                    agentType={type}
                    info={info}
                    detecting={agents === null && agentsLoading}
                    checked={agentType === type}
                    disabledInSettings={type !== 'shell' && !workspacePrefs.enabledAgents[type]}
                    selectable={isAgentSelectable(type, info, workspacePrefs)}
                    onSelect={() => {
                      setSelectedAgent(type);
                      setError(null);
                    }}
                    onOpenDocs={() => void showDocs(type)}
                    onOpenSettings={() => {
                      onClose();
                      useUiStore.getState().openSettings('agents');
                    }}
                  />
                );
              })}
            </div>
            {agentsError && agents === null ? (
              <FieldHint tone="error">
                {t.detectionFailed(agentsError.code, errorMessage(agentsError, language))}
              </FieldHint>
            ) : null}
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
            <span id={cwdLabelId} className="text-sm font-medium text-foreground/90">
              {t.workingDirectory}
            </span>
            <div className="flex items-center gap-1.5" role="group" aria-labelledby={cwdLabelId}>
              <span
                data-testid="new-session-cwd"
                data-custom={customCwd !== null ? 'true' : 'false'}
                title={cwd}
                className="block h-7 min-w-0 flex-1 truncate rounded-md border border-input bg-background/60 px-2.5 font-mono text-sm leading-[26px] text-foreground/85 select-text"
                style={{ direction: 'rtl', textAlign: 'left' }}
              >
                {/* rtl + bdi: an overlong path keeps its END (the folder name) visible. */}
                <bdi>{cwd || '—'}</bdi>
              </span>
              <Button
                variant="outline"
                data-testid="new-session-cwd-browse"
                disabled={browsing || submitting}
                onClick={() => void browse()}
              >
                <FolderOpen />
                {t.browse}
              </Button>
              <Button
                variant="ghost"
                data-testid="new-session-cwd-reset"
                disabled={customCwd === null || submitting}
                title={t.useProjectFolder}
                onClick={() => setCustomCwd(null)}
              >
                <Undo2 />
                {t.reset}
              </Button>
            </div>
            {projectError ? (
              <FieldHint tone="error">{projectError}</FieldHint>
            ) : (
              <FieldHint>{customCwd === null ? t.projectFolderDefault : t.customFolder}</FieldHint>
            )}
          </div>

          {isAgent && agentInfo ? (
            <div className="grid gap-1.5">
              <span id={launchLabelId} className="text-sm font-medium text-foreground/90">
                {t.launch}
              </span>
              <div role="radiogroup" aria-labelledby={launchLabelId} className="grid grid-cols-2 gap-2">
                {LAUNCH_MODES.map((launch) => {
                  const supported = supportsLaunchMode(agentInfo.capabilities, launch);
                  return (
                    <ChoiceCard
                      key={launch}
                      name="launch-mode"
                      testId={`new-session-launch-${launch}`}
                      checked={launchMode === launch}
                      disabled={!supported}
                      onChange={() => setSelectedLaunch(launch)}
                      label={t.launchModes[launch]}
                      hint={supported ? launchHint(agentInfo, launch, t) : t.notSupported}
                    />
                  );
                })}
              </div>
              {launchMode === 'resume' ? (
                <div className="grid gap-1.5 pt-1">
                  <FieldLabel htmlFor={externalIdId}>{t.conversationId}</FieldLabel>
                  <Input
                    id={externalIdId}
                    data-testid="new-session-external-id"
                    value={externalId}
                    placeholder={agentType === 'claude-code' ? t.conversationIdPlaceholderClaude : t.conversationIdPlaceholder}
                    maxLength={EXTERNAL_SESSION_ID_MAX_LENGTH + 32}
                    spellCheck={false}
                    autoComplete="off"
                    className="font-mono text-sm"
                    onChange={(event) => setExternalId(event.target.value)}
                    aria-invalid={showExternalIdError ? true : undefined}
                    aria-describedby={`${externalIdHintId}${showExternalIdError ? ` ${externalIdErrorId}` : ''}`}
                  />
                  {showExternalIdError ? (
                    <FieldHint id={externalIdErrorId} tone="error">
                      {externalIdError}
                    </FieldHint>
                  ) : null}
                  <FieldHint id={externalIdHintId}>
                    {t.conversationIdHint(agentName)}
                  </FieldHint>
                </div>
              ) : null}
              <p className="flex gap-1.5 text-xs text-muted-foreground">
                <Info className="mt-px size-3 shrink-0 text-info" />
                <span>{t.agentLaunchInfo(agentName)}</span>
              </p>
            </div>
          ) : null}

          {!isAgent ? (
            <>
              <div className="grid gap-1.5">
                <span id={modeLabelId} className="text-sm font-medium text-foreground/90">
                  {t.startMode}
                </span>
                <div role="radiogroup" aria-labelledby={modeLabelId} className="grid grid-cols-2 gap-2">
                  <ChoiceCard
                    name="start-mode"
                    testId="new-session-mode-shell"
                    checked={mode === 'shell'}
                    onChange={() => setMode('shell')}
                    label={t.shellOnly}
                    hint={t.shellOnlyHint}
                  />
                  <ChoiceCard
                    name="start-mode"
                    testId="new-session-mode-command"
                    checked={mode === 'command'}
                    onChange={() => setMode('command')}
                    label={t.runCommand}
                    hint={t.runCommandHint}
                  />
                </div>
              </div>

              {mode === 'command' ? (
                <div className="grid gap-1.5">
                  <FieldLabel htmlFor={commandId}>{t.command}</FieldLabel>
                  <Input
                    id={commandId}
                    data-testid="new-session-command"
                    value={command}
                    placeholder="npm run dev"
                    maxLength={MAX_STARTUP_COMMAND_LENGTH}
                    className="font-mono text-sm"
                    onChange={(event) => setCommand(event.target.value)}
                    aria-invalid={showCommandError ? true : undefined}
                    aria-describedby={`${commandHintId}${showCommandError ? ` ${commandErrorId}` : ''}`}
                  />
                  {showCommandError ? (
                    <FieldHint id={commandErrorId} tone="error">
                      {commandError}
                    </FieldHint>
                  ) : null}
                  <p id={commandHintId} className="flex gap-1.5 text-xs text-muted-foreground">
                    <Info className="mt-px size-3 shrink-0 text-info" />
                    <span>{t.commandInfo}</span>
                  </p>
                </div>
              ) : null}
            </>
          ) : null}

          {error ? <DialogError testId="new-session-error" error={error} /> : null}

          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost" disabled={submitting}>
                {m.common.cancel}
              </Button>
            </DialogClose>
            <Button
              type="submit"
              data-testid="new-session-submit"
              disabled={!canSubmit}
            >
              {submitting ? <Loader2 className="animate-spin" /> : null}
              {t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface ChoiceCardProps {
  name: string;
  testId: string;
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
  label: string;
  hint: ReactNode;
}

/** A native radio inside a compact selectable card. */
function ChoiceCard({ name, testId, checked, disabled, onChange, label, hint }: ChoiceCardProps) {
  return (
    <label
      className={cn(
        'flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-2 transition-colors',
        checked ? 'border-primary/60 bg-primary/8' : 'border-border hover:border-border-strong',
        disabled && 'cursor-not-allowed opacity-50 hover:border-border',
      )}
    >
      <input
        type="radio"
        name={name}
        data-testid={testId}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        className="mt-0.5 size-3.5 shrink-0 accent-[var(--th-accent)]"
      />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-foreground/90">{label}</span>
        <span className="block text-2xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}

/** Hint of a supported launch mode (what the agent will do). */
function launchHint(info: AgentInfo, mode: LaunchMode, t: CreateMessages): string {
  switch (mode) {
    case 'new':
      return info.capabilities.assignSessionId ? t.launchHints.recordsId : t.launchHints.fresh;
    case 'continue-last':
      return t.launchHints.continueLast;
    case 'resume':
      return t.launchHints.resume;
    case 'picker':
      return t.launchHints.picker(info.name);
  }
}

interface AgentCardProps {
  agentType: AgentType;
  /** Detection result, null when unknown (not loaded or listing failed). */
  info: AgentInfo | null;
  /** First detection still running (nothing known yet). */
  detecting: boolean;
  checked: boolean;
  /** Turned off in Settings > Agents & CLI (new sessions only). */
  disabledInSettings: boolean;
  selectable: boolean;
  onSelect: () => void;
  onOpenDocs: () => void;
  onOpenSettings: () => void;
}

/**
 * One agent choice: a native radio (`new-session-agent-<type>`, carrying
 * `data-agent-status`) with the detected version, or the reason it cannot be
 * used and a link to its official install guide. An agent disabled in Settings
 * says so (whatever its detection) with a link to Settings > Agents & CLI.
 */
function AgentCard({
  agentType,
  info,
  detecting,
  checked,
  disabledInSettings,
  selectable,
  onSelect,
  onOpenDocs,
  onOpenSettings,
}: AgentCardProps) {
  const m = useMessages();
  const t = m.sessions.create.agentCard;
  const status = info?.status ?? (detecting ? 'detecting' : 'unknown');
  const hint = (() => {
    if (disabledInSettings) return t.disabledInSettings;
    if (!info) {
      if (agentType === 'shell') return t.loginShell;
      return detecting ? t.detecting : t.notDetected;
    }
    if (info.status === 'available') {
      if (info.version) return `v${info.version}`;
      return agentType === 'shell' ? t.loginShell : m.agents.status.available;
    }
    return m.agents.status[info.status];
  })();
  const showDocs = !disabledInSettings && agentType !== 'shell' && info !== null && info.status !== 'available';

  return (
    <div
      data-testid={`new-session-agent-card-${agentType}`}
      data-agent-status={status}
      data-disabled-in-settings={disabledInSettings ? 'true' : undefined}
      className={cn(
        'flex min-w-0 flex-col rounded-md border transition-colors',
        checked ? 'border-primary/60 bg-primary/8' : 'border-border',
        selectable && !checked && 'hover:border-border-strong',
      )}
    >
      <label
        className={cn(
          'flex min-w-0 items-start gap-2 px-2.5 py-2',
          selectable ? 'cursor-pointer' : 'cursor-not-allowed',
        )}
        title={info?.path ?? undefined}
      >
        <input
          type="radio"
          name="agent"
          data-testid={`new-session-agent-${agentType}`}
          data-agent-status={status}
          checked={checked}
          disabled={!selectable}
          onChange={onSelect}
          className="mt-0.5 size-3.5 shrink-0 accent-[var(--th-accent)]"
        />
        <span className={cn('min-w-0', !selectable && 'opacity-60')}>
          <span className="flex items-center gap-1.5 text-sm font-medium text-foreground/90">
            <AgentIcon
              agentType={agentType}
              className={cn('size-3.5 shrink-0', agentType === 'shell' ? 'text-muted-foreground' : 'text-primary')}
            />
            <span className="truncate">{AGENT_LABEL[agentType]}</span>
          </span>
          <span
            data-testid={`new-session-agent-${agentType}-status`}
            className={cn(
              'block truncate text-2xs',
              !disabledInSettings && info && info.status !== 'available' ? 'text-warning' : 'text-muted-foreground',
              info?.status === 'available' && info.version && 'font-mono',
            )}
          >
            {hint}
          </span>
        </span>
      </label>
      {!disabledInSettings && info && info.status !== 'available' && info.reason ? (
        <p
          data-testid={`new-session-agent-${agentType}-reason`}
          className="line-clamp-2 px-2.5 text-2xs break-words text-muted-foreground select-text"
          title={info.reason}
        >
          {info.reason}
        </p>
      ) : null}
      {showDocs ? (
        <button
          type="button"
          data-testid={`agent-docs-${agentType}`}
          onClick={onOpenDocs}
          title={t.installGuideTitle(AGENT_LABEL[agentType])}
          className="mx-1.5 mt-0.5 mb-1.5 inline-flex w-fit items-center gap-1 rounded-sm px-1 py-0.5 text-2xs text-primary outline-none hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-3"
        >
          <BookOpen />
          {t.installGuide}
        </button>
      ) : null}
      {disabledInSettings ? (
        <button
          type="button"
          data-testid={`new-session-agent-${agentType}-settings`}
          onClick={onOpenSettings}
          title={t.settingsTitle}
          className="mx-1.5 mt-0.5 mb-1.5 inline-flex w-fit items-center gap-1 rounded-sm px-1 py-0.5 text-2xs text-primary outline-none hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-3"
        >
          <Settings2 />
          {t.settings}
        </button>
      ) : null}
    </div>
  );
}

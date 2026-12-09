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
  AGENT_STATUS_LABEL,
  AGENT_TYPES,
  DEFAULT_NAME_PREFIX,
  EXTERNAL_SESSION_ID_MAX_LENGTH,
  findAgent,
  isAgentSession,
  supportsLaunchMode,
  validateExternalSessionId,
  type LaunchMode,
} from '@renderer/lib/agents';
import { fromThrown, preloadMissing, toAppError, type AppError } from '@renderer/lib/app-error';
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
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useTerminalStore } from '@renderer/stores/terminal-store';
import { useUiStore } from '@renderer/stores/ui-store';
import { useWorkspacePreferencesStore } from '@renderer/stores/workspace-preferences-store';

import { DialogError, FieldHint, FieldLabel } from './form';

type StartMode = SessionStartup['mode'];

const LAUNCH_MODES: { mode: LaunchMode; label: string }[] = [
  { mode: 'new', label: 'New conversation' },
  { mode: 'continue-last', label: 'Continue last' },
  { mode: 'resume', label: 'Resume by id' },
  { mode: 'picker', label: 'Pick a conversation' },
];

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
  const nameError = name.trim() === '' ? null : validateSessionName(name);
  const commandError = !isAgent && mode === 'command' ? validateStartupCommand(command) : null;
  /** An empty command just keeps the submit disabled; other problems are explained. */
  const showCommandError = commandError !== null && command !== '';
  const externalIdError = isAgent && launchMode === 'resume' ? validateExternalSessionId(externalId) : null;
  /** Same rule as the command: empty only keeps the submit disabled. */
  const showExternalIdError = externalIdError !== null && externalId.trim() !== '';
  const cwd = customCwd ?? project?.path ?? '';
  const projectError =
    project === null
      ? 'Choose a project.'
      : !usable(project) && customCwd === null
        ? 'The project folder is not available. Choose another working directory, or fix the project first.'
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
            <DialogTitle>New session</DialogTitle>
            <DialogDescription>
              A persistent tmux session. It keeps running when you detach or quit TermHub.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid content-start gap-1.5">
              <FieldLabel htmlFor={nameId}>Name</FieldLabel>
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
              <FieldLabel htmlFor={projectFieldId}>Project</FieldLabel>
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
                    {usable(p) ? '' : ' (folder unavailable)'}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>

          <div className="grid gap-1.5">
            <div className="flex items-center gap-2">
              <span id={agentLabelId} className="flex-1 text-sm font-medium text-foreground/90">
                Agent
              </span>
              <Button
                variant="ghost"
                size="sm"
                data-testid="agents-refresh"
                disabled={agentsLoading}
                title="Detect the installed agents again"
                onClick={() => void loadAgents({ refresh: true })}
              >
                <RefreshCw className={cn(agentsLoading && 'animate-spin')} />
                {agentsLoading ? 'Detecting…' : 'Refresh'}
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
                Agent detection failed ({agentsError.code}): {agentsError.message}
              </FieldHint>
            ) : null}
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
            <span id={cwdLabelId} className="text-sm font-medium text-foreground/90">
              Working directory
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
                Browse…
              </Button>
              <Button
                variant="ghost"
                data-testid="new-session-cwd-reset"
                disabled={customCwd === null || submitting}
                title="Use the project folder"
                onClick={() => setCustomCwd(null)}
              >
                <Undo2 />
                Reset
              </Button>
            </div>
            {projectError ? (
              <FieldHint tone="error">{projectError}</FieldHint>
            ) : (
              <FieldHint>{customCwd === null ? 'The project folder (default).' : 'A custom folder.'}</FieldHint>
            )}
          </div>

          {isAgent && agentInfo ? (
            <div className="grid gap-1.5">
              <span id={launchLabelId} className="text-sm font-medium text-foreground/90">
                Launch
              </span>
              <div role="radiogroup" aria-labelledby={launchLabelId} className="grid grid-cols-2 gap-2">
                {LAUNCH_MODES.map(({ mode: launch, label }) => {
                  const supported = supportsLaunchMode(agentInfo.capabilities, launch);
                  return (
                    <ChoiceCard
                      key={launch}
                      name="launch-mode"
                      testId={`new-session-launch-${launch}`}
                      checked={launchMode === launch}
                      disabled={!supported}
                      onChange={() => setSelectedLaunch(launch)}
                      label={label}
                      hint={supported ? launchHint(agentInfo, launch) : 'Not supported by this version'}
                    />
                  );
                })}
              </div>
              {launchMode === 'resume' ? (
                <div className="grid gap-1.5 pt-1">
                  <FieldLabel htmlFor={externalIdId}>Conversation id</FieldLabel>
                  <Input
                    id={externalIdId}
                    data-testid="new-session-external-id"
                    value={externalId}
                    placeholder={agentType === 'claude-code' ? 'Session id or name' : 'Session id (UUID) or name'}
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
                    An id from {agentName}&apos;s own history. TermHub passes it to {agentName} as is and does not
                    check that the conversation exists.
                  </FieldHint>
                </div>
              ) : null}
              <p className="flex gap-1.5 text-xs text-muted-foreground">
                <Info className="mt-px size-3 shrink-0 text-info" />
                <span>
                  Your login shell starts in the working directory, then TermHub types the {agentName} command once.
                  When {agentName} exits you are back in the shell. TermHub never sends prompts for you.
                </span>
              </p>
            </div>
          ) : null}

          {!isAgent ? (
            <>
              <div className="grid gap-1.5">
                <span id={modeLabelId} className="text-sm font-medium text-foreground/90">
                  Start mode
                </span>
                <div role="radiogroup" aria-labelledby={modeLabelId} className="grid grid-cols-2 gap-2">
                  <ChoiceCard
                    name="start-mode"
                    testId="new-session-mode-shell"
                    checked={mode === 'shell'}
                    onChange={() => setMode('shell')}
                    label="Shell only"
                    hint="Your login shell, nothing else"
                  />
                  <ChoiceCard
                    name="start-mode"
                    testId="new-session-mode-command"
                    checked={mode === 'command'}
                    onChange={() => setMode('command')}
                    label="Run a command"
                    hint="Typed once into the shell"
                  />
                </div>
              </div>

              {mode === 'command' ? (
                <div className="grid gap-1.5">
                  <FieldLabel htmlFor={commandId}>Command</FieldLabel>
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
                    <span>
                      Typed once into your login shell, as if you typed it; when it ends you are back in the shell.
                      Stored locally in plain text: do not put secrets in it.
                    </span>
                  </p>
                </div>
              ) : null}
            </>
          ) : null}

          {error ? <DialogError testId="new-session-error" error={error} /> : null}

          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost" disabled={submitting}>
                Cancel
              </Button>
            </DialogClose>
            <Button
              type="submit"
              data-testid="new-session-submit"
              disabled={!canSubmit}
            >
              {submitting ? <Loader2 className="animate-spin" /> : null}
              Create session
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
function launchHint(info: AgentInfo, mode: LaunchMode): string {
  switch (mode) {
    case 'new':
      return info.capabilities.assignSessionId ? 'TermHub records its id' : 'A fresh conversation';
    case 'continue-last':
      return 'Most recent in this directory';
    case 'resume':
      return 'A conversation id you know';
    case 'picker':
      return `${info.name}'s own picker`;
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
  const status = info?.status ?? (detecting ? 'detecting' : 'unknown');
  const hint = (() => {
    if (disabledInSettings) return 'Disabled in Settings';
    if (!info) {
      if (agentType === 'shell') return 'Login shell';
      return detecting ? 'Detecting…' : 'Not detected';
    }
    if (info.status === 'available') {
      if (info.version) return `v${info.version}`;
      return agentType === 'shell' ? 'Login shell' : 'Available';
    }
    return AGENT_STATUS_LABEL[info.status];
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
          title={`Open the official ${AGENT_LABEL[agentType]} install guide in your browser`}
          className="mx-1.5 mt-0.5 mb-1.5 inline-flex w-fit items-center gap-1 rounded-sm px-1 py-0.5 text-2xs text-primary outline-none hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-3"
        >
          <BookOpen />
          Install guide
        </button>
      ) : null}
      {disabledInSettings ? (
        <button
          type="button"
          data-testid={`new-session-agent-${agentType}-settings`}
          onClick={onOpenSettings}
          title="Open Settings › Agents & CLI to enable it for new sessions"
          className="mx-1.5 mt-0.5 mb-1.5 inline-flex w-fit items-center gap-1 rounded-sm px-1 py-0.5 text-2xs text-primary outline-none hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-3"
        >
          <Settings2 />
          Agents & CLI settings
        </button>
      ) : null}
    </div>
  );
}

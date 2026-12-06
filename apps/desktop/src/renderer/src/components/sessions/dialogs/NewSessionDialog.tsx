import { useId, useState, type FormEvent, type ReactNode } from 'react';
import type { AgentType, Project, SessionStartup } from '@termhub/shared';
import { MAX_STARTUP_COMMAND_LENGTH } from '@termhub/shared/constants';
import { FolderOpen, Info, Loader2, Undo2 } from 'lucide-react';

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
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useTerminalStore } from '@renderer/stores/terminal-store';

import { DialogError, FieldHint, FieldLabel } from './form';

type StartMode = SessionStartup['mode'];

const AGENTS: { type: AgentType; testId: string; available: boolean }[] = [
  { type: 'shell', testId: 'new-session-agent-shell', available: true },
  { type: 'claude-code', testId: 'new-session-agent-claude-code', available: false },
  { type: 'codex', testId: 'new-session-agent-codex', available: false },
];

interface NewSessionDialogProps {
  /** Preselected project (the selected one), or null to default to the first usable project. */
  initialProjectId: string | null;
  onClose: () => void;
}

/**
 * Creates a TermHub session (CDC §8.4): name, project, agent, working
 * directory, start mode and optional command. Phase 4 launches the shell
 * only; Claude Code and Codex are shown disabled until Phase 5.
 */
export function NewSessionDialog({ initialProjectId, onClose }: NewSessionDialogProps) {
  const projects = useProjectsStore((s) => s.projects);
  const sessions = useSessionsStore((s) => s.sessions);
  const create = useSessionsStore((s) => s.create);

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

  const placeholderName = defaultSessionName(
    sessions.filter((s) => s.projectId === projectId).map((s) => s.name),
  );
  const nameError = name.trim() === '' ? null : validateSessionName(name);
  const commandError = mode === 'command' ? validateStartupCommand(command) : null;
  /** An empty command just keeps the submit disabled; other problems are explained. */
  const showCommandError = commandError !== null && command !== '';
  const cwd = customCwd ?? project?.path ?? '';
  const projectError =
    project === null
      ? 'Choose a project.'
      : !usable(project) && customCwd === null
        ? 'The project folder is not available. Choose another working directory, or fix the project first.'
        : null;
  const canSubmit = !submitting && nameError === null && commandError === null && projectError === null;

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
      agentType: 'shell',
      ...(trimmedName ? { name: trimmedName } : {}),
      ...(customCwd !== null ? { workingDirectory: customCwd } : {}),
      startup: mode === 'command' ? { mode: 'command', command: command.trim() } : { mode: 'shell' },
    });
    setSubmitting(false);
    if (result.ok) onClose();
    else setError(result.error);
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
            <span id={agentLabelId} className="text-sm font-medium text-foreground/90">
              Agent
            </span>
            <div role="radiogroup" aria-labelledby={agentLabelId} className="grid grid-cols-3 gap-2">
              {AGENTS.map((agent) => (
                <ChoiceCard
                  key={agent.type}
                  name="agent"
                  testId={agent.testId}
                  checked={agent.type === 'shell'}
                  disabled={!agent.available}
                  onChange={() => undefined}
                  label={AGENT_LABEL[agent.type]}
                  hint={agent.available ? 'Login shell' : 'Phase 5'}
                />
              ))}
            </div>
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

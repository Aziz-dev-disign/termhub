import type { AgentType } from '@termhub/shared';
import { Code, Sparkles, Terminal, type LucideProps } from 'lucide-react';

import { AGENT_LABEL } from '@renderer/lib/session-status';
import { cn } from '@renderer/lib/utils';

/** Generic icons only (no third-party logos or brand assets). */
const ICONS = {
  'claude-code': Sparkles,
  codex: Code,
  shell: Terminal,
} satisfies Record<AgentType, unknown>;

export function AgentIcon({ agentType, ...props }: LucideProps & { agentType: AgentType }) {
  const Icon = ICONS[agentType];
  return <Icon aria-hidden {...props} />;
}

/**
 * Which agent a session runs (`session-agent`). `label` shows the agent name
 * next to the icon; otherwise the name is the tooltip / accessible name.
 */
export function SessionAgent({
  agentType,
  label = false,
  className,
}: {
  agentType: AgentType;
  label?: boolean;
  className?: string;
}) {
  const name = AGENT_LABEL[agentType];
  return (
    <span
      data-testid="session-agent"
      data-agent-type={agentType}
      title={`Agent: ${name}`}
      aria-label={label ? undefined : name}
      role={label ? undefined : 'img'}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 text-muted-foreground [&_svg]:size-3 [&_svg]:shrink-0',
        agentType !== 'shell' && 'text-primary/85',
        className,
      )}
    >
      <AgentIcon agentType={agentType} />
      {label ? <span className="text-xs whitespace-nowrap">{name}</span> : null}
    </span>
  );
}

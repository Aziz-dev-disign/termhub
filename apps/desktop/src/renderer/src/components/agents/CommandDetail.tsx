import { useMemo, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { CommandsListing, SkillEntry } from '@termhub/shared';
import { Copy, ShieldAlert, Terminal } from 'lucide-react';

import { Button } from '@renderer/components/ui/button';
import { copyText } from '@renderer/lib/clipboard';
import {
  availabilityTone,
  explainAvailability,
  formatCatalogDay,
  fullReference,
  isInSessionKind,
  matchingSkill,
  syntaxSegments,
  warningEffects,
} from '@renderer/lib/commands-display';
import { type CommandView } from '@renderer/lib/commands-filter';
import { cn } from '@renderer/lib/utils';
import { useLanguage, useMessages } from '@renderer/stores/language-store';

import { Chip, useFeedback } from './skills-ui';

interface CommandDetailProps {
  view: CommandView;
  /** Listing of the entry's agent (null for TermHub actions). */
  listing: CommandsListing | null;
  /** Every entry of the shown catalog (related entries are resolved here). */
  views: readonly CommandView[];
  /** Skills already loaded by the Skills Explorer (global scope). */
  skills: readonly SkillEntry[];
  viewerRef: RefObject<HTMLDivElement | null>;
  onBackToList: () => void;
  onSelect: (id: string) => void;
  /** Navigation only: shows Agents › Skills filtered on this skill. */
  onOpenSkill: (skill: SkillEntry) => void;
}

function Row({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  return (
    <div className="grid grid-cols-[8rem_1fr] gap-x-3 py-1" data-testid={testId}>
      <dt className="text-xs text-subtle-foreground">{label}</dt>
      <dd className="min-w-0 text-sm select-text">{children}</dd>
    </div>
  );
}

function Mono({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <code data-testid={testId} className="rounded-sm bg-surface-2 px-1.5 py-0.5 font-mono text-xs break-all whitespace-pre-wrap select-text">
      {children}
    </code>
  );
}

/** A syntax with its `<required>` / `[optional]` placeholders highlighted (text unchanged). */
function Syntax({ syntax }: { syntax: string }) {
  return (
    <code data-testid="command-syntax" className="block rounded-sm bg-surface-2 px-2 py-1.5 font-mono text-xs break-all whitespace-pre-wrap select-text">
      {syntaxSegments(syntax).map((segment, i) => (
        <span key={i} data-placeholder={segment.placeholder ?? undefined} className={cn(segment.placeholder && 'rounded-xs bg-primary/15 text-primary')}>
          {segment.text}
        </span>
      ))}
    </code>
  );
}

/**
 * Detail of ONE catalog entry. READ-ONLY: the only actions copy text. There is
 * no run, insert or open button, and the documentation URL is shown as text.
 */
export function CommandDetail({ view, listing, views, skills, viewerRef, onBackToList, onSelect, onOpenSkill }: CommandDetailProps) {
  const m = useMessages().commands;
  const d = m.detail;
  const language = useLanguage();
  const [feedback, showFeedback] = useFeedback();
  const agentLabel = m.agents[view.agent];
  const inSession = isInSessionKind(view.kind);
  const entry = view.item.type === 'agent' ? view.item.entry : null;
  const action = view.item.type === 'termhub' ? view.item.action : null;
  const verifiedOn = listing ? formatCatalogDay(language, listing.meta.verifiedOn) : '';

  const copy = (text: string): void => {
    showFeedback(copyText(text) ? { kind: 'ok', text: d.copied } : { kind: 'error', text: d.copyFailed });
  };

  const explanation = useMemo(
    () => (entry && listing ? explainAvailability(entry, { agentLabel, verifiedOn, installation: listing.installation }, m) : null),
    [entry, listing, agentLabel, verifiedOn, m],
  );
  const skill = useMemo(() => matchingSkill(view, skills), [view, skills]);
  const warnings = warningEffects(view.effects);
  const byId = useMemo(() => new Map(views.map((v) => [v.id, v])), [views]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      onBackToList();
    }
  };

  const reference = fullReference(view, { agentLabel, verifiedOn, installation: listing?.installation ?? null }, m);

  return (
    <div
      ref={viewerRef}
      tabIndex={-1}
      data-testid="commands-detail"
      data-id={view.id}
      data-kind={view.kind}
      data-availability={view.availability}
      data-doc-status={entry?.docStatus ?? ''}
      data-local={entry?.local ?? ''}
      aria-label={d.label}
      onKeyDown={onKeyDown}
      className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
    >
      <header className="flex shrink-0 flex-col gap-1.5 border-b border-border-subtle px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="min-w-0 truncate font-mono text-sm font-semibold select-text" title={view.name}>
            {view.name}
          </h2>
          <div className="relative ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1">
            {feedback ? (
              <span
                data-testid="commands-copy-feedback"
                className={cn('pointer-events-none absolute right-full mr-2 text-2xs whitespace-nowrap', feedback.kind === 'ok' ? 'text-success' : 'text-destructive')}
              >
                {feedback.text}
              </span>
            ) : null}
            {view.item.type === 'agent' ? (
              <Button size="sm" variant="outline" data-testid="commands-copy-syntax" onClick={() => copy(view.syntax)}>
                <Copy aria-hidden />
                {d.copySyntax}
              </Button>
            ) : (
              <Button size="sm" variant="outline" data-testid="commands-copy-syntax" onClick={() => copy(view.name)}>
                <Copy aria-hidden />
                {d.copyName}
              </Button>
            )}
            {entry?.example ? (
              <Button size="sm" variant="outline" data-testid="commands-copy-example" onClick={() => copy(entry.example ?? '')}>
                <Copy aria-hidden />
                {d.copyExample}
              </Button>
            ) : null}
            <Button size="sm" variant="outline" data-testid="commands-copy-reference" title={d.copyReferenceTitle} onClick={() => copy(reference)}>
              <Copy aria-hidden />
              {d.copyReference}
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Chip tone={availabilityTone(view.availability)} testId="commands-availability-badge">
            {m.availability[view.availability]}
          </Chip>
          <Chip tone="neutral">{m.kinds[view.kind]}</Chip>
          {view.maturity ? <Chip tone="warning">{m.maturities[view.maturity]}</Chip> : null}
        </div>
        {inSession ? (
          <p data-testid="commands-in-session-note" className="flex items-center gap-1.5 text-xs text-primary">
            <Terminal className="size-3.5 shrink-0" aria-hidden />
            {d.inSessionNote(agentLabel)}
          </p>
        ) : entry ? (
          <p data-testid="commands-shell-note" className="text-xs text-muted-foreground">
            {d.shellNote}
          </p>
        ) : null}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {warnings.length > 0 ? (
          <ul data-testid="commands-warnings" className="mb-2 flex flex-col gap-1">
            {warnings.map((effect) => (
              <li key={effect} data-effect={effect} className="flex items-start gap-1.5 rounded-md border border-destructive/35 bg-destructive/10 px-2 py-1 text-xs text-destructive">
                <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                {m.effectWarnings[effect]}
              </li>
            ))}
          </ul>
        ) : null}

        <dl>
          <Row label={d.agent}>{agentLabel}</Row>
          <Row label={d.type}>{m.kinds[view.kind]}</Row>
          <Row label={d.category}>{m.categories[view.category]}</Row>
          {view.aliases.length > 0 ? (
            <Row label={d.aliases}>
              <span className="flex flex-wrap gap-1">
                {view.aliases.map((alias) => (
                  <Mono key={alias}>{alias}</Mono>
                ))}
              </span>
            </Row>
          ) : null}
          <Row label={entry && !entry.summary ? d.localLine : m.reference.summary} testId="commands-summary">
            {entry && !entry.summary ? (
              <>
                <span className="mb-1 block text-xs text-warning">{d.undocumentedLabel}</span>
                {view.summary ? <span>{view.summary}</span> : <span className="text-muted-foreground">{d.undocumentedNoLine}</span>}
              </>
            ) : (
              view.summary
            )}
          </Row>
          {entry ? (
            <Row label={d.syntax}>
              <Syntax syntax={entry.syntax} />
              <span className="mt-0.5 block text-2xs text-subtle-foreground">{d.syntaxLegend}</span>
            </Row>
          ) : null}
          {entry && entry.params.length > 0 ? (
            <Row label={d.params}>
              <ul className="flex flex-col gap-0.5">
                {entry.params.map((param) => (
                  <li key={param.name}>
                    <Mono>{param.name}</Mono> <span className="text-2xs text-subtle-foreground">{param.required ? d.required : d.optional}</span>
                    {param.summary ? <span className="text-muted-foreground"> — {param.summary[language]}</span> : null}
                  </li>
                ))}
              </ul>
            </Row>
          ) : null}
          {entry ? (
            <Row label={d.example} testId="commands-example">
              {entry.example ? <Mono>{entry.example}</Mono> : <span className="text-muted-foreground">{d.noExample}</span>}
            </Row>
          ) : null}
          {action ? (
            <>
              <Row label={d.termhub.shortcut}>{action.shortcut ? <Mono>{action.shortcut}</Mono> : <span className="text-muted-foreground">{d.termhub.noShortcut}</span>}</Row>
              <Row label="" testId="commands-run-from-palette">
                <span className="text-muted-foreground">{d.termhub.runFromPalette}</span>
              </Row>
            </>
          ) : null}
        </dl>

        {entry && explanation ? (
          <section aria-label={d.availabilityTitle} data-testid="commands-availability" className="mt-2 border-t border-border-subtle pt-2">
            <h3 className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{d.availabilityTitle}</h3>
            <p className="mb-1 text-sm select-text">
              <span className="font-medium">{explanation.status}.</span> <span className="text-muted-foreground">{explanation.statusText}</span>
            </p>
            <dl>
              <Row label={d.documentation} testId="commands-doc-status">
                <span className="font-medium">{explanation.documentation.label}.</span> <span className="text-muted-foreground">{explanation.documentation.text}</span>
              </Row>
              <Row label={d.localHelp} testId="commands-local-status">
                <span className="font-medium">{explanation.local.label}.</span> <span className="text-muted-foreground">{explanation.local.text}</span>
              </Row>
              {explanation.version.length > 0 ? (
                <Row label={d.version} testId="commands-version-lines">
                  <ul>
                    {explanation.version.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </Row>
              ) : null}
              {entry.maturity ? (
                <Row label={d.maturity}>
                  {m.maturities[entry.maturity]} <span className="text-muted-foreground">({entry.maturitySource ? m.maturitySources[entry.maturitySource] : ''})</span>
                </Row>
              ) : null}
            </dl>
          </section>
        ) : null}

        {entry && entry.conditions.length > 0 ? (
          <section className="mt-2 border-t border-border-subtle pt-2" data-testid="commands-conditions">
            <h3 className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{d.conditions}</h3>
            <ul className="flex flex-col gap-0.5 text-sm select-text">
              {entry.conditions.map((condition, i) => (
                <li key={i}>
                  <span className="font-medium">{m.conditions[condition.kind]}:</span> {condition.note[language]}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {entry ? (
          <section className="mt-2 border-t border-border-subtle pt-2" data-testid="commands-effects">
            <h3 className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{d.effects}</h3>
            {entry.effects.length === 0 ? (
              <p data-testid="commands-effects-undocumented" className="text-sm text-muted-foreground select-text">
                {m.effectExplanations.undocumented}
              </p>
            ) : (
              <ul className="flex flex-col gap-1 text-sm select-text">
                {entry.effects.map((effect) => (
                  <li key={effect.kind} data-effect={effect.kind} data-basis={effect.basis}>
                    <span className="font-medium">{m.effects[effect.kind]}</span> <span className="text-2xs text-subtle-foreground">({m.effectBases[effect.basis]})</span>
                    <span className="block text-muted-foreground">{m.effectExplanations[effect.kind]}</span>
                    {effect.note ? <span className="block text-xs text-muted-foreground">{effect.note[language]}</span> : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}

        {entry && entry.notes.length > 0 ? (
          <section className="mt-2 border-t border-border-subtle pt-2" data-testid="commands-notes">
            <h3 className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{d.notes}</h3>
            <ul className="flex flex-col gap-1 text-sm text-muted-foreground select-text">
              {entry.notes.map((note, i) => (
                <li key={i}>{note[language]}</li>
              ))}
            </ul>
          </section>
        ) : null}

        {skill ? (
          <section className="mt-2 border-t border-border-subtle pt-2" data-testid="commands-skill-xref" data-skill={skill.name}>
            <p className="text-sm select-text">{d.skillXref.found(skill.name)}</p>
            <p className="text-xs text-muted-foreground">{d.skillXref.precedence}</p>
            <Button size="sm" variant="outline" className="mt-1" data-testid="commands-open-skill" onClick={() => onOpenSkill(skill)}>
              {d.skillXref.open}
            </Button>
          </section>
        ) : null}

        {entry && entry.related.length > 0 ? (
          <section className="mt-2 border-t border-border-subtle pt-2" data-testid="commands-related">
            <h3 className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{d.related}</h3>
            <ul className="flex flex-wrap gap-1">
              {entry.related.map((id) => {
                const target = byId.get(id);
                return (
                  <li key={id}>
                    {target ? (
                      <button type="button" data-testid="commands-related-link" data-id={id} onClick={() => onSelect(id)} className="rounded-sm border border-border px-1.5 py-0.5 font-mono text-xs hover:bg-surface-3">
                        {target.name}
                      </button>
                    ) : (
                      <span className="text-xs text-subtle-foreground">
                        {id} — {d.relatedMissing}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        <section className="mt-2 border-t border-border-subtle pt-2" data-testid="commands-source">
          <h3 className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{d.source}</h3>
          {entry?.source ? (
            <div className="flex flex-col gap-1 text-sm">
              <Mono testId="commands-source-url">{entry.source.url}</Mono>
              <span className="text-xs text-muted-foreground">{d.section(entry.source.section)}</span>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" data-testid="commands-copy-url" onClick={() => copy(entry.source?.url ?? '')}>
                  <Copy aria-hidden />
                  {m.sources.copyUrl}
                </Button>
                <span className="text-2xs text-subtle-foreground">{d.sourceNote}</span>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground select-text">{action ? d.termhub.docs : d.noSource}</p>
          )}
          {listing ? (
            <p data-testid="commands-verification" className="mt-1 text-xs text-subtle-foreground">
              {d.catalogVerified(verifiedOn)}
              {listing.meta.localVersionAtVerification ? `, ${d.localAtVerification(listing.meta.localVersionAtVerification)}` : ''}
            </p>
          ) : null}
        </section>
      </div>
    </div>
  );
}

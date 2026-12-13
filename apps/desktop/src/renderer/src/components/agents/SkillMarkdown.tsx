import { memo, useDeferredValue, type ReactNode } from 'react';
import Markdown, { type Components } from 'react-markdown';
import { Copy } from 'lucide-react';

import { copyText } from '@renderer/lib/clipboard';
import { SKILL_IMAGE_PROPERTY, SKILL_MARKDOWN_OPTIONS, SKILL_URL_PROPERTY } from '@renderer/lib/skills-markdown';
import { cn } from '@renderer/lib/utils';
import { useMessages } from '@renderer/stores/language-store';

import { useFeedback } from './skills-ui';

/** A Markdown link: underlined text, never clickable, with a "Copy URL" button. */
function SkillLink({ url, children }: { url: string; children: ReactNode }) {
  const m = useMessages().skills;
  const [feedback, show] = useFeedback();
  return (
    <span className="inline">
      <span data-testid="skill-link" data-url={url} title={m.markdown.linkTitle(url)} className="text-primary underline decoration-dotted underline-offset-2">
        {children}
      </span>
      <button
        type="button"
        data-testid="skill-link-copy"
        aria-label={m.markdown.copyUrl}
        title={feedback?.text ?? m.markdown.copyUrl}
        onClick={() => {
          const ok = copyText(url);
          show(ok ? { kind: 'ok', text: m.detail.copied } : { kind: 'error', text: m.detail.copyFailed });
        }}
        className={cn(
          'app-no-drag ml-0.5 inline-flex size-4 translate-y-0.5 items-center justify-center rounded-xs align-baseline text-subtle-foreground outline-none hover:bg-surface-3 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50',
          feedback?.kind === 'ok' && 'text-success',
          feedback?.kind === 'error' && 'text-destructive',
        )}
      >
        <Copy aria-hidden className="size-3" />
      </button>
    </span>
  );
}

function stringProperty(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

const COMPONENTS: Components = {
  // No href ever reaches the DOM: the address is only kept for "Copy URL".
  a: ({ node, children }) => {
    const url = stringProperty(node?.properties?.[SKILL_URL_PROPERTY]);
    return url === null ? <span>{children}</span> : <SkillLink url={url}>{children}</SkillLink>;
  },
  // Spans are only produced by remarkSkillSafety (image placeholders): there is never an <img>.
  span: function SkillSpan({ node, children }) {
    const m = useMessages().skills;
    const alt = stringProperty(node?.properties?.[SKILL_IMAGE_PROPERTY]);
    if (alt === null) return <span>{children}</span>;
    return (
      <span data-testid="skill-image-placeholder" title={m.markdown.imageTitle} className="rounded-xs bg-surface-2 px-1 font-mono text-2xs text-muted-foreground">
        {m.markdown.image(alt)}
      </span>
    );
  },
};

const PROSE = cn(
  'min-w-0 text-sm leading-relaxed text-foreground/90 select-text [overflow-wrap:anywhere]',
  '[&_h1]:mt-4 [&_h1]:mb-2 [&_h1]:text-lg [&_h1]:font-semibold [&_h1]:text-foreground',
  '[&_h2]:mt-4 [&_h2]:mb-2 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-foreground',
  '[&_h3]:mt-3 [&_h3]:mb-1.5 [&_h3]:text-sm [&_h3]:font-semibold [&_h3]:text-foreground',
  '[&_h4]:mt-3 [&_h4]:mb-1 [&_h4]:font-semibold [&_h5]:mt-2 [&_h5]:font-semibold [&_h6]:mt-2 [&_h6]:font-semibold',
  '[&_p]:my-2 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5',
  '[&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground',
  '[&_code]:rounded-xs [&_code]:bg-surface-2 [&_code]:px-1 [&_code]:font-mono [&_code]:text-xs',
  '[&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:border [&_pre]:border-border-subtle [&_pre]:bg-surface-2 [&_pre]:p-2.5 [&_pre_code]:bg-transparent [&_pre_code]:p-0',
  '[&_table]:my-2 [&_table]:border-collapse [&_table]:text-xs [&_th]:border [&_th]:border-border [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1',
  '[&_hr]:my-3 [&_hr]:border-border-subtle [&_del]:text-muted-foreground',
);

interface SkillMarkdownProps {
  /** Version of the file the text comes from (memoization key). */
  fingerprint: string;
  text: string;
}

/**
 * Restricted Markdown rendering of a skill body (D5): see lib/skills-markdown
 * for the guarantees (no raw HTML, whitelisted elements, no URL, no image).
 * Memoized by fingerprint; rendered as a deferred value so a long file never
 * blocks the list or the toolbar.
 */
export const SkillMarkdown = memo(
  function SkillMarkdown({ text }: SkillMarkdownProps) {
    const deferred = useDeferredValue(text);
    return (
      <div data-testid="skill-markdown" aria-busy={deferred !== text} className={cn(PROSE, deferred !== text && 'opacity-60')}>
        <Markdown {...SKILL_MARKDOWN_OPTIONS} components={COMPONENTS}>
          {deferred}
        </Markdown>
      </div>
    );
  },
  (a, b) => a.fingerprint === b.fingerprint && a.text === b.text,
);

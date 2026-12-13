import remarkGfm from 'remark-gfm';
import type { Options } from 'react-markdown';

/**
 * Restricted Markdown configuration of the Skills Explorer (D5, plan §7, B3).
 * Skill content is untrusted data:
 * - raw HTML is dropped (`skipHtml`), never parsed (no rehype-raw, no rehype
 *   plugin at all) and nothing uses `dangerouslySetInnerHTML`;
 * - only the whitelisted elements are produced (`allowedElements`); a
 *   disallowed container keeps its text (`unwrapDisallowed`);
 * - every URL attribute is emptied (`urlTransform`): links are rendered as
 *   non-clickable text (their address kept in `data-skill-url` for "Copy URL")
 *   and images are replaced by a `[image: alt]` text, so no element ever
 *   loads or navigates to a resource;
 * - code blocks are plain text (no highlighter).
 *
 * Pure (no React component): unit-tested for its security properties.
 */

/** Whitelist of produced elements. No img, script, style, iframe, input, html. */
export const SKILL_MARKDOWN_ALLOWED_ELEMENTS = [
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'ul',
  'ol',
  'li',
  'code',
  'pre',
  'blockquote',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'em',
  'strong',
  'del',
  'hr',
  'br',
  'a',
  // Only produced by `remarkSkillSafety` (image placeholders): raw HTML is skipped.
  'span',
] as const;

/** hast property names set by `remarkSkillSafety` (camelCase → `data-*` in React). */
export const SKILL_URL_PROPERTY = 'dataSkillUrl';
export const SKILL_IMAGE_PROPERTY = 'dataSkillImage';

/** Every URL attribute (href, src, cite, …) is emptied: nothing navigates, nothing loads. */
export function skillUrlTransform(): string {
  return '';
}

// Minimal mdast shapes (no @types/mdast dependency).
interface MdNode {
  type: string;
  children?: MdNode[];
  url?: string;
  alt?: string | null;
  identifier?: string;
  value?: string;
  checked?: boolean | null;
  data?: { hName?: string; hProperties?: Record<string, unknown> };
}

function walk(node: MdNode, visit: (node: MdNode, parent: MdNode | null, index: number) => void, parent: MdNode | null = null, index = 0): void {
  visit(node, parent, index);
  const children = node.children;
  if (children) for (let i = 0; i < children.length; i++) walk(children[i] as MdNode, visit, node, i);
}

function placeholder(alt: string): MdNode {
  return {
    type: 'emphasis',
    children: [{ type: 'text', value: `[image: ${alt}]` }],
    data: { hName: 'span', hProperties: { [SKILL_IMAGE_PROPERTY]: alt } },
  };
}

/**
 * remark plugin: images (inline and by reference) become text placeholders
 * before any element exists; links keep their address only as a data
 * property; GFM task-list checkboxes become plain "[x] " / "[ ] " text (no
 * input element).
 */
export function remarkSkillSafety() {
  return (tree: MdNode): void => {
    const definitions = new Map<string, string>();
    walk(tree, (node) => {
      if (node.type === 'definition' && node.identifier && typeof node.url === 'string') {
        if (!definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
      }
    });
    walk(tree, (node, parent, index) => {
      if ((node.type === 'image' || node.type === 'imageReference') && parent?.children) {
        parent.children[index] = placeholder(node.alt ?? '');
        return;
      }
      if (node.type === 'link' || node.type === 'linkReference') {
        const url = node.type === 'link' ? node.url ?? '' : definitions.get(node.identifier ?? '') ?? '';
        node.data = { ...node.data, hProperties: { ...node.data?.hProperties, [SKILL_URL_PROPERTY]: url } };
        return;
      }
      if (node.type === 'listItem' && typeof node.checked === 'boolean') {
        const mark: MdNode = { type: 'text', value: node.checked ? '[x] ' : '[ ] ' };
        node.checked = null;
        const first = node.children?.[0];
        if (first?.type === 'paragraph' && first.children) first.children.unshift(mark);
        else node.children = [{ type: 'paragraph', children: [mark] }, ...(node.children ?? [])];
      }
    });
  };
}

/** Options shared by every rendering (components are added by SkillMarkdown). */
export const SKILL_MARKDOWN_OPTIONS: Readonly<Omit<Options, 'children' | 'components'>> = Object.freeze({
  remarkPlugins: [remarkGfm, remarkSkillSafety],
  rehypePlugins: [],
  skipHtml: true,
  allowedElements: [...SKILL_MARKDOWN_ALLOWED_ELEMENTS],
  unwrapDisallowed: true,
  urlTransform: skillUrlTransform,
});

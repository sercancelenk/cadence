import { Component, type ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components, type Options, type UrlTransform } from 'react-markdown';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { type Options as SanitizeSchema } from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import './fileModeBackups.css';
import { t } from '../../lib/i18n';

/**
 * Markdown preview of a file opened from Finder. The file comes from anywhere (a download, a shared
 * folder), so the preview loads nothing from the network or the disk: an image renders only when its
 * source is an inline raster `data:image/…` URI (png, jpeg, gif, webp, avif); any other image shows its
 * alt text (or "Image") instead. Links get the usual protocol filter and open through the safe path below;
 * `#` links (footnotes) scroll inside the preview.
 *
 * Raw HTML (README files often carry `<div align="center">`, `<details>`, `<img width>`) is parsed and then
 * cut down to an allow-list in the spirit of GitHub's: structure, text formatting, tables, details/summary,
 * `align`, image `width`/`height`. No scripts, styles, frames, embeds, forms, event handlers, `style` or
 * `class`; ids only with the `user-content-` prefix (the preview lives inside the app's own page and CSS).
 */

/** SVG in <img> was not verified inside Electron: raster formats only. */
const DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp|avif)[;,]/i;
const ID_PREFIX = 'user-content-';
const FOOTNOTE_LABEL_ID = `${ID_PREFIX}footnote-label`;

/** Elements whose content is code or fallback, not text to show: removed with everything inside. */
const STRIP_WITH_CONTENT = [
  'script',
  'style',
  'template',
  'iframe',
  'noscript',
  'noembed',
  'noframes',
  'xmp',
  'textarea',
  'select',
  'title',
  'svg',
  'math',
  'object',
  'embed',
];

/**
 * Any element not listed is dropped and its children kept (so unknown wrappers like `<center>` or
 * `<picture>` still show their text and `<img>`). Attributes not listed are dropped.
 */
export const fileModeSanitizeSchema: SanitizeSchema = {
  tagNames: [
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'p', 'div', 'span', 'br', 'hr', 'section',
    'b', 'i', 'strong', 'em', 'u', 's', 'strike', 'del', 'ins', 'mark', 'small', 'sub', 'sup', 'tt',
    'abbr', 'q', 'cite', 'kbd', 'samp', 'var', 'code', 'pre', 'blockquote',
    'a', 'img',
    'ul', 'ol', 'li', 'dl', 'dt', 'dd',
    'table', 'caption', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
    'details', 'summary',
    'ruby', 'rt', 'rp',
    // Only as the disabled check box of a GFM task list (forced by `required` below).
    'input',
  ],
  attributes: {
    // `id` gets the `user-content-` prefix (clobber below), so it never matches one of the app's ids.
    '*': ['align', 'title', 'lang', 'dir', 'id'],
    a: ['href', 'ariaDescribedBy', 'ariaLabel'],
    img: ['src', 'alt', 'width', 'height'],
    ol: ['start', 'reversed'],
    td: ['colSpan', 'rowSpan'],
    th: ['colSpan', 'rowSpan', 'scope'],
    details: ['open'],
    input: [['type', 'checkbox'], ['disabled', true], 'checked'],
  },
  required: { input: { type: 'checkbox', disabled: true } },
  // Table parts outside a table are dropped (as GitHub does).
  ancestors: { tbody: ['table'], td: ['table'], th: ['table'], thead: ['table'], tfoot: ['table'], tr: ['table'] },
  // Relative links stay (they open through the safe path); `file:`, `javascript:` and the like go.
  protocols: { href: ['http', 'https', 'mailto'], src: ['data'] },
  strip: STRIP_WITH_CONTENT,
  clobber: ['id', 'ariaDescribedBy', 'ariaLabelledBy'],
  clobberPrefix: ID_PREFIX,
  allowComments: false,
  allowDoctypes: false,
};

type HastLike = { type: string; tagName?: string; properties?: Record<string, unknown>; children?: HastLike[] };

/**
 * An `<input>` that is not a check box (hidden, text, image…) is dropped before sanitising; otherwise the
 * sanitiser's forced `type=checkbox` would turn it into a stray box. Iterative: the tree can be deep.
 */
function rehypeDropNonCheckboxInputs() {
  return (tree: HastLike) => {
    const stack: HastLike[] = [tree];
    for (let node = stack.pop(); node; node = stack.pop()) {
      if (!node.children) continue;
      node.children = node.children.filter(
        (c) => !(c.type === 'element' && c.tagName === 'input' && String(c.properties?.type ?? '').toLowerCase() !== 'checkbox'),
      );
      stack.push(...node.children);
    }
  };
}

/** Raw HTML is parsed first; the sanitiser then runs on everything (Markdown and HTML alike). */
const rehypePlugins: Options['rehypePlugins'] = [rehypeRaw, rehypeDropNonCheckboxInputs, [rehypeSanitize, fileModeSanitizeSchema]];
/** Footnote ids come unprefixed from Markdown; the sanitiser adds the one prefix to every id. */
const remarkRehypeOptions: Options['remarkRehypeOptions'] = { clobberPrefix: '' };

/** Keeps raster `data:image/…` for image sources (react-markdown's default would drop it); the default for the rest. */
export const fileModeUrlTransform: UrlTransform = (url, key, node) => {
  if (key === 'src' && node.tagName === 'img') return DATA_IMAGE.test(url) ? url : '';
  return defaultUrlTransform(url);
};

/** A `#name` link: scrolls to that element of this preview (ids carry the prefix), never navigates. */
function scrollWithinPreview(from: HTMLElement, hash: string): void {
  const root = from.closest('.md-prose');
  if (!root) return;
  let name = hash;
  try {
    name = decodeURIComponent(hash);
  } catch {
    /* keep it as written */
  }
  const wanted = name.startsWith(ID_PREFIX) ? name : `${ID_PREFIX}${name}`;
  const target = Array.from(root.querySelectorAll<HTMLElement>('[id]')).find((el) => el.id === wanted);
  if (target && typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'nearest' });
}

const components: Components = {
  a: ({ node: _node, href, ...props }) => {
    if (typeof href === 'string' && href.startsWith('#')) {
      return (
        <a
          {...props}
          href={href}
          onClick={(e) => {
            e.preventDefault();
            scrollWithinPreview(e.currentTarget, href.slice(1));
          }}
        />
      );
    }
    return <a {...props} href={href} target="_blank" rel="noreferrer" />;
  },
  // GFM's "Footnotes" heading is for screen readers only, as on GitHub.
  h2: ({ node: _node, ...props }) =>
    props.id === FOOTNOTE_LABEL_ID ? <h2 {...props} className="sr-only" /> : <h2 {...props} />,
  img: ({ src, alt, title, width, height }) => {
    if (typeof src === 'string' && DATA_IMAGE.test(src)) {
      return <img src={src} alt={alt ?? ''} title={title} width={width} height={height} />;
    }
    return (
      <span className="file-mode__image-placeholder" title={title}>
        {alt || t('Image')}
      </span>
    );
  },
};

type BoundaryProps = { value: string; children: ReactNode };

/**
 * A file the Markdown pipeline cannot handle (thousands of nested tags overflow the parser's stack) costs
 * only the preview: the editor, Save and the Preview toggle stay usable. Tries again when the text changes.
 */
class PreviewErrorBoundary extends Component<BoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidUpdate(prev: BoundaryProps): void {
    if (this.state.failed && prev.value !== this.props.value) this.setState({ failed: false });
  }

  render(): ReactNode {
    if (this.state.failed) {
      return (
        <p className="muted" role="status">
          {t('Preview unavailable for this file.')}
        </p>
      );
    }
    return this.props.children;
  }
}

export function FileModePreview({ value, fileId = '' }: { value: string; fileId?: string }) {
  if (!value.trim()) return null;
  return (
    <PreviewErrorBoundary key={fileId} value={value}>
      <div className="md-prose">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          remarkRehypeOptions={remarkRehypeOptions}
          rehypePlugins={rehypePlugins}
          components={components}
          urlTransform={fileModeUrlTransform}
        >
          {value}
        </ReactMarkdown>
      </div>
    </PreviewErrorBoundary>
  );
}

export default FileModePreview;

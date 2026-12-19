import ReactMarkdown, { defaultUrlTransform, type Components, type UrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import './fileModeBackups.css';

/**
 * Markdown preview of a file opened from Finder. The file comes from anywhere (a download, a shared
 * folder), so the preview loads nothing from the network or the disk: an image renders only when its
 * source is an inline `data:image/…` URI; any other image shows its alt text (or its address as plain
 * text) instead. Raw HTML is not rendered (react-markdown's default), and links get the usual
 * protocol filter.
 */

const DATA_IMAGE = /^data:image\//i;

/** Keeps `data:image/…` for image sources (react-markdown's default would drop it); the default for the rest. */
export const fileModeUrlTransform: UrlTransform = (url, key, node) => {
  if (key === 'src' && node.tagName === 'img') return DATA_IMAGE.test(url) ? url : '';
  return defaultUrlTransform(url);
};

const components: Components = {
  a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer" />,
  img: ({ src, alt, title }) => {
    if (typeof src === 'string' && DATA_IMAGE.test(src)) return <img src={src} alt={alt ?? ''} title={title} />;
    return (
      <span className="file-mode__image-placeholder" title={title}>
        {alt || 'Image'}
      </span>
    );
  },
};

export function FileModePreview({ value }: { value: string }) {
  if (!value.trim()) return null;
  return (
    <div className="md-prose">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components} urlTransform={fileModeUrlTransform}>
        {value}
      </ReactMarkdown>
    </div>
  );
}

export default FileModePreview;

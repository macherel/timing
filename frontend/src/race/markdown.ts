import { Marked, type Tokens } from 'marked';

/**
 * A text in Markdown as HTML (e.g. the rules of an event): titles, emphasis, lists, quotes, code, tables and links. The
 * HTML it has is shown as text, not run, and only the links and images to http(s) (links: mailto too) are kept: the
 * others show their text alone. The links open in another tab.
 */

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const safeUrl = (href: string, protocols: string[]) => {
  try {
    return protocols.includes(new URL(href).protocol) ? href : null;
  } catch {
    return null;
  }
};

const marked = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html({ text }: Tokens.HTML | Tokens.Tag) {
      return escape(text);
    },
    link({ href, title, tokens }: Tokens.Link) {
      const text = this.parser.parseInline(tokens);
      const url = safeUrl(href, ['http:', 'https:', 'mailto:']);
      if (!url) return text;
      return `<a href="${escape(url)}"${title ? ` title="${escape(title)}"` : ''} target="_blank" rel="noopener noreferrer">${text}</a>`;
    },
    image({ href, title, text }: Tokens.Image) {
      const url = safeUrl(href, ['http:', 'https:']);
      if (!url) return escape(text);
      return `<img src="${escape(url)}" alt="${escape(text)}"${title ? ` title="${escape(title)}"` : ''} />`;
    },
  },
});

export function markdownToHtml(text: string): string {
  return marked.parse(text, { async: false });
}

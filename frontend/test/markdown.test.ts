import { describe, expect, it } from 'vitest';
import { markdownToHtml } from '../src/race/markdown';

describe('markdownToHtml', () => {
  it('writes titles, emphasis, lists and tables', () => {
    const html = markdownToHtml('# Rules\n\n**One** run *each*:\n\n- a\n- b\n\n| A | B |\n|---|---|\n| 1 | 2 |\n');
    expect(html).toContain('<h1>Rules</h1>');
    expect(html).toContain('<strong>One</strong> run <em>each</em>');
    expect(html).toContain('<li>a</li>');
    expect(html).toContain('<td>1</td>');
  });

  it('shows the HTML as text, and keeps only the links to http(s) and mailto, in another tab', () => {
    const html = markdownToHtml('<script>alert(1)</script>\n\n<b onclick="x()">bold</b> [site](https://example.org) [bad](javascript:alert(1)) ![x](javascript:alert(1))');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<b ');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('<a href="https://example.org" target="_blank" rel="noopener noreferrer">site</a>');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('bad');
  });
});

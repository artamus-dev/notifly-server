import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

// Exercise the exact browser bundle and renderer served by the dashboard.
const context = createContext({});
runInContext(
  readFileSync('node_modules/markdown-it/dist/browser/markdown-it.umd.min.js', 'utf8'),
  context,
);
runInContext(readFileSync('public/markdown.js', 'utf8'), context);
const render = (source: string): string => {
  context.source = source;
  return runInContext('renderMarkdown(source)', context);
};

describe('chat Markdown', () => {
  it('renders report structure, inline formatting, tables and code', () => {
    const html = render(
      '# [TEST] Report\n\n**Income** and *expenses* with `amountMinor`.\n\n' +
        '- [TEST] Cashback\n- [TEST] Salary\n\n1. [TEST] Review\n\n' +
        '> [TEST] Check totals\n\n| Category | Total |\n| --- | --- |\n| [TEST] Cashback | 100 |\n\n' +
        '```html\n<script>[TEST]</script>\n```',
    );
    for (const tag of ['h1', 'strong', 'em', 'code', 'ul', 'ol', 'blockquote', 'table', 'pre'])
      expect(html).toContain(`<${tag}`);
    expect(html).toContain('&lt;script&gt;[TEST]&lt;/script&gt;');
    expect(html).not.toContain('<script>');
  });

  it('escapes raw HTML and never creates image, script or event-handler elements', () => {
    const html = render(
      '[TEST] <img src=x onerror="alert(1)">\n\n<script>alert(1)</script>\n\n' +
        '![TEST](https://example.invalid/tracking.png)\n\n' +
        '<svg onload="alert(1)"></svg>\n\n<iframe src="https://example.invalid"></iframe>',
    );
    expect(html).toContain('&lt;img');
    expect(html).not.toMatch(/<(?:img|script|svg|iframe)\b/i);
  });

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'javascript&#58;alert(1)',
    'vbscript:alert(1)',
    'file:///etc/passwd',
    'data:text/html;base64,PHNjcmlwdD4=',
  ])('rejects unsafe link destination %s', (url) => {
    expect(render(`[TEST] [click](${url})`)).not.toContain('<a ');
  });

  it('preserves ordinary links, line breaks and empty replies', () => {
    expect(render('[TEST] [source](https://example.invalid/report)')).toContain(
      'href="https://example.invalid/report"',
    );
    expect(render('[TEST] first\nsecond')).toContain('<br>');
    expect(render('')).toBe('');
  });

  it('renders table alignment without inline styles forbidden by the dashboard CSP', () => {
    const html = render(
      '| [TEST] Left | Center | Right |\n| :--- | :---: | ---: |\n| a | b | 100 |',
    );
    for (const alignment of ['left', 'center', 'right']) {
      expect(html).toContain(`<th class="align-${alignment}">`);
      expect(html).toContain(`<td class="align-${alignment}">`);
    }
    expect(html).not.toContain('style=');
  });
});

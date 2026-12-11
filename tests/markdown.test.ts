import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';

async function markdown(text: string, check: (container: HTMLElement) => void | Promise<void>, withActions = false) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const original = { window: globalThis.window, document: globalThis.document, navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator') };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator });
  const React = await import('react'); const { render, cleanup } = await import('@testing-library/react');
  const { SafeMarkdown } = await import('../apps/web/src/SafeMarkdown.tsx');
  const { MessageCopy } = await import('../apps/web/src/MessageCopy.tsx');
  function Message() {
    const article = React.useRef<HTMLElement>(null);
    return React.createElement('article', { ref: article }, React.createElement(SafeMarkdown, { text }), React.createElement(MessageCopy, { text, article }));
  }
  try { await check(render(withActions ? React.createElement(Message) : React.createElement(SafeMarkdown, { text })).container); }
  finally {
    cleanup(); Object.assign(globalThis, { window: original.window, document: original.document });
    if (original.navigator) Object.defineProperty(globalThis, 'navigator', original.navigator); else Reflect.deleteProperty(globalThis, 'navigator');
    dom.window.close();
  }
}

test('Markdown links support nested/escaped parentheses, titles, references, formatted labels and autolinks', async () => {
  await markdown(String.raw`[**Article**](https://example.org/wiki/Article_(topic) "Article title")
[Escaped](https://example.org/a\(b\))
[Reference][docs]
https://example.org/plain?q=1&x=2
<https://example.org/angle>

[docs]: https://example.org/docs "Documentation"`, container => {
    const links = Array.from(container.querySelectorAll('a'));
    assert.equal(links.length, 5);
    assert.equal(links[0].getAttribute('href'), 'https://example.org/wiki/Article_(topic)');
    assert.equal(links[0].title, 'Article title'); assert.ok(links[0].querySelector('strong'));
    assert.equal(links[1].getAttribute('href'), 'https://example.org/a(b)');
    assert.equal(links[2].title, 'Documentation');
    assert.equal(links[3].getAttribute('href'), 'https://example.org/plain?q=1&x=2');
    for (const link of links) assert.equal(link.rel, 'noreferrer noopener');
  });
});

test('Markdown renders headings, nested lists, task lists, emphasis, strikethrough, entities and code literally', async () => {
  await markdown(['# Heading', '', '*italic* **bold** ~~deleted~~ &amp; &copy;', '', '- parent', '  - child', '- [x] done', '- [ ] pending', '', '3. third', '4. fourth', '', '`[literal](https://example.org) $x$`', '', '~~~md', '[literal](https://example.org)', '$x$', '~~~'].join('\n'), container => {
    assert.equal(container.querySelector('h1')!.textContent, 'Heading');
    assert.ok(container.querySelector('em')); assert.ok(container.querySelector('strong')); assert.ok(container.querySelector('del'));
    assert.ok(container.textContent!.includes('& ©')); assert.ok(container.querySelector('ul ul'));
    assert.equal(container.querySelectorAll('input[type="checkbox"][disabled]').length, 2);
    assert.equal(container.querySelector('ol')!.start, 3);
    assert.equal(container.querySelectorAll('a, math').length, 0);
    assert.ok(container.querySelector('pre code')!.textContent!.includes('[literal](https://example.org)'));
  });
});

test('inline code spans copy their exact text on click', async () => {
  await markdown('Copy `a & b` now', async container => {
    const { act, fireEvent } = await import('@testing-library/react');
    const copied: string[] = [];
    Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { copied.push(text); } } });
    const button = container.querySelector('button.code-copy') as HTMLButtonElement;
    assert.equal(button.getAttribute('aria-label'), 'Copy code: a & b');
    await act(async () => { fireEvent.click(button); await Promise.resolve(); });
    assert.deepEqual(copied, ['a & b']);
    assert.equal(button.title, 'Copied');
  });
});

test('each code block has a separate copy icon and code selection remains native', async () => {
  await markdown('Inline `still-clickable`\n\n```sh\necho "one"\nsecond line\n```\n\n    indented & literal\n\n```\nlast\n```', async container => {
    const { act, fireEvent } = await import('@testing-library/react'); const copied: string[] = [];
    Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText: async (value: string) => { copied.push(value); } } });
    const blocks = [...container.querySelectorAll('.code-block')]; assert.equal(blocks.length, 3);
    const buttons = blocks.map(block => block.querySelector<HTMLButtonElement>('button[aria-label="Copy code block"]')!); assert.ok(buttons.every(Boolean));
    fireEvent.click(blocks[0].querySelector('code')!); assert.deepEqual(copied, []); assert.equal(blocks[0].querySelector('code')?.closest('button'), null);
    await act(async () => { fireEvent.click(buttons[1]); await Promise.resolve(); }); assert.deepEqual(copied, ['indented & literal']); assert.equal(buttons[1].title, 'Copied'); assert.equal(buttons[0].title, 'Copy code block');
    await act(async () => { fireEvent.click(buttons[0]); await Promise.resolve(); }); assert.deepEqual(copied, ['indented & literal', 'echo "one"\nsecond line']);
    const inline = container.querySelector<HTMLButtonElement>('button.code-copy')!; await act(async () => { fireEvent.click(inline); await Promise.resolve(); }); assert.equal(copied.at(-1), 'still-clickable');
    Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('denied'); } } }); await act(async () => { fireEvent.click(buttons[2]); await Promise.resolve(); }); assert.ok(blocks[2].querySelector('[role=alert]')?.textContent?.includes('Select the code')); assert.equal(buttons[2].title, 'Copy failed');
  });
});

test('copy Markdown preserves a partial selection inside bold text and nested blockquotes', async () => {
  const text = 'Outside the selection\n\n> Outer line\n>\n> > Before **keep this phrase** after.\n> >\n> > Then *another line*.\n\nLast paragraph';
  await markdown(text, async container => {
    const { act, fireEvent, within } = await import('@testing-library/react');
    const copied: string[] = [];
    Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText: async (value: string) => { copied.push(value); } } });
    const strong = container.querySelector('blockquote strong')!.firstChild!;
    const italic = container.querySelector('blockquote em')!.firstChild!;
    const range = document.createRange(); range.setStart(strong, 5); range.setEnd(italic, 7);
    const selection = document.getSelection()!; selection.addRange(range);
    const button = within(container).getByRole('button', { name: 'Copy raw Markdown' });
    fireEvent.pointerDown(button); selection.removeAllRanges();
    await act(async () => fireEvent.click(button));
    assert.deepEqual(copied, ['> > **this phrase** after.\n> >\n> > Then *another*']);
    await act(async () => fireEvent.click(button));
    assert.equal(copied.at(-1), text);
  }, true);
});

test('each blockquote copies its contents as Markdown, unquoted one level, with blank lines and nested quotes', async () => {
  const quote = '> **First** line\n>\n> > Nested quote\n>\n> - One\n> - Two';
  await markdown(`Before\n\n${quote}\n\nAfter`, async container => {
    const { act, fireEvent, within } = await import('@testing-library/react');
    const copied: string[] = [];
    Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { copied.push(text); } } });
    const buttons = within(container).getAllByRole('button', { name: 'Copy quote as Markdown' });
    assert.equal(buttons.length, 2);
    await act(async () => fireEvent.click(buttons[1]));
    await act(async () => fireEvent.click(buttons[0]));
    assert.deepEqual(copied, ['**First** line\n\n> Nested quote\n\n- One\n- Two', 'Nested quote']);
  });
});

test('raw HTML and script/data URLs remain inert and external images never load automatically', async () => {
  await markdown('<img src="https://example.invalid/x" onerror="alert(1)">\n<script>alert(1)</script>\n\n[x](javascript:alert(1)) [y](javascript&#x3a;alert(1)) [z](data:text/html,evil)\n\n![Picture](https://example.org/image.png)', container => {
    assert.ok(!container.querySelector('script, img, iframe, [onerror], a[href^="javascript:"], a[href^="data:"]'));
    assert.ok(container.textContent!.includes('<script>alert(1)</script>'));
    assert.equal(container.querySelectorAll('a').length, 1);
    assert.equal(container.querySelector('a')!.textContent, 'Picture');
  });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import './dom-safety.ts';

async function markdown(text: string, check: (container: HTMLElement) => void) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const original = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  const React = await import('react');
  const { render, cleanup, waitFor } = await import('@testing-library/react');
  const { SafeMarkdown } = await import('../apps/web/src/SessionTimeline.tsx');
  try { const ui = render(React.createElement(SafeMarkdown, { text })); await waitFor(() => check(ui.container)); }
  finally { cleanup(); Object.assign(globalThis, original); dom.window.close(); }
}

test('inline LaTeX produces native MathML, including math inside Markdown formatting', async () => {
  await markdown(String.raw`A fraction $\frac{a}{b}$ and \(x^2\), with **$\sqrt{x}$**.`, container => {
    assert.equal(container.querySelectorAll('math').length, 3);
    assert.ok(container.querySelector('mfrac'));
    assert.ok(container.querySelector('msup'));
    assert.ok(container.querySelector('strong msqrt'));
    assert.equal(container.querySelector('math')!.namespaceURI, 'http://www.w3.org/1998/Math/MathML');
    assert.equal(container.querySelector('math')!.getAttribute('display'), 'inline');
  });
});

test('display equations and matrices span lines in both dollar and bracket notation', async () => {
  await markdown(String.raw`Before
$$
\begin{bmatrix}a & b \\ c & d\end{bmatrix}
$$
\[
\int_0^1 x^2\,dx=\frac{1}{3}
\]
After`, container => {
    assert.equal(container.querySelectorAll('math[display="block"]').length, 2);
    assert.ok(container.querySelector('mtable'));
    assert.ok(container.querySelector('mfrac'));
    assert.ok(container.textContent!.includes('Before'));
    assert.ok(container.textContent!.includes('After'));
  });
});

test('presentation MathML supports inline/block markup, namespaces and named entities', async () => {
  await markdown('Inline <math><mi>x</mi><mo>+</mo><mn>1</mn></math>.\n<math display="block">\n<mfrac><mi>&alpha;</mi><mn>2</mn></mfrac>\n</math>\n<m:math xmlns:m="http://www.w3.org/1998/Math/MathML"><m:msqrt><m:mi>y</m:mi></m:msqrt></m:math>', container => {
    assert.equal(container.querySelectorAll('math').length, 3);
    assert.equal(container.querySelector('mfrac mi')!.textContent, 'α');
    assert.ok(container.querySelector('msqrt'));
    assert.equal(container.querySelector('mi')!.namespaceURI, 'http://www.w3.org/1998/Math/MathML');
  });
});

test('code, currency, escaped dollars and incomplete streamed formulas remain literal', async () => {
  await markdown([String.raw`Prices are $5 and $10. Escaped \$x$. Literal $$.`, '`$x$`', '```latex', String.raw`$$\frac{a}{b}$$`, '<math><mi>x</mi></math>', '```', '$$', String.raw`\frac{a}{`, 'Still streaming'].join('\n'), container => {
    assert.equal(container.querySelectorAll('math').length, 0);
    assert.ok(container.textContent!.includes('$5 and $10'));
    assert.ok(container.textContent!.includes('Still streaming'));
    assert.ok(container.querySelector('pre code')!.textContent!.includes('$$\\frac{a}{b}$$'));
  });
});

test('untrusted MathML and LaTeX cannot create links, scripts, HTML integration points or resource elements', async () => {
  await markdown(String.raw`$\href{javascript:alert(1)}{x}$ $\includegraphics{https://example.invalid/image}$
<math onclick="alert(1)" href="javascript:alert(1)"><mi style="background:url(https://example.invalid/x)" id="unsafe">x</mi></math>
<math><mtext><img src="https://example.invalid/x" onerror="alert(1)" /></mtext></math>
<math><annotation-xml encoding="application/xhtml+xml"><script>alert(1)</script></annotation-xml></math>
<math><?xml-stylesheet href="https://example.invalid/x"?><mi>x</mi></math>`, container => {
    assert.ok(!container.querySelector('a, img, script, iframe, annotation-xml, [href], [style], [onclick], #unsafe'));
    assert.ok(container.querySelector('math mi'));
    assert.ok(container.querySelector('.math-fallback'));
  });
});

test('invalid formulas, macro loops and oversized/deep MathML fall back, with isolated macro definitions', async () => {
  await markdown(String.raw`$\gdef\privateMacro{5}\privateMacro$ $\privateMacro$ $\def\a{\a}\a$ $\notACommand{x}$`, container => {
    assert.equal(container.querySelectorAll('math').length, 1);
    assert.equal(container.querySelector('math mn')!.textContent, '5');
    assert.equal(container.querySelectorAll('.math-fallback').length, 3);
  });
  await markdown(`<math><mtext>${'x'.repeat(8192)}</mtext></math>\n<math>${'<mrow>'.repeat(40)}<mi>x</mi>${'</mrow>'.repeat(40)}</math>`, container => {
    assert.equal(container.querySelectorAll('math').length, 0);
    assert.equal(container.querySelectorAll('.math-fallback').length, 2);
  });
  await markdown(Array.from({ length: 70 }, () => '$x$').join(' '), container => {
    assert.equal(container.querySelectorAll('math').length, 64);
    assert.ok(container.textContent!.includes('$x$'));
  });
});

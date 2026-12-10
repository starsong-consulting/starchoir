// Docs navigation: collapses the contents on narrow screens and searches search.json, one entry
// per section, entirely in the browser.
(() => {
  const side = document.querySelector('.side');
  if (side && matchMedia('(max-width: 760px)').matches) side.open = false;

  const input = document.getElementById('q');
  const results = document.querySelector('.results');
  const nav = document.querySelector('.side nav');
  if (!input || !results || !nav) return;
  input.hidden = false;
  input.closest('form').addEventListener('submit', event => {
    event.preventDefault();
    results.querySelector('a')?.click();
  });

  let index;
  const load = () => index ??= fetch('/docs/search.json').then(r => r.json());
  input.addEventListener('focus', load, { once: true });

  const escape = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const mark = (text, terms) => escape(text).replace(new RegExp(`(${terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi'), '<mark>$1</mark>');

  function snippet(text, terms) {
    const lower = text.toLowerCase();
    const at = Math.max(0, Math.min(...terms.map(t => lower.indexOf(t)).filter(i => i >= 0)) - 40);
    const cut = text.slice(at, at + 160);
    return (at > 0 ? '... ' : '') + cut + (at + 160 < text.length ? ' ...' : '');
  }

  async function search() {
    const terms = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) {
      results.hidden = true;
      nav.hidden = false;
      return;
    }
    const entries = await load();
    const scored = [];
    for (const e of entries) {
      const heading = e.h.toLowerCase();
      const body = e.t.toLowerCase();
      if (!terms.every(t => heading.includes(t) || body.includes(t) || e.p.toLowerCase().includes(t))) continue;
      const score = terms.reduce((s, t) => s + (heading.includes(t) ? 10 : 0) + (body.split(t).length - 1), 0);
      scored.push({ e, score });
    }
    scored.sort((a, b) => b.score - a.score);
    results.innerHTML = scored.slice(0, 12).map(({ e }) =>
      `<li><a href="${escape(e.u)}">${mark(e.h, terms)}${e.h !== e.p ? `<span>${escape(e.p)}</span>` : ''}</a><p>${mark(snippet(e.t, terms), terms)}</p></li>`
    ).join('') || '<li class="none">No matches.</li>';
    results.hidden = false;
    nav.hidden = true;
  }
  input.addEventListener('input', search);
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      input.value = '';
      search();
    }
  });
})();

#!/usr/bin/env node
// Renders docs/*.md into the static docs site served at starchoir.com/docs.
// Usage: node scripts/docs-site/build.mjs <output-dir> [docs-dir]
// docs/README.md is the index: its "## Section" headings and "- [Title](page.md)" items define the
// navigation, so GitHub and the site show the same structure. Links to pages in the navigation
// become site URLs; every other relative link points at the file on GitHub.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Marked } from 'marked';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..', '..');
const out = process.argv[2];
const docsDir = process.argv[3] ?? join(repo, 'docs');
if (!out) {
  console.error('usage: build.mjs <output-dir>');
  process.exit(2);
}
const GITHUB = 'https://github.com/starsong-consulting/starchoir/blob/main/';

const escapeHtml = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// GitHub's heading anchors: lowercase, drop punctuation other than "-" and "_", spaces become "-".
function slugger() {
  const seen = new Map();
  return text => {
    const base = text.toLowerCase().trim().replace(/<[^>]*>/g, '').replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  };
}

// Navigation from docs/README.md.
const indexSource = readFileSync(join(docsDir, 'README.md'), 'utf8');
const nav = [];
for (const line of indexSource.split('\n')) {
  const section = line.match(/^## (.+)$/);
  if (section) nav.push({ title: section[1], pages: [] });
  const item = line.match(/^- \[([^\]]+)\]\(([a-z0-9-]+)\.md\)/);
  if (item && nav.length) nav.at(-1).pages.push({ title: item[1], file: `${item[2]}.md`, slug: item[2] });
}
const pages = [{ title: 'Overview', file: 'README.md', slug: '' }, ...nav.flatMap(s => s.pages)];
const bySource = new Map(pages.map(p => [p.file, p]));

function rewriteHref(href) {
  if (/^[a-z]+:/i.test(href) || href.startsWith('#')) return href;
  const [path, hash] = href.split('#');
  const resolved = posix.normalize(posix.join('docs', path));
  const page = resolved.startsWith('docs/') && !resolved.slice(5).includes('/') ? bySource.get(resolved.slice(5)) : undefined;
  if (page) return (page.slug || './') + (hash ? `#${hash}` : '');
  return GITHUB + resolved + (hash ? `#${hash}` : '');
}

function render(page) {
  const source = readFileSync(join(docsDir, page.file), 'utf8');
  const slug = slugger();
  const headings = [];
  const sections = [];
  let title = page.title;
  const marked = new Marked({
    gfm: true,
    renderer: {
      heading({ tokens, depth, text }) {
        const html = this.parser.parseInline(tokens);
        if (depth === 1) {
          title = text;
          return '';
        }
        const id = slug(text);
        if (depth === 2) headings.push({ id, text: html.replace(/<[^>]*>/g, '') });
        return `<h${depth} id="${id}"><a class="anchor" href="#${id}">${html}</a></h${depth}>\n`;
      },
      link({ href, title: linkTitle, tokens }) {
        const text = this.parser.parseInline(tokens);
        const target = rewriteHref(href);
        const external = /^https?:/.test(target) && !target.startsWith('https://starchoir.com');
        return `<a href="${escapeHtml(target)}"${linkTitle ? ` title="${escapeHtml(linkTitle)}"` : ''}${external ? ' rel="noopener"' : ''}>${text}</a>`;
      },
      image({ href, text }) {
        const resolved = posix.normalize(posix.join('docs', href));
        const src = resolved.startsWith('docs/assets/') ? `/${resolved}` : rewriteHref(href).replace('/blob/', '/raw/');
        return `<img src="${escapeHtml(src)}" alt="${escapeHtml(text)}" loading="lazy">`;
      },
      // A paragraph that starts with an image is a figure; the text after the image is its caption.
      paragraph({ tokens }) {
        if (tokens[0]?.type !== 'image') return false;
        const caption = this.parser.parseInline(tokens.slice(1)).trim();
        return `<figure>${this.parser.parseInline(tokens.slice(0, 1))}${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>\n`;
      },
      table(token) {
        const cell = (c, tag) => `<${tag}${c.align ? ` style="text-align:${c.align}"` : ''}>${this.parser.parseInline(c.tokens)}</${tag}>`;
        const head = `<tr>${token.header.map(c => cell(c, 'th')).join('')}</tr>`;
        const rows = token.rows.map(r => `<tr>${r.map(c => cell(c, 'td')).join('')}</tr>`).join('\n');
        return `<div class="table"><table><thead>${head}</thead><tbody>${rows}</tbody></table></div>\n`;
      },
    },
  });

  // Search entries: one per h2/h3 section, plain text.
  const tokens = marked.lexer(source);
  let current = { heading: '', id: '', text: [] };
  const sectionSlug = slugger();
  for (const token of tokens) {
    if (token.type === 'heading' && token.depth >= 2 && token.depth <= 3) {
      sections.push(current);
      current = { heading: token.text, id: sectionSlug(token.text), text: [] };
    } else if (token.type === 'heading') {
      sectionSlug(token.text);
    } else if (token.type !== 'code' && token.raw) {
      current.text.push(token.raw);
    }
  }
  sections.push(current);
  const body = marked.parser(tokens);
  return { title, body, headings, sections };
}

const rendered = new Map(pages.map(p => [p.file, render(p)]));

function navHtml(currentPage) {
  const items = nav.map(section => {
    const links = section.pages.map(p => {
      const isCurrent = p === currentPage;
      const toc = isCurrent && rendered.get(p.file).headings.length > 1
        ? `<ul class="toc">${rendered.get(p.file).headings.map(h => `<li><a href="#${h.id}">${escapeHtml(h.text)}</a></li>`).join('')}</ul>`
        : '';
      return `<li><a href="${p.slug}"${isCurrent ? ' aria-current="page"' : ''}>${escapeHtml(p.title)}</a>${toc}</li>`;
    }).join('');
    return `<h2>${escapeHtml(section.title)}</h2><ul>${links}</ul>`;
  }).join('\n');
  return `<details class="side" open>
<summary>Contents</summary>
<form class="search" role="search">
<label for="q" class="visually-hidden">Search the docs</label>
<input id="q" type="search" placeholder="Search the docs" autocomplete="off" hidden>
</form>
<ol class="results" hidden></ol>
<nav aria-label="Documentation">
<p class="home"><a href="./"${currentPage.slug === '' ? ' aria-current="page"' : ''}>Overview</a></p>
${items}
</nav>
</details>`;
}

function plainText(markdown) {
  return markdown
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_|#>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

mkdirSync(out, { recursive: true });
const searchIndex = [];
pages.forEach((page, i) => {
  const { title, body, sections } = rendered.get(page.file);
  for (const s of sections) {
    const text = plainText(s.text.join(' '));
    if (!text && !s.heading) continue;
    searchIndex.push({ p: title, h: s.heading || title, u: (page.slug || './') + (s.id ? `#${s.id}` : ''), t: text.slice(0, 1500) });
  }
  const prev = pages[i - 1];
  const next = pages[i + 1];
  const pager = `<nav class="pager" aria-label="Pages">${prev ? `<a class="prev" href="${prev.slug || './'}"><span>Previous</span>${escapeHtml(prev.title)}</a>` : '<span></span>'}${next ? `<a class="next" href="${next.slug}"><span>Next</span>${escapeHtml(next.title)}</a>` : ''}</nav>`;
  const pageTitle = page.slug ? `${title}: Starchoir docs` : 'Starchoir documentation';
  const canonical = `https://starchoir.com/docs/${page.slug}`;
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(pageTitle)}</title>
<meta name="theme-color" content="#f5f5f7">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="canonical" href="${canonical}">
<link rel="preload" href="/fonts/inter.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/docs/docs.css">
<script src="/docs/search.js" defer></script>
</head>
<body>
<header class="top">
  <a class="brand" href="/"><img src="/icon.svg" alt="" width="30" height="30">Starchoir</a>
  <nav aria-label="Site">
    <a href="/docs/" aria-current="true">Docs</a>
    <a href="https://github.com/starsong-consulting/starchoir">GitHub</a>
  </nav>
</header>
<div class="docs grid">
${navHtml(page)}
<main>
<article>
<h1>${escapeHtml(title)}</h1>
${body}
</article>
<p class="source"><a href="${GITHUB}docs/${page.file}">View this page on GitHub</a></p>
${pager}
</main>
</div>
<footer class="foot grid">
  <p class="brand">Starchoir</p>
  <ul>
    <li><a href="https://github.com/starsong-consulting/starchoir">Source</a></li>
    <li><a href="https://github.com/starsong-consulting/starchoir/blob/main/CHANGELOG.md">Changelog</a></li>
    <li><a href="https://www.npmjs.com/package/@starsong/starchoir">npm</a></li>
    <li><a href="https://github.com/starsong-consulting/starchoir/blob/main/LICENSE">AGPL-3.0-or-later</a></li>
  </ul>
</footer>
</body>
</html>
`;
  writeFileSync(join(out, page.slug ? `${page.slug}.html` : 'index.html'), html);
});
writeFileSync(join(out, 'search.json'), JSON.stringify(searchIndex));
if (existsSync(join(docsDir, 'assets', 'screens'))) cpSync(join(docsDir, 'assets', 'screens'), join(out, 'assets', 'screens'), { recursive: true });
copyFileSync(join(here, 'docs.css'), join(out, 'docs.css'));
copyFileSync(join(here, 'search.js'), join(out, 'search.js'));
console.log(`docs: ${pages.length} pages written to ${out}`);

import { describe, expect, it } from 'vitest';

const html5 = require('./html.js');
const worker = require('../workers/crawler.worker.js');

const PAGE = `<html><head><title> Shop &amp; Co </title><meta property="og:title" content="OG title"></head><body>
<header><a href="/home">Home</a></header><nav>menu <a href="/menu">m</a></nav><script>x()</script>
<h1>Hello <b>World</b>, welcome to our shop</h1><p>One   two three four five six seven</p>
<ul><li>short</li><li>a list item that is long enough</li></ul>
<div aria-hidden="true"><p>hidden paragraph that is long enough</p></div>
<form action="/s" method="post"><input name="q"><select id="s"></select><textarea name="t"></textarea><input type="submit"></form>
<a href="/x">x</a><a href="https://e.com/y?z=1#h">y</a><a>no href</a>
<blockquote>a quotation that is long enough to keep</blockquote></body></html>`;

describe('html helpers', () => {
  it('reads titles, links and forms like the old cheerio code', () => {
    const doc = html5.parseHtml(PAGE);
    expect(html5.titleText(doc)).toBe('Shop & Co');
    expect(html5.pageTitle(doc)).toBe('OG title');
    expect(html5.linkHrefs(doc)).toEqual([
      '/home',
      '/menu',
      '/x',
      'https://e.com/y?z=1#h',
    ]);
    expect(html5.formsOf(doc)).toEqual([
      { action: '/s', method: 'post', fields: ['q', 's', 't'] },
    ]);
  });

  it('strips noise before collecting text blocks and links', () => {
    const doc = html5.parseHtml(PAGE);
    html5.stripNoise(doc);
    expect(html5.textBlocks(doc)).toEqual([
      'Hello World, welcome to our shop',
      'One two three four five six seven',
      'a list item that is long enough',
      'a quotation that is long enough to keep',
    ]);
    // Menu, header and form content is gone, as with cheerio's .remove().
    expect(html5.linkHrefs(doc)).toEqual(['/x', 'https://e.com/y?z=1#h']);
    expect(html5.formsOf(doc)).toEqual([]);
  });

  it('falls back to <title>, then to an empty string', () => {
    expect(html5.pageTitle(html5.parseHtml('<title>T</title>'))).toBe('T');
    expect(html5.pageTitle(html5.parseHtml('<p>x</p>'))).toBe('');
  });

  it('handles very deeply nested pages without overflowing the stack', () => {
    const depth = 100_000;
    const html = `<title>Deep</title>${'<b>'.repeat(depth)}<p>${'word '.repeat(10)}</p>${'</b>'.repeat(depth)}`;
    const doc = html5.parseHtml(html);
    expect(html5.titleText(doc)).toBe('Deep');
    expect(html5.textBlocks(doc)).toEqual(['word '.repeat(10).trim()]);
  });

  it('survives the parse5 surrogate-pair crash input', () => {
    expect(() => html5.parseHtml('<p>\uDC00\uDC00</p>')).not.toThrow();
  });
});

describe('crawler worker extraction', () => {
  it('keeps the same title, text and same-origin links', () => {
    const doc = html5.parseHtml(PAGE);
    expect(worker.extractText(doc)).toContain('One two three four five six');
    expect(
      worker.extractInternalLinks(doc, 'https://shop.example.com/page'),
    ).toEqual(['https://shop.example.com/x']);
  });
});

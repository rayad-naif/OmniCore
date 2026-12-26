'use strict';
/**
 * Small HTML helpers for the crawlers, built on parse5.
 *
 * Every walk uses an explicit stack instead of recursion, so a deeply nested
 * page from an untrusted site cannot overflow the call stack or make the
 * walk quadratic.
 */
const { parse } = require('parse5');

/** Tags (and attributes) whose content is never readable page text. */
const NOISE_TAGS = new Set([
  'script',
  'style',
  'nav',
  'footer',
  'header',
  'aside',
  'form',
  'noscript',
  'iframe',
]);
const TEXT_TAGS = new Set(['p', 'li', 'h1', 'h2', 'h3', 'h4', 'blockquote']);

/** Parses an HTML string into a parse5 document. */
function parseHtml(html) {
  return parse(String(html ?? ''));
}

function isElement(node) {
  return Boolean(node && node.tagName);
}

/** The value of an attribute, or undefined when it is missing. */
function attr(node, name) {
  const a = node?.attrs?.find((x) => x.name === name);
  return a ? a.value : undefined;
}

/** Every element under `root` (in document order) for which `match` is true. */
function findAll(root, match) {
  const found = [];
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (node !== root && isElement(node) && match(node)) found.push(node);
    const kids = node.childNodes;
    if (kids) for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return found;
}

/** The concatenated text of a node and everything under it. */
function textOf(root) {
  let out = '';
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (node.nodeName === '#text') out += node.value;
    const kids = node.childNodes;
    if (kids) for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return out;
}

/** Detaches every element for which `match` is true. */
function removeAll(root, match) {
  for (const node of findAll(root, match)) {
    const siblings = node.parentNode?.childNodes;
    const i = siblings ? siblings.indexOf(node) : -1;
    if (i >= 0) siblings.splice(i, 1);
  }
}

/** Removes scripts, navigation, forms and other parts that are not content. */
function stripNoise(doc) {
  removeAll(
    doc,
    (n) => NOISE_TAGS.has(n.tagName) || attr(n, 'aria-hidden') === 'true',
  );
}

/**
 * Readable text blocks (paragraphs, list items, headings, quotes) longer
 * than `minLength` characters, with whitespace collapsed.
 */
function textBlocks(doc, minLength = 20) {
  const parts = [];
  for (const el of findAll(doc, (n) => TEXT_TAGS.has(n.tagName))) {
    const t = textOf(el).replace(/\s+/g, ' ').trim();
    if (t.length > minLength) parts.push(t);
  }
  return parts;
}

/** The first `<title>` element's text, trimmed. */
function titleText(doc) {
  const [t] = findAll(doc, (n) => n.tagName === 'title');
  return t ? textOf(t).trim() : '';
}

/** The page's og:title, else its `<title>`, else ''. */
function pageTitle(doc) {
  const [og] = findAll(
    doc,
    (n) => n.tagName === 'meta' && attr(n, 'property') === 'og:title',
  );
  return attr(og, 'content') || titleText(doc);
}

/** Every `href` of an `<a>` element, as written. */
function linkHrefs(doc) {
  return findAll(doc, (n) => n.tagName === 'a' && attr(n, 'href') != null).map(
    (a) => attr(a, 'href'),
  );
}

/** Forms with their action, method and field names (name, else id). */
function formsOf(doc) {
  return findAll(doc, (n) => n.tagName === 'form').map((form) => ({
    action: attr(form, 'action'),
    method: attr(form, 'method'),
    fields: findAll(form, (n) =>
      ['input', 'select', 'textarea'].includes(n.tagName),
    )
      .map((f) => attr(f, 'name') || attr(f, 'id'))
      .filter(Boolean),
  }));
}

module.exports = {
  parseHtml,
  attr,
  findAll,
  textOf,
  removeAll,
  stripNoise,
  textBlocks,
  titleText,
  pageTitle,
  linkHrefs,
  formsOf,
};

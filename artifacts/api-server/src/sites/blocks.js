'use strict';

/**
 * sites/blocks.js — page blocks: what each one holds, how it's cleaned, and
 * how it renders to HTML. Everything a visitor sees is escaped; links and
 * images are limited to safe schemes; videos to YouTube / Vimeo / Loom / files.
 *
 * Field types: text, textarea, url, link, image, select, items (with `fields`), formfields.
 */

const { videoEmbed } = require('../communities/util');

const BLOCKS = {
  header: {
    label: 'Header & menu',
    fields: [
      { key: 'logo_text', label: 'Logo text', type: 'text' },
      { key: 'logo_image', label: 'Logo image URL', type: 'image' },
      { key: 'button_text', label: 'Button text', type: 'text' },
      { key: 'button_link', label: 'Button link', type: 'link' },
    ],
  },
  hero: {
    label: 'Hero',
    fields: [
      { key: 'heading', label: 'Heading', type: 'text' },
      { key: 'subheading', label: 'Subheading', type: 'textarea' },
      { key: 'button_text', label: 'Button text', type: 'text' },
      { key: 'button_link', label: 'Button link', type: 'link' },
      { key: 'image', label: 'Image URL', type: 'image' },
      {
        key: 'align',
        label: 'Layout',
        type: 'select',
        options: [
          ['center', 'Centred'],
          ['left', 'Text left, image right'],
        ],
      },
    ],
  },
  text: {
    label: 'Text',
    fields: [
      { key: 'heading', label: 'Heading', type: 'text' },
      { key: 'body', label: 'Text', type: 'textarea' },
    ],
  },
  image: {
    label: 'Image',
    fields: [
      { key: 'url', label: 'Image URL', type: 'image' },
      { key: 'alt', label: 'Description (for screen readers)', type: 'text' },
      { key: 'caption', label: 'Caption', type: 'text' },
    ],
  },
  features: {
    label: 'Features',
    fields: [
      { key: 'heading', label: 'Heading', type: 'text' },
      {
        key: 'items',
        label: 'Features',
        type: 'items',
        fields: [
          { key: 'title', label: 'Title', type: 'text' },
          { key: 'text', label: 'Text', type: 'textarea' },
        ],
      },
    ],
  },
  testimonials: {
    label: 'Testimonials',
    fields: [
      { key: 'heading', label: 'Heading', type: 'text' },
      {
        key: 'items',
        label: 'Testimonials',
        type: 'items',
        fields: [
          { key: 'quote', label: 'Quote', type: 'textarea' },
          { key: 'name', label: 'Name', type: 'text' },
        ],
      },
    ],
  },
  pricing: {
    label: 'Pricing',
    fields: [
      { key: 'heading', label: 'Heading', type: 'text' },
      {
        key: 'items',
        label: 'Plans',
        type: 'items',
        fields: [
          { key: 'name', label: 'Name', type: 'text' },
          { key: 'price', label: 'Price', type: 'text' },
          {
            key: 'features',
            label: 'Features (one per line)',
            type: 'textarea',
          },
          { key: 'button_text', label: 'Button text', type: 'text' },
          { key: 'button_link', label: 'Button link', type: 'link' },
        ],
      },
    ],
  },
  faq: {
    label: 'FAQ',
    fields: [
      { key: 'heading', label: 'Heading', type: 'text' },
      {
        key: 'items',
        label: 'Questions',
        type: 'items',
        fields: [
          { key: 'q', label: 'Question', type: 'text' },
          { key: 'a', label: 'Answer', type: 'textarea' },
        ],
      },
    ],
  },
  video: {
    label: 'Video',
    fields: [
      { key: 'heading', label: 'Heading', type: 'text' },
      { key: 'url', label: 'YouTube, Vimeo, Loom or .mp4 link', type: 'url' },
    ],
  },
  cta: {
    label: 'Call to action',
    fields: [
      { key: 'heading', label: 'Heading', type: 'text' },
      { key: 'text', label: 'Text', type: 'textarea' },
      { key: 'button_text', label: 'Button text', type: 'text' },
      { key: 'button_link', label: 'Button link', type: 'link' },
    ],
  },
  form: {
    label: 'Form',
    fields: [
      { key: 'heading', label: 'Heading', type: 'text' },
      { key: 'text', label: 'Text above the form', type: 'textarea' },
      { key: 'form_name', label: 'Form name (for workflows)', type: 'text' },
      { key: 'fields', label: 'Fields', type: 'formfields' },
      { key: 'button_text', label: 'Button text', type: 'text' },
      { key: 'tag', label: 'Tag new contacts with', type: 'text' },
      {
        key: 'after',
        label: 'After submitting',
        type: 'select',
        options: [
          ['next', 'Go to the next page'],
          ['message', 'Show a thank-you message'],
        ],
      },
      { key: 'success', label: 'Thank-you message', type: 'textarea' },
    ],
  },
  booking: {
    label: 'Booking button',
    fields: [
      { key: 'heading', label: 'Heading', type: 'text' },
      { key: 'text', label: 'Text', type: 'textarea' },
      {
        key: 'calendar_slug',
        label: 'Booking page link name (from Calendars)',
        type: 'text',
      },
      { key: 'button_text', label: 'Button text', type: 'text' },
    ],
  },
  spacer: {
    label: 'Spacer',
    fields: [
      {
        key: 'size',
        label: 'Size',
        type: 'select',
        options: [
          ['sm', 'Small'],
          ['md', 'Medium'],
          ['lg', 'Large'],
        ],
      },
    ],
  },
  footer: {
    label: 'Footer',
    fields: [{ key: 'text', label: 'Text', type: 'textarea' }],
  },
};

const FORM_FIELDS = ['name', 'email', 'phone', 'company', 'message'];
const FORM_FIELD_LABEL = {
  name: 'Your name',
  email: 'Email',
  phone: 'Phone',
  company: 'Company',
  message: 'Message',
};

// ── Cleaning ─────────────────────────────────────────────────────────────────
const text = (v, max) =>
  String(v ?? '')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, max);

/** https images, or files uploaded to this app. */
function safeImage(v) {
  const s = text(v, 1000);
  if (/^https:\/\/[^\s"'<>]+$/i.test(s) || /^\/uploads\/[\w.\-/]+$/.test(s))
    return s;
  return '';
}

/** Button links: next funnel step, a page on this site, https, mailto, tel or an anchor. */
function safeLink(v) {
  const s = text(v, 1000);
  if (s === '#next') return s;
  if (/^#[\w-]{1,60}$/.test(s)) return s;
  if (/^\/[\w\-/]*$/.test(s)) return s;
  if (/^https:\/\/[^\s"'<>]+$/i.test(s)) return s;
  if (/^mailto:[^\s"'<>@]+@[^\s"'<>]+$/i.test(s)) return s;
  if (/^tel:\+?[\d\s()-]{5,20}$/i.test(s)) return s;
  return '';
}

function cleanValue(f, v) {
  switch (f.type) {
    case 'text':
      return text(v, 200);
    case 'textarea':
      return text(v, 5000);
    case 'url':
      return /^https:\/\/[^\s"'<>]+$/i.test(text(v, 1000)) ? text(v, 1000) : '';
    case 'image':
      return safeImage(v);
    case 'link':
      return safeLink(v);
    case 'select':
      return f.options.some(([k]) => k === v) ? v : f.options[0][0];
    case 'formfields': {
      const list = (Array.isArray(v) ? v : []).filter((x) =>
        FORM_FIELDS.includes(x),
      );
      const out = [...new Set(list)];
      if (!out.includes('email') && !out.includes('phone'))
        out.unshift('email');
      return out;
    }
    case 'items':
      return (Array.isArray(v) ? v : [])
        .slice(0, 24)
        .map((item) =>
          Object.fromEntries(
            f.fields.map((sf) => [sf.key, cleanValue(sf, item?.[sf.key])]),
          ),
        );
    default:
      return '';
  }
}

function cleanBlock(b) {
  const def = BLOCKS[b?.type];
  if (!def) return null;
  const id = /^[\w-]{1,40}$/.test(String(b.id || ''))
    ? b.id
    : Math.random().toString(36).slice(2, 10);
  return {
    id,
    type: b.type,
    data: Object.fromEntries(
      def.fields.map((f) => [f.key, cleanValue(f, b.data?.[f.key])]),
    ),
  };
}

function cleanBlocks(list) {
  return (Array.isArray(list) ? list : [])
    .slice(0, 60)
    .map(cleanBlock)
    .filter(Boolean);
}

// ── Rendering ────────────────────────────────────────────────────────────────
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  );
const paras = (s) =>
  String(s || '')
    .split(/\n{2,}/)
    .filter((p) => p.trim())
    .map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`)
    .join('');

/** Resolves a button link for this page (#next → the next funnel step). */
function href(link, ctx) {
  if (!link) return '';
  if (link === '#next') return ctx.nextUrl || '#';
  if (
    link.startsWith('/') &&
    !link.startsWith('/s/') &&
    !link.startsWith('/book/') &&
    !link.startsWith('/pay/') &&
    !link.startsWith('/uploads/')
  )
    return `${ctx.base}${link === '/' ? '' : link}`;
  return link;
}

function button(textValue, link, ctx, cls = 'btn') {
  if (!textValue) return '';
  const h = href(link, ctx);
  const ext = /^https:/i.test(h) ? ' rel="noopener" target="_blank"' : '';
  return `<a class="${cls}" href="${esc(h || '#')}"${ext}>${esc(textValue)}</a>`;
}

const RENDER = {
  header: (d, ctx) => {
    const links = ctx.nav
      .map(
        (p) =>
          `<a href="${esc(p.url)}"${p.current ? ' aria-current="page"' : ''}>${esc(p.title)}</a>`,
      )
      .join('');
    const logo = d.logo_image
      ? `<img src="${esc(d.logo_image)}" alt="${esc(d.logo_text || ctx.siteName)}" class="logo-img">`
      : `<span class="logo">${esc(d.logo_text || ctx.siteName)}</span>`;
    return `<header class="site-header"><div class="wrap row"><a class="brand" href="${esc(ctx.base || '/')}">${logo}</a>${ctx.kind === 'website' && links ? `<nav class="nav">${links}</nav>` : '<span></span>'}${button(d.button_text, d.button_link, ctx, 'btn small')}</div></header>`;
  },
  hero: (d, ctx) => {
    const img = d.image
      ? `<img class="hero-img" src="${esc(d.image)}" alt="">`
      : '';
    const content = `<div class="hero-copy"><h1>${esc(d.heading)}</h1>${d.subheading ? `<p class="lead">${esc(d.subheading)}</p>` : ''}${button(d.button_text, d.button_link, ctx, 'btn big')}</div>`;
    return `<section class="hero ${d.align === 'left' ? 'hero-split' : 'hero-center'}"><div class="wrap">${content}${img}</div></section>`;
  },
  text: (d) =>
    `<section class="block"><div class="wrap narrow">${d.heading ? `<h2>${esc(d.heading)}</h2>` : ''}${paras(d.body)}</div></section>`,
  image: (d) =>
    d.url
      ? `<section class="block"><div class="wrap"><figure><img src="${esc(d.url)}" alt="${esc(d.alt)}">${d.caption ? `<figcaption>${esc(d.caption)}</figcaption>` : ''}</figure></div></section>`
      : '',
  features: (d) =>
    `<section class="block"><div class="wrap">${d.heading ? `<h2 class="center">${esc(d.heading)}</h2>` : ''}<div class="grid">${d.items.map((i) => `<div class="card"><h3>${esc(i.title)}</h3>${paras(i.text)}</div>`).join('')}</div></div></section>`,
  testimonials: (d) =>
    `<section class="block alt"><div class="wrap">${d.heading ? `<h2 class="center">${esc(d.heading)}</h2>` : ''}<div class="grid">${d.items.map((i) => `<blockquote class="card"><p>“${esc(i.quote)}”</p>${i.name ? `<cite>${esc(i.name)}</cite>` : ''}</blockquote>`).join('')}</div></div></section>`,
  pricing: (d, ctx) =>
    `<section class="block"><div class="wrap">${d.heading ? `<h2 class="center">${esc(d.heading)}</h2>` : ''}<div class="grid">${d.items
      .map(
        (i) =>
          `<div class="card price"><h3>${esc(i.name)}</h3><p class="amount">${esc(i.price)}</p><ul>${String(
            i.features || '',
          )
            .split('\n')
            .filter((x) => x.trim())
            .map((x) => `<li>${esc(x)}</li>`)
            .join('')}</ul>${button(i.button_text, i.button_link, ctx)}</div>`,
      )
      .join('')}</div></div></section>`,
  faq: (d) =>
    `<section class="block"><div class="wrap narrow">${d.heading ? `<h2 class="center">${esc(d.heading)}</h2>` : ''}${d.items.map((i) => `<details class="faq"><summary>${esc(i.q)}</summary>${paras(i.a)}</details>`).join('')}</div></section>`,
  video: (d) => {
    const v = videoEmbed(d.url);
    if (!v) return '';
    const media =
      v.kind === 'iframe'
        ? `<iframe src="${esc(v.src)}" title="${esc(d.heading || 'Video')}" allow="encrypted-media; picture-in-picture; fullscreen" loading="lazy"></iframe>`
        : `<video src="${esc(v.src)}" controls preload="metadata"></video>`;
    return `<section class="block"><div class="wrap narrow">${d.heading ? `<h2 class="center">${esc(d.heading)}</h2>` : ''}<div class="video">${media}</div></div></section>`;
  },
  cta: (d, ctx) =>
    `<section class="block cta"><div class="wrap narrow center">${d.heading ? `<h2>${esc(d.heading)}</h2>` : ''}${paras(d.text)}${button(d.button_text, d.button_link, ctx, 'btn big')}</div></section>`,
  form: (d, ctx) => {
    if (ctx.submitted && ctx.submitted === d.id)
      return `<section class="block" id="f-${esc(d.id)}"><div class="wrap narrow"><div class="card success">${paras(d.success || 'Thank you! We’ll be in touch soon.')}</div></div></section>`;
    const inputs = d.fields
      .map((f) => {
        const req =
          f === 'email' || (f === 'phone' && !d.fields.includes('email'))
            ? ' required'
            : '';
        const label = `<label for="${esc(d.id)}-${f}">${FORM_FIELD_LABEL[f]}${req ? '' : ' <span class="opt">(optional)</span>'}</label>`;
        if (f === 'message')
          return `${label}<textarea id="${esc(d.id)}-${f}" name="${f}" rows="4" maxlength="5000"></textarea>`;
        const type = f === 'email' ? 'email' : f === 'phone' ? 'tel' : 'text';
        const ac = {
          name: 'name',
          email: 'email',
          phone: 'tel',
          company: 'organization',
        }[f];
        return `${label}<input id="${esc(d.id)}-${f}" name="${f}" type="${type}" autocomplete="${ac}" maxlength="200"${req}>`;
      })
      .join('');
    return `<section class="block" id="f-${esc(d.id)}"><div class="wrap narrow"><div class="card form">${d.heading ? `<h2>${esc(d.heading)}</h2>` : ''}${paras(d.text)}${ctx.formError?.block === d.id ? `<p class="err" role="alert">${esc(ctx.formError.message)}</p>` : ''}<form method="post" action="${esc(ctx.submitUrl)}">${inputs}<input type="hidden" name="block" value="${esc(d.id)}"><div class="hp" aria-hidden="true"><label>Leave empty<input name="website" tabindex="-1" autocomplete="off"></label></div><button class="btn big" type="submit">${esc(d.button_text || 'Submit')}</button></form></div></div></section>`;
  },
  booking: (d) => {
    const slug = /^[a-z0-9-]{1,80}$/.test(d.calendar_slug || '')
      ? d.calendar_slug
      : '';
    return `<section class="block cta"><div class="wrap narrow center">${d.heading ? `<h2>${esc(d.heading)}</h2>` : ''}${paras(d.text)}${slug ? `<a class="btn big" href="/book/${esc(slug)}">${esc(d.button_text || 'Book a time')}</a>` : ''}</div></section>`;
  },
  spacer: (d) => `<div class="spacer-${esc(d.size || 'md')}"></div>`,
  footer: (d, ctx) =>
    `<footer class="site-footer"><div class="wrap">${paras(d.text || `© ${new Date().getFullYear()} ${ctx.siteName}`)}</div></footer>`,
};

function renderBlocks(blocks, ctx) {
  return (blocks || [])
    .map((b) =>
      RENDER[b.type] ? RENDER[b.type]({ ...b.data, id: b.id }, ctx) : '',
    )
    .join('\n');
}

module.exports = {
  BLOCKS,
  FORM_FIELDS,
  safeImage,
  safeLink,
  cleanBlock,
  cleanBlocks,
  renderBlocks,
  esc,
  href,
};

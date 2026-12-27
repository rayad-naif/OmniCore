import { describe, expect, it } from 'vitest';

const blocks = require('./blocks.js');
const svc = require('./service.js');

const ctx = {
  siteName: 'Atelier',
  kind: 'website',
  base: '/s/atelier',
  nav: [{ title: 'Home', url: '/s/atelier', current: true }],
  nextUrl: '/s/atelier/thanks',
  submitUrl: '/s/atelier',
};

describe('site blocks', () => {
  it('only keeps safe links and images', () => {
    expect(blocks.safeLink('#next')).toBe('#next');
    expect(blocks.safeLink('/about')).toBe('/about');
    expect(blocks.safeLink('https://x.co/a?b=1')).toBe('https://x.co/a?b=1');
    expect(blocks.safeLink('mailto:a@b.co')).toBe('mailto:a@b.co');
    expect(blocks.safeLink('tel:+92 300 1234567')).toBe('tel:+92 300 1234567');
    expect(blocks.safeLink('javascript:alert(1)')).toBe('');
    expect(blocks.safeLink('http://x.co')).toBe('');
    expect(blocks.safeLink('//evil.com')).toBe('');
    expect(blocks.safeImage('https://cdn.x/a.png')).toBe('https://cdn.x/a.png');
    expect(blocks.safeImage('/uploads/a.png')).toBe('/uploads/a.png');
    expect(blocks.safeImage('data:image/svg+xml,<svg onload=alert(1)>')).toBe(
      '',
    );
  });
  it('cleans blocks and drops unknown ones', () => {
    const out = blocks.cleanBlocks([
      {
        type: 'hero',
        data: { heading: 'Hi', align: 'weird', button_link: 'javascript:x' },
      },
      { type: 'script', data: {} },
      { type: 'form', data: { fields: ['name', 'evil'] } },
    ]);
    expect(out).toHaveLength(2);
    expect(out[0].data).toMatchObject({
      heading: 'Hi',
      align: 'center',
      button_link: '',
    });
    expect(out[1].data.fields).toEqual(['email', 'name']);
  });
  it('escapes everything a visitor sees', () => {
    const html = blocks.renderBlocks(
      blocks.cleanBlocks([
        {
          type: 'hero',
          data: {
            heading: '<script>alert(1)</script>',
            subheading: '"x" & y',
            button_text: 'Go',
            button_link: '#next',
          },
        },
        { type: 'text', data: { body: 'Line 1\nLine 2\n\n<b>Para</b>' } },
      ]),
      ctx,
    );
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&quot;x&quot; &amp; y');
    expect(html).toContain('href="/s/atelier/thanks"');
    expect(html).toContain(
      '<p>Line 1<br>Line 2</p><p>&lt;b&gt;Para&lt;/b&gt;</p>',
    );
  });
  it('renders forms with a honeypot, and the thank-you after submitting', () => {
    const [form] = blocks.cleanBlocks([
      {
        id: 'f1',
        type: 'form',
        data: {
          fields: ['name', 'email'],
          button_text: 'Send',
          success: 'Thanks <3',
        },
      },
    ]);
    const html = blocks.renderBlocks([form], ctx);
    expect(html).toContain('name="email" type="email"');
    expect(html).toContain('name="website"');
    expect(html).toContain('value="f1"');
    expect(blocks.renderBlocks([form], { ...ctx, submitted: 'f1' })).toContain(
      'Thanks &lt;3',
    );
    expect(
      blocks.renderBlocks([form], {
        ...ctx,
        formError: { block: 'f1', message: 'Bad <email>' },
      }),
    ).toContain('Bad &lt;email&gt;');
  });
  it('embeds only allowed videos', () => {
    expect(
      blocks.renderBlocks(
        blocks.cleanBlocks([
          { type: 'video', data: { url: 'https://youtu.be/dQw4w9WgXcQ' } },
        ]),
        ctx,
      ),
    ).toContain('youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(
      blocks.renderBlocks(
        blocks.cleanBlocks([
          { type: 'video', data: { url: 'https://evil.com/x' } },
        ]),
        ctx,
      ),
    ).toBe('');
  });
});

describe('site service helpers', () => {
  it('makes link names', () => {
    expect(svc.slugify('Atelier Bridal & Co!')).toBe('atelier-bridal-co');
    expect(svc.slugify('Café Noël')).toBe('cafe-noel');
    expect(svc.slugify('!!!')).toBe('site');
  });
  it('fills the site name into templates', () => {
    expect(
      svc.fill({ a: 'Hi {{name}}', b: ['{{name}}!'], c: 3 }, 'Atelier'),
    ).toEqual({ a: 'Hi Atelier', b: ['Atelier!'], c: 3 });
  });
  it('signs preview links that expire', () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
    const t = svc.previewToken('site-1');
    expect(svc.verifyPreview('site-1', t)).toBe(true);
    expect(svc.verifyPreview('site-2', t)).toBe(false);
    expect(
      svc.verifyPreview(
        'site-1',
        // Change the first signature character: the last one carries padding
        // bits, so changing it can still decode to the same signature.
        t.replace(/\../, (c: string) => (c === '.a' ? '.b' : '.a')),
      ),
    ).toBe(false);
    expect(
      svc.verifyPreview(
        'site-1',
        svc.previewToken('site-1', Date.now() - 3 * 3600_000),
      ),
    ).toBe(false);
  });
  it('exports CSV safely', () => {
    const csv = svc.toCsv([
      {
        created_at: new Date('2027-01-01T00:00:00Z'),
        form_name: 'Contact',
        page_title: 'Home',
        data: {
          name: '=HYPERLINK("x")',
          email: 'a@b.co',
          message: 'Hi, "there"\nok',
        },
      },
    ]);
    const [head, row] = csv.split('\n');
    expect(head).toBe(
      'created_at,form_name,page_title,name,email,phone,company,message',
    );
    expect(row).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain('"Hi, ""there""\nok"');
  });
  it('validates themes', () => {
    expect(
      svc.cleanTheme({ color: 'red', font: 'comic', mode: 'neon' }),
    ).toEqual({ color: '#b8892f', font: 'system', mode: 'light' });
    expect(
      svc.cleanTheme({ color: '#112233', font: 'serif', mode: 'dark' }),
    ).toEqual({ color: '#112233', font: 'serif', mode: 'dark' });
  });
});

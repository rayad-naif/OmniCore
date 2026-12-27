import { describe, expect, it } from 'vitest';

const u = require('./util.js');

describe('community levels', () => {
  it('maps points to levels with the next threshold', () => {
    expect(u.levelFor(0)).toEqual({ level: 1, next_at: 5, to_next: 5 });
    expect(u.levelFor(5).level).toBe(2);
    expect(u.levelFor(64)).toEqual({ level: 3, next_at: 65, to_next: 1 });
    expect(u.levelFor(40000)).toEqual({ level: 9, next_at: null, to_next: 0 });
  });
});

describe('lesson videos', () => {
  it('turns known links into privacy-friendly embeds', () => {
    expect(
      u.videoEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10'),
    ).toEqual({
      kind: 'iframe',
      src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    });
    expect(u.videoEmbed('https://youtu.be/dQw4w9WgXcQ').src).toBe(
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    );
    expect(u.videoEmbed('https://youtube.com/shorts/abcdefGHIJK').src).toBe(
      'https://www.youtube-nocookie.com/embed/abcdefGHIJK',
    );
    expect(u.videoEmbed('https://vimeo.com/76979871').src).toBe(
      'https://player.vimeo.com/video/76979871',
    );
    expect(
      u.videoEmbed('https://www.loom.com/share/0123456789abcdef').src,
    ).toBe('https://www.loom.com/embed/0123456789abcdef');
    expect(u.videoEmbed('https://cdn.example.com/lesson1.mp4')).toEqual({
      kind: 'video',
      src: 'https://cdn.example.com/lesson1.mp4',
    });
  });
  it('refuses anything else', () => {
    expect(
      u.videoEmbed('http://www.youtube.com/watch?v=dQw4w9WgXcQ'),
    ).toBeNull();
    expect(u.videoEmbed('https://evil.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(
      u.videoEmbed('https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ'),
    ).toBeNull();
    expect(u.videoEmbed('javascript:alert(1)')).toBeNull();
    expect(
      u.videoEmbed('https://www.youtube.com/watch?v="><script>'),
    ).toBeNull();
  });
});

describe('helpers', () => {
  it('slugifies, hashes tokens and trims text', () => {
    expect(u.slugify('Acme Academy — Pro!')).toBe('acme-academy-pro');
    expect(u.slugify('')).toBe('community');
    const t = u.newToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(u.hashToken(t)).toHaveLength(64);
    expect(u.hashToken(t)).not.toContain(t);
    expect(u.text('  a\r\nb  ', 10)).toBe('a\nb');
  });
});

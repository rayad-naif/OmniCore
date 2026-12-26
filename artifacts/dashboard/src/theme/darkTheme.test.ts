import { describe, expect, it } from 'vitest';

interface Gen {
  generate: () => string;
  isFresh: () => boolean;
}
const load = () =>
  import(
    /* @vite-ignore */ new URL(
      '../../scripts/gen-dark-theme.mjs',
      import.meta.url,
    ).href
  ) as Promise<Gen>;

describe('dark theme overrides', () => {
  it('are up to date with the colour classes used in the source (run: node scripts/gen-dark-theme.mjs)', async () => {
    expect((await load()).isFresh()).toBe(true);
  });

  it('keeps text-white and maps surfaces and tints', async () => {
    const css = (await load()).generate();
    expect(css).toContain(
      '.dark .bg-white{background-color:var(--oc-surface)}',
    );
    expect(css).not.toMatch(/\.dark \.text-white\{/);
    expect(css).toMatch(
      /\.dark \.bg-red-50\{background-color:rgb\(239 68 68 \/ 0\.1\)\}/,
    );
  });
});

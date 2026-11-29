import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BlogPage, ReleasePage } from '../pages/Marketing/BlogPage';
import { CURRENT_VERSION, RELEASES, releasePath } from '../pages/Marketing/releases';
import { seoFor } from '../seo/pages';
import { BRAND } from '../config/brand';

describe('Release notes blog', () => {
  it('keeps releases newest first with unique versions, and the newest is the current version', () => {
    const versions = RELEASES.map((r) => r.version);
    expect(new Set(versions).size).toBe(versions.length);
    const dates = RELEASES.map((r) => r.date);
    expect([...dates].sort().reverse()).toEqual(dates);
    expect(CURRENT_VERSION).toBe(RELEASES[0].version);
    for (const r of RELEASES) {
      expect(r.version, r.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(r.added.length, r.version).toBeGreaterThan(0);
    }
  });

  it('gives the index and every release a page with its own SEO data', () => {
    expect(seoFor('/blog')?.jsonLd?.some((ld) => JSON.stringify(ld).includes('"Blog"'))).toBe(true);
    for (const r of RELEASES) {
      const meta = seoFor(releasePath(r));
      expect(meta, r.version).toBeDefined();
      expect(JSON.stringify(meta!.jsonLd)).toContain('"BlogPosting"');
    }
  });

  it('lists every version on the blog page and links each post to its neighbours', () => {
    const index = render(<MemoryRouter><BlogPage /></MemoryRouter>);
    for (const r of RELEASES) expect(screen.getByText(r.title)).toBeInTheDocument();
    index.unmount();

    const middle = RELEASES[1];
    render(<MemoryRouter><ReleasePage path={releasePath(middle)} /></MemoryRouter>);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(`${BRAND.name} ${middle.version}: ${middle.title}`);
    expect(screen.getByRole('link', { name: new RegExp(RELEASES[0].title) })).toHaveAttribute('href', releasePath(RELEASES[0]));
    expect(screen.getByRole('link', { name: new RegExp(RELEASES[2].title) })).toHaveAttribute('href', releasePath(RELEASES[2]));
  });
});

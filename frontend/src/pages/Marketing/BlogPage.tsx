import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { BRAND } from '../../config/brand';
import { MarketingFooter, MarketingHeader } from './MarketingChrome';
import { NotFoundPage } from '../NotFound/NotFoundPage';
import { BLOG_PATH, CURRENT_VERSION, RELEASES, releaseAt, releasePath, type Release, type ReleaseItem } from './releases';

/** "30 November 2026" (in UTC, so the prerender and the browser agree). */
function formatDate(date: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="landing" lang="en">
      <a href="#main" className="skip-link">Skip to content</a>
      <MarketingHeader />
      <main id="main">{children}</main>
      <MarketingFooter />
    </div>
  );
}

function VersionTag({ release }: { release: Release }) {
  return (
    <span className="mk-release-tag">
      v{release.version}
      {release.version === CURRENT_VERSION && <span className="mk-release-latest">Latest</span>}
    </span>
  );
}

function ItemGroup({ heading, items }: { heading: string; items?: ReleaseItem[] }) {
  if (!items?.length) return null;
  return (
    <section className="mk-section">
      <h2 className="mk-h2">{heading}</h2>
      <ul className="mk-release-items">
        {items.map((item) => (
          <li key={item.title}>
            <h3>{item.title}</h3>
            <p>{item.text}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ReleaseCard({ release }: { release: Release }) {
  return (
    <Link to={releasePath(release)}>
      <span className="mk-release-meta"><VersionTag release={release} /> <time dateTime={release.date}>{formatDate(release.date)}</time></span>
      <strong>{release.title}</strong>
      <span>{release.description}</span>
    </Link>
  );
}

/** One version's release notes (/blog/v1-0-0). */
export function ReleasePage({ path }: { path: string }) {
  const release = releaseAt(path);
  if (!release) return <NotFoundPage />;
  const index = RELEASES.indexOf(release);
  const newer = RELEASES[index - 1];
  const older = RELEASES[index + 1];

  return (
    <Shell>
      <article>
        <header className="mk-hero">
          <div className="sx-wrap mk-narrow">
            <nav className="mk-crumbs" aria-label="Breadcrumb">
              <Link to="/">Home</Link> <span aria-hidden="true">/</span> <Link to={BLOG_PATH}>Blog</Link>
            </nav>
            <p className="sx-kicker"><VersionTag release={release} /></p>
            <h1 className="mk-h1">{BRAND.name} {release.version}: {release.title}</h1>
            <p className="mk-intro">{release.intro}</p>
            <div className="mk-hero-actions">
              <Link to="/register" className="sx-btn sx-btn-accent sx-btn-lg">Try it free <ArrowRight size={18} aria-hidden="true" /></Link>
              <span className="mk-updated">Released <time dateTime={release.date}>{formatDate(release.date)}</time></span>
            </div>
          </div>
        </header>

        <div className="sx-wrap mk-narrow mk-body">
          <ItemGroup heading="New" items={release.added} />
          <ItemGroup heading="Improved" items={release.improved} />
          <ItemGroup heading="Fixed" items={release.fixed} />

          {(newer || older) && (
            <nav className="mk-section" aria-labelledby="more-releases">
              <h2 id="more-releases" className="mk-h2">More releases</h2>
              <ul className="mk-cards">
                {newer && <li><ReleaseCard release={newer} /></li>}
                {older && <li><ReleaseCard release={older} /></li>}
              </ul>
              <p className="mk-p"><Link to={BLOG_PATH}>See every version</Link></p>
            </nav>
          )}
        </div>
      </article>
    </Shell>
  );
}

/** Every release, newest first (/blog). */
export function BlogPage() {
  return (
    <Shell>
      <header className="mk-hero">
        <div className="sx-wrap mk-narrow">
          <p className="sx-kicker">Blog · What’s new</p>
          <h1 className="mk-h1">What’s new in {BRAND.name}</h1>
          <p className="mk-intro">Release notes for every version of {BRAND.name}: new features, improvements and fixes, newest first. The current version is {CURRENT_VERSION}.</p>
        </div>
      </header>
      <div className="sx-wrap mk-narrow mk-body">
        <ol className="mk-cards mk-release-list">
          {RELEASES.map((release) => <li key={release.version}><ReleaseCard release={release} /></li>)}
        </ol>
      </div>
    </Shell>
  );
}

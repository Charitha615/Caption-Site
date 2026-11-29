/**
 * SEO data for every public URL: title, description, language versions and structured data.
 * Used by the browser (useSeo), the prerender step and the sitemap.
 */
import { BRAND } from '../config/brand';
import { PRICING_CURRENCY, PRO_PRICES } from '../config/pricing';
import { CONTENT_PAGES, guidesLabel, guidesOf, guidesPath, homePath, otherLanguagePath, type ContentPageData, type Lang } from '../pages/Marketing/content';
import { LANDING_FAQ } from '../pages/Landing/landingFaq';
import { BLOG_PATH, CURRENT_VERSION, RELEASES, releasePath, type Release } from '../pages/Marketing/releases';
import { absoluteUrl, OG_IMAGE, SITE_URL, type SeoMeta } from './site';

const organization = {
  '@type': 'Organization',
  '@id': `${SITE_URL}/#organization`,
  name: BRAND.name,
  // The ways people write the name when they search for it.
  alternateName: [...new Set([BRAND.titleName, BRAND.logoText, 'SinSub', 'Sin Sub', 'Sinsub.cc'])],
  url: `${SITE_URL}/`,
  logo: `${SITE_URL}/apple-touch-icon.png`,
  email: BRAND.supportEmail,
  sameAs: BRAND.social.map((s) => s.url),
  areaServed: 'LK',
};

const website = {
  '@type': 'WebSite',
  '@id': `${SITE_URL}/#website`,
  name: BRAND.name,
  alternateName: [BRAND.titleName, 'Sin Sub', 'Sinhala subtitle generator'],
  url: `${SITE_URL}/`,
  inLanguage: ['en', 'si'],
  publisher: { '@id': `${SITE_URL}/#organization` },
};

const app = {
  '@type': 'WebApplication',
  name: BRAND.name,
  url: `${SITE_URL}/`,
  image: OG_IMAGE,
  applicationCategory: 'MultimediaApplication',
  operatingSystem: 'Any (web browser)',
  inLanguage: ['si', 'en'],
  description: 'Automatic Sinhala and English video captions with word-level timing, caption styles, SRT/VTT export and an online video editor.',
  offers: [
    { '@type': 'Offer', name: 'Free', price: '0', priceCurrency: PRICING_CURRENCY, category: 'free' },
    { '@type': 'Offer', name: 'Pro (monthly)', price: String(PRO_PRICES.monthly), priceCurrency: PRICING_CURRENCY, category: 'subscription' },
    { '@type': 'Offer', name: 'Pro (yearly)', price: String(PRO_PRICES.yearly), priceCurrency: PRICING_CURRENCY, category: 'subscription' },
  ],
  publisher: { '@id': `${SITE_URL}/#organization` },
};

const faqLd = (faq: { q: string; a: string }[]) => ({
  '@type': 'FAQPage',
  mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
});

const breadcrumbs = (trail: { name: string; path: string }[]) => ({
  '@type': 'BreadcrumbList',
  itemListElement: trail.map((t, i) => ({ '@type': 'ListItem', position: i + 1, name: t.name, item: absoluteUrl(t.path) })),
});

const withContext = (items: object[]) => items.map((i) => ({ '@context': 'https://schema.org', ...i }));

/** hreflang links for a page that exists in both languages (English is the default). */
function alternatesFor(path: string, lang: Lang): SeoMeta['alternates'] {
  const other = otherLanguagePath(path);
  if (!other) return undefined;
  const en = lang === 'en' ? path : other;
  const si = lang === 'si' ? path : other;
  return [{ lang: 'en', path: en }, { lang: 'si', path: si }, { lang: 'x-default', path: en }];
}

function contentMeta(page: ContentPageData): SeoMeta {
  const trail = page.kind === 'guide'
    ? [{ name: BRAND.name, path: homePath(page.lang) }, { name: guidesLabel(page.lang), path: guidesPath(page.lang) }, { name: page.h1, path: page.path }]
    : [{ name: BRAND.name, path: homePath(page.lang) }, { name: page.linkLabel, path: page.path }];
  const ld: object[] = [];
  if (page.kind === 'home') ld.push(organization, website, app);
  if (page.kind === 'feature') ld.push(app);
  if (page.kind === 'guide') {
    ld.push({
      '@type': 'Article',
      headline: page.h1,
      description: page.description,
      inLanguage: page.lang,
      datePublished: page.updated,
      dateModified: page.updated,
      image: OG_IMAGE,
      mainEntityOfPage: absoluteUrl(page.path),
      author: { '@id': `${SITE_URL}/#organization` },
      publisher: { '@id': `${SITE_URL}/#organization` },
    });
    const steps = page.sections.flatMap((s) => s.blocks).find((b) => b.kind === 'steps');
    if (steps?.kind === 'steps') {
      ld.push({
        '@type': 'HowTo',
        name: page.h1,
        step: steps.items.map((s, i) => ({ '@type': 'HowToStep', position: i + 1, name: s.title, text: s.text })),
      });
    }
  }
  if (page.faq?.length) ld.push(faqLd(page.faq));
  if (page.kind !== 'home') ld.push(breadcrumbs(trail));
  return {
    title: page.title,
    fullTitle: page.kind === 'home',
    description: page.description,
    path: page.path,
    lang: page.lang,
    type: page.kind === 'guide' ? 'article' : 'website',
    alternates: alternatesFor(page.path, page.lang),
    jsonLd: withContext(ld),
  };
}

function guidesIndexMeta(lang: Lang, title: string, description: string): SeoMeta {
  const path = guidesPath(lang);
  return {
    title,
    description,
    path,
    lang,
    alternates: alternatesFor(path, lang),
    jsonLd: withContext([
      { '@type': 'CollectionPage', name: guidesLabel(lang), inLanguage: lang, hasPart: guidesOf(lang).map((g) => ({ '@type': 'Article', headline: g.h1, url: absoluteUrl(g.path) })) },
      breadcrumbs([{ name: BRAND.name, path: homePath(lang) }, { name: guidesLabel(lang), path }]),
    ]),
  };
}

function releaseMeta(release: Release): SeoMeta {
  const path = releasePath(release);
  const headline = `${BRAND.name} ${release.version}: ${release.title}`;
  return {
    title: `${BRAND.name} ${release.version} – ${release.title}`,
    description: release.description,
    path,
    lang: 'en',
    type: 'article',
    jsonLd: withContext([
      {
        '@type': 'BlogPosting',
        headline,
        description: release.description,
        inLanguage: 'en',
        datePublished: release.date,
        dateModified: release.date,
        image: OG_IMAGE,
        mainEntityOfPage: absoluteUrl(path),
        author: { '@id': `${SITE_URL}/#organization` },
        publisher: { '@id': `${SITE_URL}/#organization` },
      },
      breadcrumbs([{ name: BRAND.name, path: '/' }, { name: 'Blog', path: BLOG_PATH }, { name: `Version ${release.version}`, path }]),
    ]),
  };
}

/** Every public, indexable page. */
export const PUBLIC_PAGES: SeoMeta[] = [
  {
    title: `${BRAND.name} (${BRAND.titleName}) – Sinhala Subtitle & Caption Generator`,
    fullTitle: true,
    description: `${BRAND.name}: automatic Sinhala (සිංහල) and English captions and subtitles for videos. Word-by-word timing, styles, SRT/VTT/MP4 export. Free to start.`,
    path: '/',
    lang: 'en',
    alternates: alternatesFor('/', 'en'),
    jsonLd: withContext([organization, website, app, faqLd(LANDING_FAQ)]),
  },
  ...CONTENT_PAGES.map(contentMeta),
  guidesIndexMeta('en', 'Guides: Sinhala Subtitles, Captions and Video Editing',
    'Step-by-step guides for adding Sinhala subtitles to YouTube, making captions for TikTok and Reels, and creating SRT files.'),
  guidesIndexMeta('si', 'මාර්ගෝපදේශ: සිංහල Subtitles, Captions සහ Video Editing',
    'YouTube වලට සිංහල subtitles දාන හැටි, TikTok සහ Reels වලට captions හදන හැටි, SRT files හදන හැටි වගේ පියවරෙන් පියවර මාර්ගෝපදේශ.'),
  {
    title: 'Blog: What’s New in Every Version',
    description: `Release notes for every ${BRAND.name} version: new caption, video editor and AI features, improvements and fixes. Current version: ${CURRENT_VERSION}.`,
    path: BLOG_PATH,
    lang: 'en',
    jsonLd: withContext([
      {
        '@type': 'Blog',
        name: `${BRAND.name} blog`,
        url: absoluteUrl(BLOG_PATH),
        inLanguage: 'en',
        publisher: { '@id': `${SITE_URL}/#organization` },
        blogPost: RELEASES.map((r) => ({ '@type': 'BlogPosting', headline: `${BRAND.name} ${r.version}: ${r.title}`, datePublished: r.date, url: absoluteUrl(releasePath(r)) })),
      },
      breadcrumbs([{ name: BRAND.name, path: '/' }, { name: 'Blog', path: BLOG_PATH }]),
    ]),
  },
  ...RELEASES.map(releaseMeta),
  {
    title: 'Privacy Policy',
    description: `How ${BRAND.name} collects, uses and protects your account details, videos and captions, including Google sign-in.`,
    path: '/privacy',
    lang: 'en',
    jsonLd: withContext([breadcrumbs([{ name: BRAND.name, path: '/' }, { name: 'Privacy Policy', path: '/privacy' }])]),
  },
];

/** Pages that are public but kept out of search results. */
export const NOINDEX_PAGES: SeoMeta[] = [
  { title: 'Sign in', description: `Sign in to ${BRAND.name}.`, path: '/login', lang: 'en', noindex: true },
  { title: 'Create your free account', description: `Create a free ${BRAND.name} account.`, path: '/register', lang: 'en', noindex: true },
  { title: 'Forgot password', description: `Reset your ${BRAND.name} password.`, path: '/forgot-password', lang: 'en', noindex: true },
  { title: 'Set a new password', description: `Choose a new ${BRAND.name} password.`, path: '/reset-password', lang: 'en', noindex: true },
];

export const seoFor = (path: string): SeoMeta | undefined =>
  [...PUBLIC_PAGES, ...NOINDEX_PAGES].find((p) => p.path === (path.replace(/\/+$/, '') || '/'));

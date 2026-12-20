import React, { useEffect, useState } from 'react';
import { Link, Outlet } from 'react-router-dom';
import { useBrand } from '../../hooks/useBrand';
import { BrandLogo } from '../../components/BrandLogo/BrandLogo';
import { reviewService } from '../../services/reviewService';
import { TestimonialGlobe, type GlobeTestimonial } from '../../components/ui/TestimonialGlobe/TestimonialGlobe';
import './AuthLayout.css';

const YEAR = new Date().getFullYear();
/** Optional photo behind the panel (e.g. "/images/auth-wallpaper.jpg"); the CSS artwork is used without it. */
const WALLPAPER = (import.meta.env.VITE_AUTH_WALLPAPER ?? '').trim();

// Reviews carry no place, so each one gets a pin on an open part of the globe.
// No city is shown for them: the pin is decoration only.
const PIN_SPOTS: [number, number][] = [
  [-33.9, 18.4], [-23.5, -46.6], [-1.3, 36.8], [49.3, -123.1], [43.2, 76.9],
  [19.4, -99.1], [21.3, -157.8], [-12, -77], [-34.6, -58.4], [64.1, -21.9],
];

/** Approved reviews from real users, as globe pins. Empty until they arrive, or when there are none. */
function useReviews(): GlobeTestimonial[] {
  const [items, setItems] = useState<GlobeTestimonial[]>([]);
  useEffect(() => {
    let active = true;
    reviewService.listPublic()
      .then((list) => {
        if (!active) return;
        setItems(list.map((r, i) => {
          const [lat, lng] = PIN_SPOTS[i % PIN_SPOTS.length]!;
          return { id: r.uuid, quote: r.body, name: r.name ?? 'A creator', role: r.role ?? 'Creator', rating: r.rating, image: r.avatar_url, lat, lng };
        }));
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);
  return items;
}

/** Decorative wallpaper: drifting colour, grid and grain behind the globe. */
function Wallpaper() {
  return (
    <div className="auth-wall" aria-hidden="true" style={WALLPAPER ? ({ '--auth-wallpaper': `url("${WALLPAPER}")` } as React.CSSProperties) : undefined}>
      <div className={`auth-wall-base ${WALLPAPER ? 'has-photo' : ''}`} />
      <span className="auth-blob is-a" />
      <span className="auth-blob is-b" />
      <span className="auth-blob is-c" />
      <div className="auth-wall-grid" />
      <div className="auth-wall-grain" />
    </div>
  );
}

/** Creator reviews pinned on a spinning globe, beside the auth forms. Only the wallpaper shows without reviews. */
function ReviewsPanel() {
  const items = useReviews();

  return (
    <aside className="auth-reviews" aria-label="What creators say">
      <Wallpaper />
      {items.length > 0 && (
        <TestimonialGlobe
          className="auth-globe"
          items={items}
          eyebrow="What creators say"
          heading="Captions that sound like you, wherever you film."
          autoplay
          interval={6000}
          size={420}
        />
      )}
    </aside>
  );
}

export const AuthLayout: React.FC = () => {
  const brand = useBrand();

  return (
    <div className="auth-split">
      <section className="auth-split-form">
        <header className="auth-split-top">
          <Link to="/" className="auth-split-brand" aria-label={`${brand.name} home`}><BrandLogo /></Link>
        </header>
        <main className="auth-split-main">
          <div className="auth-split-inner">
            <Outlet />
          </div>
        </main>
        <footer className="auth-split-footer">© {YEAR} {brand.name} · {brand.tagline}</footer>
      </section>
      <ReviewsPanel />
    </div>
  );
};

export interface BrandConfig {
  name: string;
  shortName: string;
  /** Name in browser tabs and search-result titles, e.g. "සිංSub" (Sinhala + English). */
  titleName: string;
  /** Logo wordmark, e.g. "සිංසබ්". */
  logoText: string;
  domain: string;
  tagline: string;
  description: string;
  supportEmail: string;
  /** WhatsApp number of the team, in international form without "+" (backend BILLING_WHATSAPP). */
  supportWhatsApp: string;
  /** Official social media pages, shown in the site footer and in search engines' data. */
  social: Array<{ key: 'tiktok' | 'facebook'; label: string; handle: string; url: string }>;
  colors: {
    primary: string;
    accent: string;
    dark: string;
    background: string;
    lightPurple: string;
  };
  supportedLanguages: Array<{
    code: 'si' | 'en';
    name: string;
    native: string;
    flag: string;
  }>;
  version: string;
}

const env = import.meta.env;
const name = env.VITE_BRAND_NAME?.trim() || 'Sinsub';

/**
 * SINGLE SOURCE OF FRONTEND BRANDING.
 *
 * Rename the product (e.g. to "Sinsub") with VITE_BRAND_NAME; the logo is VITE_BRAND_LOGO_TEXT ("සිංසබ්") in frontend/.env —
 * every screen, the document title and index.html read from here. Pair it with
 * BRAND_NAME in backend/.env (used in API metadata and rendered files).
 */
export const BRAND: BrandConfig = {
  name,
  shortName: env.VITE_BRAND_SHORT_NAME?.trim() || name,
  titleName: env.VITE_BRAND_TITLE_NAME?.trim() || 'සිංSub',
  logoText: env.VITE_BRAND_LOGO_TEXT?.trim() || 'සිංසබ්',
  domain: env.VITE_BRAND_DOMAIN?.trim() || 'sinsub.cc',
  tagline: env.VITE_BRAND_TAGLINE?.trim() || 'Sinhala & English video captions',
  description: env.VITE_BRAND_DESCRIPTION?.trim() || 'Create, edit and export Sinhala and English captions for your videos.',
  supportEmail: env.VITE_BRAND_SUPPORT_EMAIL?.trim() || 'support@sinsub.lk',
  supportWhatsApp: '94755173298',
  social: [
    { key: 'tiktok', label: 'TikTok', handle: '@sinsub_lk', url: 'https://www.tiktok.com/@sinsub_lk' },
    { key: 'facebook', label: 'Facebook', handle: 'Sinsub', url: 'https://www.facebook.com/share/1Mjxp98NVv/' },
  ],
  colors: {
    primary: '#5B21B6',
    accent: '#F97316',
    dark: '#171717',
    background: '#F8FAFC',
    lightPurple: '#F5F3FF',
  },
  supportedLanguages: [
    { code: 'si', name: 'Sinhala', native: 'සිංහල', flag: '🇱🇰' },
    { code: 'en', name: 'English', native: 'English', flag: '🇺🇸' },
  ],
  version: '1.0.0',
};

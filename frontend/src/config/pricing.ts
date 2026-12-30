/**
 * Plans shown on the landing page and the upgrade page. Prices are in LKR.
 *
 * Limits and prices mirror backend/config/plans.php and backend/config/billing.php — keep them
 * in step. `price` is per month; `yearlyTotal` is the price for a whole year.
 */
export interface PricingPlan {
  key: 'free' | 'pro';
  name: string;
  price: number;
  yearlyTotal: number;
  features: string[];
  /** Shown greyed out with a cross: what this plan leaves out. */
  missing?: string[];
  description: string;
  buttonText: string;
  href: string;
  isPopular: boolean;
}

export const PRICING_CURRENCY = 'LKR';

/** Caption animations that need Pro (word-by-word highlight). Mirrors backend config/plans.php `premium_animations`. */
export const PRO_ANIMATIONS: ReadonlyArray<string> = ['karaoke', 'highlight', 'tilt', 'wipe'];

/** Built-in presets that need Pro. Free keeps Bold, Modern, Minimal, Classic and the glow and pill styles. Mirrors backend config/plans.php `premium_presets`. */
export const PRO_PRESETS: ReadonlyArray<string> = [
  'linekaraoke', 'spotlight', 'hormozi', 'wordbox', 'tiktok', 'cinema', 'youtube',
  'keystack', 'keypop', 'wordrise', 'sunsetwipe', 'cherrytilt', 'voltburst',
  'hookposter', 'hookslam', 'hookglow', 'hookarrow', 'hookstopper', 'hookbars',
];

/** Style effects that need Pro: style key → Pro values. Mirrors backend config/plans.php `premium_effects`. */
export const PRO_EFFECTS = {
  emphasis: ['keyword', 'stack'],
  lineTransition: ['reveal'],
  hook: ['poster', 'slam', 'glow', 'arrow', 'stopper', 'bars'],
} as const satisfies Record<string, ReadonlyArray<string>>;

/** Whether a style (or a per-caption override) uses anything that needs Pro to export. */
export function usesProStyle(style: {
  animation?: string; preset?: string; behindSubject?: boolean; emphasis?: string; lineTransition?: string; hook?: string;
} | null | undefined): boolean {
  if (!style) return false;
  return (!!style.animation && PRO_ANIMATIONS.includes(style.animation))
    || (!!style.preset && PRO_PRESETS.includes(style.preset))
    || !!style.behindSubject
    || (Object.entries(PRO_EFFECTS) as Array<[keyof typeof PRO_EFFECTS, ReadonlyArray<string>]>)
      .some(([key, values]) => typeof style[key] === 'string' && values.includes(style[key] as string));
}

export const PRO_PRICES = { monthly: 490, yearly: 3990 } as const;

/** "Save 32%": yearly against twelve monthly payments. */
export const YEARLY_SAVING_PERCENT = Math.round((1 - PRO_PRICES.yearly / (PRO_PRICES.monthly * 12)) * 100);
export const YEARLY_SAVING_LABEL = `Save ${YEARLY_SAVING_PERCENT}%`;

export const PRICING_PLANS: PricingPlan[] = [
  {
    key: 'free',
    name: 'FREE',
    price: 0,
    yearlyTotal: 0,
    features: [
      'සිංහල + English captions with word-level timing',
      '15 caption minutes every month',
      '5 video renders a month',
      'Videos up to 3 minutes, uploads up to 200 MB',
      '4 basic caption styles',
      'MP4 export in HD (720p), plus 50 SRT / VTT / TXT exports a month',
      'Video editor with subtitles',
      'Captions run on your own Google API key (free to create)',
      '1 GB storage',
      'WhatsApp support',
    ],
    missing: ['Small සිංSub watermark on MP4 exports', 'No word-by-word highlight, karaoke or AI tools'],
    description: 'For trying everything out and short reels.',
    buttonText: 'Start free',
    href: '/register',
    isPopular: false,
  },
  {
    key: 'pro',
    name: 'PRO',
    price: PRO_PRICES.monthly,
    yearlyTotal: PRO_PRICES.yearly,
    features: [
      'Everything in Free',
      '600 caption minutes every month',
      '300 video renders a month, 3 at a time',
      'Videos up to 3 hours, uploads up to 4 GB',
      'MP4 export up to 4K, no watermark',
      'All caption styles — word-by-word highlight, karaoke, Spotlight, Hormozi, Word Box',
      'Captions behind the person — big outlined text that sits behind you',
      'AI included: captions, voices and AI tools with no Google API key needed',
      'AI tools: long video to Shorts, auto-reframe, voice-over, conversations, translation, script writer, titles',
      'Audio editor: clean voice, background music, slowed + reverb, karaoke, voice changer',
      'Unlimited subtitle exports, 300 AI requests a day',
      '50 GB storage',
      'Priority WhatsApp support',
    ],
    description: 'For creators who post every week. Try it free for 7 days.',
    buttonText: 'Try Pro free for 7 days',
    href: '/register?next=/billing',
    isPopular: true,
  },
];

/** How to pay, under the pricing cards. */
export const PAYMENT_NOTE = 'Request Pro on WhatsApp: we send you the bank details, and Pro turns on as soon as we confirm your payment.';

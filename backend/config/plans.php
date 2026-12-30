<?php

/*
|--------------------------------------------------------------------------
| Plans, limits and Pro features
|--------------------------------------------------------------------------
|
| Every user has a `plan` (users.plan, default below). A paid plan also has an end
| date (users.plan_expires_at); after it the user is on the default plan again.
| Limits are enforced by App\Services\Usage\UsageService and reported by GET /api/usage.
| Use null for "unlimited".
| video_projects: video editor projects saved to the account (layout only; media stays on the device).
|
| Features (true = included):
|   max_export_height  tallest MP4 export (short side, px): 720 = HD, 2160 = 4K
|   watermark          a small brand mark on exported videos
|   premium_styles     word-by-word highlight caption styles (Spotlight, Hormozi, Word Box, TikTok)
|                      and the Pro presets in `premium_presets` (Cinema, YouTube)
|   editor_ai          AI tools in the video editor (voice-over, clean-up, script writer…)
|   server_ai_key      AI runs on the platform's GEMINI_API_KEY (billed by us), so no own key is
|                      needed; AI voices on it are capped by `server_voice_characters_per_day`
|                      (after that the user's own key is used, if they saved one)
|   priority_support   priority WhatsApp support (everyone can message us; Pro is answered first)
|   acoustic_cover     Audio tools: soft acoustic / slowed + reverb versions of a song and
|                      voice clean-up. Turning `released.acoustic_cover` off hides it from everyone but admins.
|
| AI limits also depend on whose Gemini key runs the request (UsageService::aiKeySource):
|   platform   our GEMINI_API_KEY — the plan's limits above
|   own_paid   the user's key with billing on — no daily AI request cap (Google bills them);
|              monthly limits (caption minutes, renders…) still apply
|   own_free   the user's key on Google's free tier, or not known yet — the plan's limits plus
|              config('ai.free_key'): economy captioning and a daily caption-minute cap
|
| Prices are in config/billing.php. The pricing cards (frontend/src/config/pricing.ts) mirror this file.
|
*/

return [
    'default' => env('DEFAULT_PLAN', 'free'),

    /** Caption animations that need `premium_styles` (the word-by-word highlight effects). */
    'premium_animations' => ['karaoke', 'highlight', 'tilt', 'wipe'],

    /** Style effects that need `premium_styles`: style key => the values that are Pro (mirrored by frontend PRO_EFFECTS). */
    'premium_effects' => [
        'emphasis' => ['keyword', 'stack'],
        'hook' => ['poster', 'slam', 'glow', 'arrow', 'stopper', 'bars'],
        'lineTransition' => ['reveal'],
    ],

    /**
     * Built-in presets (keys in resources/captions/presets.json) that need `premium_styles` even
     * without a highlight animation. Free keeps 4 basic styles: Bold, Modern, Minimal, Classic.
     */
    'premium_presets' => ['linekaraoke', 'spotlight', 'hormozi', 'wordbox', 'tiktok', 'cinema', 'youtube', 'keystack', 'keypop', 'wordrise', 'sunsetwipe', 'cherrytilt', 'voltburst', 'hookposter', 'hookslam', 'hookglow', 'hookarrow', 'hookstopper', 'hookbars'],

    /**
     * Starting caption style of new projects on plans without `premium_styles` (a key in
     * resources/captions/presets.json). The usual default, Spotlight, highlights words, which is Pro.
     */
    'free_default_preset' => 'bold',

    /** Free Pro trial: once per email, for accounts that are on Free and have never paid. */
    'trial' => [
        'plan' => 'pro',
        'days' => (int) env('TRIAL_DAYS', 7),
    ],

    /** Feature switches: off = admins only, everyone else sees "Coming soon". */
    'released' => [
        'acoustic_cover' => (bool) env('ACOUSTIC_COVER_RELEASED', true),
    ],

    'plans' => [
        'free' => [
            'label' => 'Free',
            'video_projects' => 5,
            'caption_minutes_per_month' => (int) env('FREE_CAPTION_MINUTES', 15),
            'ai_requests_per_day' => (int) env('FREE_AI_REQUESTS_PER_DAY', 10),
            'server_voice_characters_per_day' => 0,
            'exports_per_month' => 50,
            'renders_per_month' => 5,
            'storage_mb' => (int) env('FREE_STORAGE_MB', 1024),
            'max_upload_mb' => (int) env('MAX_UPLOAD_MB', 200),
            'max_video_minutes' => (int) env('FREE_MAX_VIDEO_MINUTES', 3),
            'concurrent_renders' => 1,
            'features' => [
                'max_export_height' => 720,
                'watermark' => true,
                'premium_styles' => false,
                'editor_ai' => false,
                'server_ai_key' => false,
                'priority_support' => false,
                'acoustic_cover' => false,
            ],
        ],
        'pro' => [
            'label' => 'Pro',
            'video_projects' => 200,
            'caption_minutes_per_month' => (int) env('PRO_CAPTION_MINUTES', 600),
            'ai_requests_per_day' => 300,
            'server_voice_characters_per_day' => (int) env('PRO_SERVER_VOICE_CHARS_PER_DAY', 20000),
            'exports_per_month' => null,
            'renders_per_month' => 300,
            'storage_mb' => (int) env('PRO_STORAGE_MB', 51200),
            'max_upload_mb' => 4096,
            'max_video_minutes' => 180,
            'concurrent_renders' => 3,
            'features' => [
                'max_export_height' => 2160,
                'watermark' => false,
                'premium_styles' => true,
                'editor_ai' => true,
                'server_ai_key' => true,
                'priority_support' => true,
                'acoustic_cover' => true,
            ],
        ],
        // Internal accounts (set by hand): no limits (still tracked), never shown for sale.
        'unlimited' => [
            'label' => 'Unlimited',
            'video_projects' => null,
            'caption_minutes_per_month' => null,
            'ai_requests_per_day' => null,
            // A safety cap on what the platform's key pays for; past it the account's own key is used.
            'server_voice_characters_per_day' => (int) env('UNLIMITED_SERVER_VOICE_CHARS_PER_DAY', 100000),
            'exports_per_month' => null,
            'renders_per_month' => null,
            'storage_mb' => null,
            'max_upload_mb' => 8192,
            'max_video_minutes' => null,
            'concurrent_renders' => 6,
            'features' => [
                'max_export_height' => 2160,
                'watermark' => false,
                'premium_styles' => true,
                'editor_ai' => true,
                'server_ai_key' => true,
                'priority_support' => true,
                'acoustic_cover' => true,
            ],
        ],
    ],
];

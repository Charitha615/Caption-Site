<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Problem reports ("Report a problem" in the editors)
    |--------------------------------------------------------------------------
    |
    | A screenshot or a short screen recording can be attached. Recordings from the browser are
    | WebM (or MP4 on Safari); 30 s at screen size is usually well under the limit.
    |
    */

    'attachment_max_kb' => (int) env('SUPPORT_ATTACHMENT_MAX_KB', 40960),

    'attachment_types' => ['jpg', 'jpeg', 'png', 'webp', 'gif', 'mp4', 'webm', 'mov'],

    /** New reports a user can send per hour. */
    'reports_per_hour' => (int) env('SUPPORT_REPORTS_PER_HOUR', 10),

    /*
     | Support chat (App\Services\AI\SupportAssistant). It runs on the platform's GEMINI_API_KEY for
     | everyone, visitors included, so messages are capped per person and for the whole site.
     */
    'chat' => [
        'per_minute' => 8,
        'per_day' => (int) env('SUPPORT_CHAT_PER_DAY', 60),
        'site_per_day' => (int) env('SUPPORT_CHAT_SITE_PER_DAY', 2000),
        // Earlier messages sent with a question, and the longest question.
        'max_messages' => 16,
        'max_characters' => 1000,
        // Seconds to wait for each model (the main one, then two fallbacks).
        'timeout' => 10,
    ],

];

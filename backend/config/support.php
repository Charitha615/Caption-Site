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

];

<?php

namespace App\Exceptions;

/**
 * Google refused with 429: the user's Gemini key hit a rate limit. `daily` is true when the
 * day's quota is used up (the free tier allows only a few AI voices a day); `retryAfterSeconds`
 * is Google's "retry in …" wait when it gives one.
 */
class AIQuotaExceededException extends AIProviderException
{
    public function __construct(
        string $message,
        public readonly bool $daily = false,
        public readonly ?int $retryAfterSeconds = null,
        array $context = [],
    ) {
        parent::__construct($message, $context);
    }
}

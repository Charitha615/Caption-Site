<?php

namespace Tests\Feature;

use App\Exceptions\AIProviderException;
use App\Exceptions\UsageLimitExceededException;
use App\Models\UsageRecord;
use App\Models\User;
use App\Services\AI\AIProviderFactory;
use App\Services\AI\GeminiQuota;
use App\Services\AI\GeminiTextAssistant;
use App\Services\Usage\UsageService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Sleep;
use Tests\TestCase;

/**
 * AI limits follow whose Gemini key runs the request: a free-tier key (or one not known yet) gets
 * economy captioning and a daily caption-minute cap; a key with billing on has no daily AI cap.
 */
class GeminiKeyTierTest extends TestCase
{
    use RefreshDatabase;

    private const KEY = 'AIzaSyTEST_user_key_1234567890abcd';

    protected function setUp(): void
    {
        parent::setUp();
        Sleep::fake();
        config([
            'ai.provider' => 'gemini',
            'ai.allow_server_key' => false,
            'ai.gemini.api_key' => '',
            'ai.gemini.base_url' => 'https://gemini.test/v1beta',
            'ai.gemini.model' => 'test-model',
            'ai.gemini.fallback_models' => [],
            'ai.gemini.tier_probe_model' => 'probe-model',
            'ai.free_key.economy' => true,
            'ai.free_key.caption_minutes_per_day' => 5,
        ]);
    }

    private function withKey(?string $tier, string $plan = 'free'): User
    {
        $user = User::factory()->create(['plan' => $plan, 'plan_expires_at' => $plan === 'free' ? null : now()->addMonth()]);
        $user->forceFill(['gemini_api_key' => self::KEY, 'gemini_key_hint' => 'abcd', 'gemini_key_status' => 'valid', 'gemini_key_tier' => $tier])->save();

        return $user->fresh();
    }

    /** @return array<string, mixed> Google's 429 body for a used-up free-tier daily quota. */
    private function freeTierDailyError(): array
    {
        return ['error' => [
            'code' => 429,
            'status' => 'RESOURCE_EXHAUSTED',
            'message' => 'You exceeded your current quota.',
            'details' => [[
                '@type' => 'type.googleapis.com/google.rpc.QuotaFailure',
                'violations' => [[
                    'quotaMetric' => 'generativelanguage.googleapis.com/generate_content_free_tier_requests',
                    'quotaId' => 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
                ]],
            ]],
        ]];
    }

    public function test_saving_a_key_learns_whether_billing_is_on_and_verify_rechecks_it(): void
    {
        Http::fake([
            'gemini.test/v1beta/models/test-model' => Http::response(['name' => 'models/test-model']),
            'gemini.test/v1beta/models/probe-model:generateContent' => Http::sequence()
                ->push(['candidates' => [['content' => ['parts' => [['text' => 'H']]]]]])
                ->push($this->freeTierDailyError(), 429),
        ]);
        [$user, $headers] = $this->userWithToken();

        $this->withHeaders($headers)->putJson('/api/me/ai-key', ['api_key' => self::KEY])->assertOk()
            ->assertJsonPath('data.ai_key.tier', 'paid');
        $this->assertSame(GeminiQuota::hashKey(self::KEY), $user->fresh()->gemini_key_hash);
        $this->withHeaders($headers)->getJson('/api/usage')
            ->assertJsonPath('data.usage.ai_key.source', 'own_paid')
            ->assertJsonPath('data.usage.ai_requests_today.limit', null);

        $this->withHeaders($headers)->postJson('/api/me/ai-key/verify')->assertOk()
            ->assertJsonPath('data.ai_key.tier', 'free');
        $this->withHeaders($headers)->getJson('/api/usage')
            ->assertJsonPath('data.usage.ai_key.source', 'own_free')
            ->assertJsonPath('data.usage.ai_key.economy', true)
            ->assertJsonPath('data.usage.ai_key.caption_minutes_today.limit', 5)
            ->assertJsonPath('data.usage.ai_requests_today.limit', 10);
    }

    public function test_a_new_key_forgets_the_old_keys_tier(): void
    {
        $user = $this->withKey(User::AI_KEY_TIER_PAID);
        $user->forceFill(['gemini_api_key' => 'AIzaSyTEST_another_key_0987654321'])->save();

        $this->assertNull($user->fresh()->gemini_key_tier);
        $this->assertSame(GeminiQuota::hashKey('AIzaSyTEST_another_key_0987654321'), $user->fresh()->gemini_key_hash);
    }

    public function test_a_free_tier_429_marks_the_key_free_counts_every_attempt_and_is_not_retried_when_daily(): void
    {
        $user = $this->withKey(User::AI_KEY_TIER_PAID);
        Http::fake(['gemini.test/*' => Http::sequence()
            ->push(['error' => ['code' => 503, 'message' => 'overloaded']], 503)
            ->push($this->freeTierDailyError(), 429)
            ->push(['candidates' => [['content' => ['parts' => [['text' => '{"lines":["x"]}']]]]]]),
        ]);

        try {
            (new GeminiTextAssistant(self::KEY))->translate(['one'], 'en');
            $this->fail('the used-up daily quota should not be retried');
        } catch (AIProviderException) {
        }

        Http::assertSentCount(2);
        $this->assertSame(2, GeminiQuota::callsToday(self::KEY), 'the retry counts too, as Google counts it');
        $this->assertSame(2, GeminiQuota::callsToday(self::KEY, 'test-model'));
        $this->assertSame(User::AI_KEY_TIER_FREE, $user->fresh()->gemini_key_tier);
    }

    public function test_a_free_tier_key_captions_in_economy_mode_with_a_daily_minute_cap(): void
    {
        $usage = app(UsageService::class);
        $user = $this->withKey(null); // not known yet → treated as free

        $this->assertSame(UsageService::KEY_OWN_FREE, $usage->aiKeySource($user));
        $this->assertTrue($usage->economyCaptions($user));
        $this->assertNull(app(AIProviderFactory::class)->mixedTranscriberForUser($user), 'no Flash pass in economy');
        $this->assertSame(6, $usage->estimatedCaptionCalls($user, 180), 'one call per 30 s part');

        $usage->record($user, UsageRecord::ACTION_CAPTION_GENERATION, 240, 'seconds');
        $usage->ensureCaptionMinutesRemain($user, 60);

        $this->expectException(UsageLimitExceededException::class);
        $this->expectExceptionMessage('This needs about 1 minute, but only 1 minute of today\'s 5 free caption minutes are left');
        $usage->ensureCaptionMinutesRemain($user, 61);
    }

    public function test_paid_plans_never_get_the_daily_minute_cap_even_without_a_server_key(): void
    {
        $usage = app(UsageService::class);
        foreach (['pro', 'unlimited'] as $plan) {
            $user = $this->withKey(User::AI_KEY_TIER_FREE, $plan); // setUp leaves the server key empty
            $usage->record($user, UsageRecord::ACTION_CAPTION_GENERATION, 600, 'seconds');

            $usage->ensureCaptionMinutesRemain($user, 312);
            $this->assertNull($usage->summary($user)['ai_key']['caption_minutes_today']['limit'], $plan);
        }
    }

    public function test_the_daily_limit_is_explained_in_plain_words_and_named_in_the_response(): void
    {
        $usage = app(UsageService::class);
        $user = $this->withKey(User::AI_KEY_TIER_FREE);
        $usage->record($user, UsageRecord::ACTION_CAPTION_GENERATION, 306, 'seconds'); // 5.1 minutes

        try {
            $usage->ensureCaptionMinutesRemain($user, 30);
            $this->fail('Expected the daily limit.');
        } catch (UsageLimitExceededException $e) {
            $this->assertSame('free_key_caption_minutes_per_day', $e->limit);
            $this->assertStringStartsWith('You have used all 5 free caption minutes for today. You get 5 more at ', $e->getMessage());
            $this->assertStringContainsString('turn on billing for your Google API key', $e->getMessage());
        }

        // The app is told which limit it was, to explain it and offer the way out.
        $this->actingAs($user)
            ->postJson('/api/video-editor/ai/transcribe', [
                'audio' => UploadedFile::fake()->createWithContent('part-1.wav', $this->wav(5)),
                'language' => 'si',
                'part' => 1,
            ])
            ->assertStatus(402)
            ->assertJsonPath('code', 'usage_limit_exceeded')
            ->assertJsonPath('limit', 'free_key_caption_minutes_per_day');
    }

    /** A silent mono 16 kHz WAV `seconds` long. */
    private function wav(float $seconds): string
    {
        $samples = (int) round($seconds * 16000);
        $data = str_repeat("\0\0", $samples);

        return 'RIFF'.pack('V', 36 + strlen($data)).'WAVEfmt '.pack('VvvVVvv', 16, 1, 1, 16000, 32000, 2, 16).'data'.pack('V', strlen($data)).$data;
    }

    public function test_a_key_with_billing_has_no_daily_caps_but_keeps_the_monthly_ones(): void
    {
        $usage = app(UsageService::class);
        $user = $this->withKey(User::AI_KEY_TIER_PAID);

        $this->assertFalse($usage->economyCaptions($user));
        $this->assertSame(12, $usage->estimatedCaptionCalls($user, 180), 'transcribe + text pass per part');
        for ($i = 0; $i < 12; $i++) {
            $usage->record($user, UsageRecord::ACTION_AI_REQUEST, 1, 'requests');
        }
        $usage->ensureCanRequestAI($user, 20);
        $usage->record($user, UsageRecord::ACTION_CAPTION_GENERATION, 13 * 60, 'seconds');
        $usage->ensureCaptionMinutesRemain($user, 120); // no daily minute cap on this key

        $this->expectException(UsageLimitExceededException::class);
        $this->expectExceptionMessage('15 caption minutes for this month');
        $usage->ensureCaptionMinutesRemain($user, 180); // Free's 15 minutes a month still apply
    }

    public function test_a_video_is_refused_up_front_when_todays_ai_requests_cannot_cover_it(): void
    {
        $usage = app(UsageService::class);
        $user = $this->withKey(User::AI_KEY_TIER_FREE);
        for ($i = 0; $i < 6; $i++) {
            $usage->record($user, UsageRecord::ACTION_AI_REQUEST, 1, 'requests');
        }

        $usage->ensureCanRequestAI($user, 4);

        $this->expectException(UsageLimitExceededException::class);
        $this->expectExceptionMessage('only 4 of today');
        $usage->ensureCanRequestAI($user, $usage->estimatedCaptionCalls($user, 180));
    }

    public function test_free_tier_counts_reset_at_googles_midnight(): void
    {
        $this->travelTo(now('America/Los_Angeles')->setTime(23, 0));
        $usage = app(UsageService::class);
        $user = $this->withKey(User::AI_KEY_TIER_FREE);
        $usage->record($user, UsageRecord::ACTION_CAPTION_GENERATION, 300, 'seconds');
        $this->assertSame(5.0, $usage->summary($user)['ai_key']['caption_minutes_today']['used']);

        $this->travel(2)->hours();
        $usage->forget($user->id);
        $this->assertSame(0.0, $usage->summary($user)['ai_key']['caption_minutes_today']['used']);
    }

    public function test_the_unlimited_plan_has_a_safety_cap_on_the_platforms_voice_characters(): void
    {
        config(['ai.gemini.api_key' => 'server-key']);
        $user = User::factory()->create(['plan' => 'unlimited', 'plan_expires_at' => now()->addYear()]);

        $this->assertSame(UsageService::KEY_PLATFORM, app(UsageService::class)->aiKeySource($user));
        $this->assertSame(100000, app(UsageService::class)->serverVoiceCharactersLeft($user));
    }
}

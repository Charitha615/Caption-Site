<?php

namespace Tests\Feature;

use App\Models\UsageRecord;
use App\Models\User;
use App\Support\Wav;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/** Pro runs AI on the platform's Gemini key, with a daily cap on AI voice characters. */
class ServerAiKeyTest extends TestCase
{
    use RefreshDatabase;

    private const SERVER_KEY = 'server-key';

    private const OWN_KEY = 'own-key';

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'ai.provider' => 'gemini',
            'ai.gemini.api_key' => self::SERVER_KEY,
            'ai.gemini.tts_fallback_models' => [],
            'plans.plans.pro.server_voice_characters_per_day' => 10,
        ]);
    }

    /** @return array{0: User, 1: array<string, string>} */
    private function pro(bool $ownKey = false): array
    {
        [$user, $headers] = $this->userWithToken(['plan' => 'pro', 'plan_expires_at' => now()->addMonth()]);
        if ($ownKey) {
            $user->forceFill(['gemini_api_key' => self::OWN_KEY, 'gemini_key_hint' => '-key', 'gemini_key_status' => 'valid'])->save();
        }

        return [$user, $headers];
    }

    private function fakeGoogle(int $status = 200): void
    {
        Http::fake(['*/interactions' => $status === 200
            ? Http::response(['output_audio' => ['data' => base64_encode(Wav::fromPcm16("\0\0", 24000))]])
            : Http::response(['error' => ['code' => $status, 'message' => 'Quota exceeded. Please retry in 30s.']], $status)]);
    }

    private function speak(array $headers, string $text): TestResponse
    {
        return $this->withHeaders($headers)->post('/api/video-editor/ai/speech', ['text' => $text, 'voice' => 'Kore'], ['Accept' => 'application/json']);
    }

    private function sentWithKey(string $key): bool
    {
        return Http::recorded()->last()[0]->header('x-goog-api-key') === [$key];
    }

    public function test_pro_needs_no_key_of_its_own(): void
    {
        [, $pro] = $this->pro();
        $this->withHeaders($pro)->getJson('/api/me/ai-key')->assertOk()
            ->assertJsonPath('data.ai_key.can_caption', true)
            ->assertJsonPath('data.ai_key.required', false)
            ->assertJsonPath('data.ai_key.included_with_plan', true);
    }

    public function test_free_still_needs_its_own_key(): void
    {
        [, $free] = $this->userWithToken();
        $this->withHeaders($free)->getJson('/api/me/ai-key')->assertOk()
            ->assertJsonPath('data.ai_key.can_caption', false)
            ->assertJsonPath('data.ai_key.included_with_plan', false);
    }

    public function test_without_a_server_key_pro_falls_back_to_needing_its_own(): void
    {
        config(['ai.gemini.api_key' => '']);
        [, $pro] = $this->pro();

        $this->withHeaders($pro)->getJson('/api/me/ai-key')->assertOk()
            ->assertJsonPath('data.ai_key.can_caption', false)
            ->assertJsonPath('data.ai_key.included_with_plan', false);
    }

    public function test_pro_voices_use_the_server_key_and_count_toward_the_daily_cap(): void
    {
        [$user, $headers] = $this->pro(ownKey: true);
        $this->fakeGoogle();

        $this->speak($headers, 'Hello')->assertOk();
        $this->assertTrue($this->sentWithKey(self::SERVER_KEY), 'Pro uses the platform key before its own');

        $this->withHeaders($headers)->getJson('/api/usage')->assertOk()
            ->assertJsonPath('data.usage.ai_voices.included', true)
            ->assertJsonPath('data.usage.ai_voices.characters_today', 5)
            ->assertJsonPath('data.usage.ai_voices.characters_limit', 10);
        $this->assertSame(5.0, (float) UsageRecord::where('user_id', $user->id)->where('action', UsageRecord::ACTION_SERVER_VOICE)->sum('quantity'));
    }

    public function test_past_the_cap_a_saved_own_key_is_used_and_not_counted(): void
    {
        [$user, $headers] = $this->pro(ownKey: true);
        $this->fakeGoogle();

        $this->speak($headers, 'Hello')->assertOk();
        // 5 used, 5 left: 6 characters don't fit, so the user's own key makes it.
        $this->speak($headers, 'Hello!')->assertOk();
        $this->assertTrue($this->sentWithKey(self::OWN_KEY));
        $this->assertSame(5.0, (float) UsageRecord::where('user_id', $user->id)->where('action', UsageRecord::ACTION_SERVER_VOICE)->sum('quantity'));
    }

    public function test_past_the_cap_without_an_own_key_the_voice_is_refused_until_tomorrow(): void
    {
        [, $headers] = $this->pro();
        $this->fakeGoogle();

        $this->speak($headers, 'Hello')->assertOk();
        $this->speak($headers, 'Hello!')->assertStatus(402)->assertJsonPath('code', 'usage_limit_exceeded')
            ->assertJsonPath('message', "You have used today's 10 AI voice characters (only 5 are left, and this needs 6). They reset at 5:30 AM Sri Lanka time. To keep going today, add your own Gemini API key in Account & usage.");
        // Conversations share the same cap.
        $this->withHeaders($headers)->postJson('/api/video-editor/ai/dialogue', [
            'speakers' => [['name' => 'A', 'voice' => 'Puck'], ['name' => 'B', 'voice' => 'Kore']],
            'turns' => [['speaker' => 'A', 'text' => 'Hi'], ['speaker' => 'B', 'text' => 'Hello']],
        ])->assertStatus(402);
        Http::assertSentCount(1);

        $this->travelTo(now()->addDay()->startOfDay()->addMinute());
        $this->speak($headers, 'Hello!')->assertOk();
    }

    public function test_google_limiting_the_server_key_is_not_reported_as_the_users_key_limit(): void
    {
        [$user, $headers] = $this->pro();
        $this->fakeGoogle(429);

        $this->speak($headers, 'Hello')->assertStatus(502)->assertJsonPath('code', 'ai_provider_error');

        $this->assertNull(Cache::get("ai:voice-limit:{$user->id}"));
        $this->assertSame(0, UsageRecord::where('user_id', $user->id)->where('action', UsageRecord::ACTION_SERVER_VOICE)->count());
    }
}

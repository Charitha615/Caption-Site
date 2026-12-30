<?php

namespace Tests\Feature;

use App\Models\Export;
use App\Models\Project;
use App\Models\UsageRecord;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** The support chat: open to visitors, always on the platform's Gemini key. */
class SupportChatTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'ai.provider' => 'gemini',
            'ai.gemini.api_key' => 'PLATFORM_KEY',
            'ai.gemini.base_url' => 'https://gemini.test/v1beta',
            'ai.gemini.model' => 'main-model',
            'ai.gemini.fallback_models' => ['backup-model'],
        ]);
    }

    private function answer(string $text): array
    {
        return ['candidates' => [['content' => ['parts' => [['text' => $text]]]]]];
    }

    private function ask(string $text = 'Pro eka kiyada?'): array
    {
        return ['messages' => [['role' => 'user', 'text' => $text]]];
    }

    public function test_a_visitor_gets_an_answer_and_the_assistant_is_told_to_be_honest(): void
    {
        Http::fake(['gemini.test/*' => Http::response($this->answer('Masekata LKR 490 i.'))]);

        $this->postJson('/api/support/chat', ['messages' => [
            ['role' => 'assistant', 'text' => 'Hi!'],
            ['role' => 'user', 'text' => 'Pro eka kiyada?'],
        ]])->assertOk()->assertJsonPath('data.reply', 'Masekata LKR 490 i.');

        Http::assertSent(function (Request $request) {
            $instructions = $request['systemInstruction']['parts'][0]['text'];

            return $request->hasHeader('x-goog-api-key', 'PLATFORM_KEY')
                && count($request['contents']) === 1 && $request['contents'][0]['role'] === 'user'
                && str_contains($instructions, 'LKR '.number_format(config('billing.prices.monthly')))
                && str_contains($instructions, 'Never say or imply that you are a human')
                && str_contains($instructions, 'Not signed in');
        });
    }

    public function test_a_users_own_key_is_never_used_and_no_personal_details_are_sent(): void
    {
        Http::fake(['gemini.test/*' => Http::response($this->answer('Hari!'))]);
        [$user, $headers] = $this->userWithToken(['name' => 'Nimal Testperson']);
        $user->forceFill(['gemini_api_key' => 'USERS_OWN_KEY'])->save();

        $this->withHeaders($headers)->postJson('/api/support/chat', $this->ask())->assertOk();

        Http::assertSent(fn (Request $request) => $request->hasHeader('x-goog-api-key', 'PLATFORM_KEY')
            && str_contains($request->body(), 'Plan: Free')
            && str_contains($request->body(), 'API key: saved, status unverified')
            && ! str_contains($request->body(), 'Nimal')
            && ! str_contains($request->body(), $user->email)
            && ! str_contains($request->body(), 'USERS_OWN_KEY'));
    }

    /** The instructions sent to the AI for this user. */
    private function instructionsFor(User $user): string
    {
        Http::fake(['gemini.test/*' => Http::response($this->answer('ok'))]);
        $this->actingAs($user, 'sanctum')->postJson('/api/support/chat', $this->ask('Captions generate wenne ne'))->assertOk();

        return Http::recorded()->last()[0]['systemInstruction']['parts'][0]['text'];
    }

    public function test_it_sees_a_missing_then_a_rejected_key(): void
    {
        $user = User::factory()->create();
        $this->assertStringContainsString('No Google API key is saved', $this->instructionsFor($user));

        $user->forceFill(['gemini_api_key' => 'KEY', 'gemini_key_status' => User::AI_KEY_INVALID])->save();
        $instructions = $this->instructionsFor($user->fresh());
        $this->assertStringContainsString('Google rejected the saved API key', $instructions);
        $this->assertStringNotContainsString('No Google API key is saved', $instructions);
    }

    public function test_it_sees_used_up_minutes_and_failed_work_but_only_the_users_own(): void
    {
        $user = User::factory()->create();
        $user->forceFill(['gemini_api_key' => 'KEY', 'gemini_key_status' => User::AI_KEY_VALID, 'gemini_key_tier' => User::AI_KEY_TIER_PAID])->save();
        $project = Project::factory()->for($user)->create(['name' => 'Kandy vlog', 'status' => Project::STATUS_FAILED, 'processing_error' => 'No speech was found']);
        Export::create(['project_id' => $project->id, 'user_id' => $user->id, 'type' => 'mp4', 'status' => Export::STATUS_FAILED, 'error_message' => 'Rendering stopped']);
        Project::factory()->create(['name' => 'Someone elses video', 'status' => Project::STATUS_FAILED]);
        $minutes = config('plans.plans.free.caption_minutes_per_month');
        UsageRecord::create(['user_id' => $user->id, 'action' => UsageRecord::ACTION_CAPTION_GENERATION, 'quantity' => $minutes * 60, 'unit' => 'seconds']);

        $instructions = $this->instructionsFor($user);
        $this->assertStringContainsString("exceed your {$minutes} caption minutes", $instructions);
        $this->assertMatchesRegularExpression('/Captioning "Kandy vlog" failed .*: No speech was found/', $instructions);
        $this->assertMatchesRegularExpression('/MP4 export of "Kandy vlog" failed .*: Rendering stopped/', $instructions);
        $this->assertStringNotContainsString('Someone elses', $instructions);
    }

    public function test_a_healthy_pro_account_has_no_problems_and_needs_no_key(): void
    {
        $user = User::factory()->create();
        $user->switchPlan('pro', now()->addMonth());

        $instructions = $this->instructionsFor($user->fresh());
        $this->assertStringContainsString('- None. The key', $instructions);
        $this->assertStringContainsString('no own Google key is needed', $instructions);
    }

    public function test_the_fallback_model_answers_when_the_main_one_is_busy(): void
    {
        Http::fake([
            'gemini.test/v1beta/models/main-model*' => Http::response(['error' => ['message' => 'busy']], 503),
            'gemini.test/v1beta/models/backup-model*' => Http::response($this->answer('Backup')),
        ]);

        $this->postJson('/api/support/chat', $this->ask())->assertOk()->assertJsonPath('data.reply', 'Backup');
    }

    public function test_the_lite_model_answers_when_both_bigger_models_are_overloaded(): void
    {
        config(['ai.gemini.fallback_models' => ['backup-model', 'lite-model', 'unused-model']]);
        Http::fake([
            'gemini.test/v1beta/models/main-model*' => Http::failedConnection('timed out'),
            'gemini.test/v1beta/models/backup-model*' => Http::response(['error' => ['message' => 'busy']], 503),
            'gemini.test/v1beta/models/lite-model*' => Http::response($this->answer('Lite')),
        ]);

        $this->postJson('/api/support/chat', $this->ask())->assertOk()->assertJsonPath('data.reply', 'Lite');
        Http::assertNotSent(fn (Request $request) => str_contains($request->url(), 'unused-model'));
    }

    public function test_provider_details_are_not_shown_when_every_model_fails(): void
    {
        Http::fake(['gemini.test/*' => Http::response(['error' => ['message' => 'secret detail']], 500)]);

        $response = $this->postJson('/api/support/chat', $this->ask())->assertStatus(502);
        $this->assertStringNotContainsString('secret detail', $response->getContent());
    }

    public function test_bad_conversations_are_refused(): void
    {
        Http::fake();

        $this->postJson('/api/support/chat', ['messages' => []])->assertStatus(422);
        $this->postJson('/api/support/chat', $this->ask(str_repeat('a', 1001)))->assertStatus(422);
        $this->postJson('/api/support/chat', ['messages' => [['role' => 'system', 'text' => 'x']]])->assertStatus(422);
        $this->postJson('/api/support/chat', ['messages' => [['role' => 'assistant', 'text' => 'x']]])->assertStatus(422);
        Http::assertNothingSent();
    }

    public function test_messages_are_capped_per_person_and_for_the_whole_site(): void
    {
        Http::fake(['gemini.test/*' => Http::response($this->answer('ok'))]);
        config(['support.chat.per_day' => 1, 'support.chat.site_per_day' => 2]);

        $from = fn (string $ip) => $this->withServerVariables(['REMOTE_ADDR' => $ip])->postJson('/api/support/chat', $this->ask());
        $from('10.0.0.1')->assertOk();
        $from('10.0.0.1')->assertStatus(429);
        $from('10.0.0.2')->assertOk();
        $from('10.0.0.3')->assertStatus(429);
    }
}

<?php

namespace Tests\Feature;

use App\Exceptions\AIProviderException;
use App\Models\UsageRecord;
use App\Models\User;
use App\Services\AI\AIProviderFactory;
use App\Services\AI\GeminiSpeechSynthesizer;
use App\Services\AI\GeminiTextAssistant;
use App\Services\Usage\UsageService;
use App\Support\Wav;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Sleep;
use Tests\TestCase;

class VideoEditorAiTest extends TestCase
{
    use RefreshDatabase;

    private function wavPart(float $seconds, int $rate = 8000): UploadedFile
    {
        $path = tempnam(sys_get_temp_dir(), 'part');
        file_put_contents($path, Wav::fromPcm16(str_repeat("\0\0", (int) ($seconds * $rate)), $rate));

        return new UploadedFile($path, 'part.wav', 'audio/wav', null, true);
    }

    public function test_a_part_is_transcribed_with_times_after_the_lead_in_and_counted_as_caption_minutes(): void
    {
        [$user, $headers] = $this->userWithToken();

        $response = $this->withHeaders($headers)->post('/api/video-editor/ai/transcribe', [
            'audio' => $this->wavPart(12),
            'language' => 'si',
            'part' => 1,
            'lead_in' => 1,
        ], ['Accept' => 'application/json']);

        $response->assertOk()
            ->assertJsonPath('data.language', 'si')
            ->assertJsonPath('data.lines.0.start', 0)
            ->assertJsonPath('data.lines.0.end', 2.2)
            ->assertJsonCount(3, 'data.lines');
        $this->assertStringContainsString('ආයුබෝවන්', $response->json('data.lines.0.text'));
        $this->assertEqualsWithDelta(11.0, (float) UsageRecord::where('user_id', $user->id)->where('action', UsageRecord::ACTION_CAPTION_GENERATION)->sum('quantity'), 0.01);
        $this->assertSame(1, UsageRecord::where('user_id', $user->id)->where('action', UsageRecord::ACTION_AI_REQUEST)->count());
    }

    public function test_parts_that_are_not_short_wav_files_or_exceed_the_plan_are_refused(): void
    {
        [$user, $headers] = $this->userWithToken();
        $post = fn (array $data) => $this->withHeaders($headers)->post('/api/video-editor/ai/transcribe', $data + ['language' => 'si', 'part' => 1], ['Accept' => 'application/json']);

        $post(['audio' => UploadedFile::fake()->create('a.mp3', 10, 'audio/mpeg')])->assertStatus(422)->assertJsonValidationErrors('audio');
        $post(['audio' => $this->wavPart(181)])->assertStatus(422);

        config(['plans.plans.free.caption_minutes_per_month' => 1]);
        app(UsageService::class)->record($user, UsageRecord::ACTION_CAPTION_GENERATION, 60, 'seconds');
        $post(['audio' => $this->wavPart(5)])->assertStatus(402);
    }

    public function test_the_tools_need_a_signed_in_user(): void
    {
        $this->postJson('/api/video-editor/ai/transcribe')->assertUnauthorized();
        $this->postJson('/api/video-editor/ai/text', ['task' => 'titles'])->assertUnauthorized();
    }

    public function test_text_tools_keep_lines_one_to_one_and_return_highlights(): void
    {
        [, $headers] = $this->userWithToken(['plan' => 'pro', 'plan_expires_at' => now()->addMonth()]);
        $text = fn (array $data) => $this->withHeaders($headers)->postJson('/api/video-editor/ai/text', $data);

        $text(['task' => 'singlish', 'lines' => ['kohomada', '', 'oyata']])
            ->assertOk()->assertJsonPath('data.lines', ['[සිංහල] kohomada', '', '[සිංහල] oyata']);
        $text(['task' => 'translate', 'lines' => ['Hello'], 'to' => 'ta'])
            ->assertOk()->assertJsonPath('data.lines', ['[ta] Hello']);
        $text(['task' => 'translate', 'lines' => ['Hello'], 'to' => 'fr'])->assertStatus(422);
        $text(['task' => 'script', 'topic' => 'Kandy food', 'language' => 'si', 'seconds' => 60])->assertOk()->assertJsonCount(3, 'data.lines');
        $text(['task' => 'titles', 'context' => 'A trip to Ella', 'language' => 'en'])->assertOk()->assertJsonCount(3, 'data.lines');
        $text(['task' => 'highlights', 'transcript' => [['start' => 1, 'end' => 6, 'text' => 'The best part']], 'count' => 3])
            ->assertOk()->assertJsonPath('data.moments.0.start', 1);
    }

    public function test_highlights_take_a_shorts_length_and_return_a_hook_and_score(): void
    {
        [, $headers] = $this->userWithToken(['plan' => 'pro', 'plan_expires_at' => now()->addMonth()]);
        $line = ['start' => 0, 'end' => 20, 'text' => 'How I saved my first million'];
        $text = fn (array $data) => $this->withHeaders($headers)->postJson('/api/video-editor/ai/text', ['task' => 'highlights', 'transcript' => [$line], ...$data]);

        $text(['count' => 3, 'min_seconds' => 15, 'max_seconds' => 60])
            ->assertOk()->assertJsonPath('data.moments.0.hook', 'Sample hook')->assertJsonPath('data.moments.0.score', 7);
        $text(['min_seconds' => 60, 'max_seconds' => 30])->assertStatus(422);
    }

    public function test_gemini_highlights_ask_for_the_shorts_length_and_clean_the_answer(): void
    {
        Http::fake(['*' => Http::response(['candidates' => [['content' => ['parts' => [['text' => json_encode(['moments' => [
            ['start' => -3, 'end' => 40, 'title' => 'Money', 'reason' => 'Strong story', 'hook' => '  How I saved a million  ', 'score' => 14],
        ]])]]]]]])]);
        $assistant = new GeminiTextAssistant('test-key');

        $moments = $assistant->highlights([['start' => 2, 'end' => 30, 'text' => 'a'], ['start' => 30, 'end' => 35, 'text' => 'b']], 3, 15, 45);

        $this->assertSame([['start' => 2.0, 'end' => 35.0, 'title' => 'Money', 'reason' => 'Strong story', 'hook' => 'How I saved a million', 'score' => 10]], $moments);
        Http::assertSent(fn ($request) => str_contains($request['contents'][0]['parts'][0]['text'], '15–45 second range'));
    }

    public function test_speech_comes_back_as_a_wav_file(): void
    {
        [, $headers] = $this->userWithToken(['plan' => 'pro', 'plan_expires_at' => now()->addMonth()]);

        $response = $this->withHeaders($headers)->post('/api/video-editor/ai/speech', ['text' => 'ආයුබෝවන්', 'voice' => 'Kore'], ['Accept' => 'application/json']);

        $response->assertOk()->assertHeader('Content-Type', 'audio/wav');
        $this->assertStringStartsWith('RIFF', $response->getContent());
    }

    public function test_plan_and_usage_shows_ai_voices_and_googles_daily_limit_until_a_voice_works_again(): void
    {
        [, $headers] = $this->userWithToken(['plan' => 'pro', 'plan_expires_at' => now()->addMonth()]);
        config(['ai.gemini.tts_fallback_models' => []]);
        $this->mock(AIProviderFactory::class, fn ($m) => $m->shouldReceive('speechFor')->andReturnUsing(fn () => [new GeminiSpeechSynthesizer('test-key', 'tts-main'), false]));
        Http::fake(['*/interactions' => Http::sequence()
            ->push(['error' => ['code' => 429, 'message' => 'Rate limit exceeded (limit: 10 requests per day on Free Tier). Please retry in 15m52s.']], 429)
            ->push(['output_audio' => ['data' => base64_encode(str_repeat("\1\0", 2400))]])]);
        $speak = fn () => $this->withHeaders($headers)->post('/api/video-editor/ai/speech', ['text' => 'Hello', 'voice' => 'Kore'], ['Accept' => 'application/json']);
        $voices = fn () => $this->withHeaders($headers)->getJson('/api/usage')->assertOk()->json('data.usage.ai_voices');

        $this->assertSame(['used_today' => 0, 'free_daily_limit' => 10, 'limited_until' => null, 'message' => null, 'included' => false, 'characters_today' => 0, 'characters_limit' => null], $voices());

        $speak()->assertStatus(502)->assertJsonPath('code', 'ai_provider_error');
        $limited = $voices();
        $this->assertStringContainsString('daily limit for AI voices', $limited['message']);
        $this->assertEqualsWithDelta(now()->addSeconds(952)->timestamp, Carbon::parse($limited['limited_until'])->timestamp, 5);

        // Once a voice works again, the warning goes and the voice is counted.
        $speak()->assertOk();
        $this->assertSame(['used_today' => 1, 'free_daily_limit' => 10, 'limited_until' => null, 'message' => null, 'included' => false, 'characters_today' => 0, 'characters_limit' => null], $voices());

        // A remembered limit disappears by itself when its time has passed.
        app(UsageService::class)->rememberVoiceLimit(User::first(), 'Limited', 60);
        $this->travel(2)->minutes();
        app(UsageService::class)->forget(User::first()->id);
        $this->assertNull($voices()['limited_until']);
    }

    public function test_gemini_text_assistant_reads_json_answers_and_rejects_mismatched_line_counts(): void
    {
        Http::fake([
            '*' => Http::sequence()
                ->push(['candidates' => [['content' => ['parts' => [['text' => json_encode(['lines' => ['ආයුබෝවන්']])]]]]]])
                ->push(['candidates' => [['content' => ['parts' => [['text' => json_encode(['lines' => ['a', 'b']])]]]]]]),
        ]);
        $assistant = new GeminiTextAssistant('test-key', 'gemini-test');

        $this->assertSame(['ආයුබෝවන්'], $assistant->singlishToSinhala(['ayubowan']));
        $this->assertSame('gemini-test', $assistant->model());

        $this->expectException(AIProviderException::class);
        $assistant->translate(['one'], 'en');
    }

    public function test_gemini_speech_uses_the_interactions_api_with_voice_and_style_and_returns_its_wav(): void
    {
        $wav = Wav::fromPcm16(str_repeat("\1\0", 24000), 24000);
        Http::fake(['*/interactions' => Http::response(['status' => 'completed', 'steps' => [
            ['type' => 'user_input', 'content' => [['type' => 'text', 'text' => 'x']]],
            ['type' => 'model_output', 'content' => [['type' => 'audio', 'data' => base64_encode($wav)]]],
        ]])]);

        $synth = new GeminiSpeechSynthesizer('test-key', 'tts-main');
        $out = $synth->speak('ආයුබෝවන්! 🔥 Hello', 'Charon', 'warm and enthusiastic');

        $this->assertSame($wav, $out);
        $this->assertSame('tts-main', $synth->model());
        Http::assertSent(fn ($request) => $request['model'] === 'models/tts-main'
            && $request['generation_config']['speech_config'][0]['voice'] === 'Charon'
            && $request['input'][0]['content'][0]['text'] === 'ආයුබෝවන්! Hello'
            && $request['input'][0]['content'][0]['annotations'][0] === ['type' => 'speech_metadata', 'style' => 'warm and enthusiastic']
            && $request['response_format']['type'] === 'audio');
    }

    public function test_gemini_speech_tries_the_lite_model_when_the_main_one_returns_no_audio(): void
    {
        config(['ai.gemini.tts_fallback_models' => ['tts-lite']]);
        Http::fake(['*/interactions' => Http::sequence()
            ->push(['status' => 'completed', 'steps' => [['type' => 'model_output', 'content' => []]]])
            ->push(['output_audio' => ['data' => base64_encode(str_repeat("\1\0", 2400))]])]);

        $synth = new GeminiSpeechSynthesizer('test-key', 'tts-main');
        $out = $synth->speak('Hello', 'Kore');

        // Raw PCM gets a WAV header.
        $this->assertSame('RIFF', substr($out, 0, 4));
        $this->assertSame('tts-lite', $synth->model());
    }

    public function test_voices_move_through_every_fallback_model_when_google_stays_busy(): void
    {
        Sleep::fake();
        config(['ai.gemini.tts_fallback_models' => ['tts-lite', 'tts-old']]);
        $busy = ['error' => ['code' => 503, 'message' => 'The model is overloaded.']];
        Http::fake([
            '*/interactions' => fn ($request) => $request['model'] === 'models/tts-old'
                ? Http::response(['output_audio' => ['data' => base64_encode(str_repeat("\1\0", 2400))]])
                : Http::response($busy, 503),
        ]);

        $synth = new GeminiSpeechSynthesizer('test-key', 'tts-main');
        $synth->speak('Hello', 'Kore');

        $this->assertSame('tts-old', $synth->model());
        Http::assertSentCount(5); // main and lite: first try + one retry each; old answers
    }

    public function test_google_blocking_the_server_is_not_blamed_on_the_users_key(): void
    {
        Http::fake(['*/interactions' => Http::response('<html><head><title>Error 403 (Forbidden)!!1</title><style>*{margin:0}</style></head><body><p>Your client does not have permission to get URL from this server.</p></body></html>', 403, ['Content-Type' => 'text/html'])]);

        try {
            (new GeminiSpeechSynthesizer('test-key', 'tts-main'))->speak('Hello', 'Kore');
            $this->fail('Expected an error.');
        } catch (AIProviderException $e) {
            $this->assertStringContainsString('not with your API key', $e->getMessage());
        }
        Http::assertSentCount(1); // every model would get the same answer
    }

    public function test_a_403_api_error_still_means_the_key_was_refused(): void
    {
        Http::fake(['*/interactions' => Http::response(['error' => ['code' => 403, 'status' => 'PERMISSION_DENIED', 'message' => 'Method doesn\'t allow unregistered callers.']], 403)]);

        $this->expectExceptionMessage('Check your API key');
        (new GeminiSpeechSynthesizer('test-key', 'tts-main'))->speak('Hello', 'Kore');
    }

    public function test_a_used_up_daily_voice_quota_gives_a_clear_message_without_retrying(): void
    {
        config(['ai.gemini.tts_fallback_models' => ['tts-lite']]);
        $error = fn (string $model) => ['error' => ['code' => 429, 'message' => "Rate limit exceeded for model {$model} (limit: 10 requests per day on Free Tier). Please retry in 15m52s or upgrade your tier at https://ai.dev/rate-limit."]];
        Http::fake(['*/interactions' => Http::sequence()->push($error('tts-main'), 429)->push($error('tts-lite'), 429)]);

        try {
            (new GeminiSpeechSynthesizer('test-key', 'tts-main'))->speak('Hello', 'Kore');
            $this->fail('Expected the quota error.');
        } catch (AIProviderException $e) {
            $this->assertStringContainsString('daily limit for AI voices', $e->getMessage());
            $this->assertStringContainsString('Try again in about 16 minutes', $e->getMessage());
            $this->assertStringContainsString('Google AI Studio', $e->getMessage());
        }

        // One request per model: a daily quota is not retried.
        Http::assertSentCount(2);
    }

    public function test_short_term_voice_limits_have_their_own_message(): void
    {
        $this->assertSame(
            'Google is limiting AI voice requests on your API key right now. Please try again in about a minute.',
            GeminiSpeechSynthesizer::rateLimitMessage('Resource exhausted. Please retry in 20s.'),
        );
        $this->assertSame(
            'Google is limiting AI voice requests on your API key right now. Please wait a minute and try again.',
            GeminiSpeechSynthesizer::rateLimitMessage('Too many requests'),
        );
        $this->assertStringContainsString('Try again tomorrow', GeminiSpeechSynthesizer::rateLimitMessage('Quota exceeded: GenerateRequestsPerDayPerProjectPerModel-FreeTier'));
    }

    public function test_voices_come_from_google_with_the_built_in_list_as_fallback(): void
    {
        Http::fake(['*/voices*' => Http::sequence()
            ->push([], 404)
            ->push(['voices' => [['id' => 'voices/Sulafat', 'display_name' => 'Sulafat', 'description' => 'Warm', 'gender' => 'FEMALE'], ['id' => 'bad id!']]])]);
        $synth = new GeminiSpeechSynthesizer('test-key');

        $this->assertCount(30, $synth->voices());
        $this->assertSame([['id' => 'Sulafat', 'name' => 'Sulafat', 'description' => 'Warm', 'gender' => 'female']], $synth->voices());

        [, $headers] = $this->userWithToken();
        $this->withHeaders($headers)->getJson('/api/video-editor/ai/voices')
            ->assertOk()->assertJsonCount(30, 'data.voices')->assertJsonPath('data.voices.2', ['id' => 'Charon', 'name' => 'Charon', 'description' => 'Informative', 'gender' => null]);
    }

    public function test_a_conversation_part_comes_back_as_one_wav_for_pro_and_is_counted(): void
    {
        [$user, $headers] = $this->userWithToken(['plan' => 'pro', 'plan_expires_at' => now()->addMonth()]);

        $response = $this->withHeaders($headers)->post('/api/video-editor/ai/dialogue', [
            'speakers' => [['name' => 'නිමල්', 'voice' => 'Puck'], ['name' => 'Maya', 'voice' => 'Kore', 'style' => 'cheerful']],
            'turns' => [['speaker' => 'නිමල්', 'text' => 'ආයුබෝවන්!'], ['speaker' => 'Maya', 'text' => 'Hi Nimal!']],
        ], ['Accept' => 'application/json']);

        $response->assertOk()->assertHeader('Content-Type', 'audio/wav');
        $this->assertStringStartsWith('RIFF', $response->getContent());
        $this->assertSame(1, UsageRecord::where('user_id', $user->id)->where('metadata->provider', 'editor-dialogue')->count());
    }

    public function test_a_conversation_part_needs_pro_and_a_valid_cast(): void
    {
        $body = [
            'speakers' => [['name' => 'A', 'voice' => 'Puck'], ['name' => 'B', 'voice' => 'Kore']],
            'turns' => [['speaker' => 'A', 'text' => 'Hello']],
        ];
        [, $free] = $this->userWithToken();
        $this->withHeaders($free)->postJson('/api/video-editor/ai/dialogue', $body)->assertStatus(402);

        [, $pro] = $this->userWithToken(['plan' => 'pro', 'plan_expires_at' => now()->addMonth()]);
        // A third speaker in one part (Gemini takes two), a line by someone not in the cast, a repeated name, too many characters.
        $this->withHeaders($pro)->postJson('/api/video-editor/ai/dialogue', [...$body, 'speakers' => [...$body['speakers'], ['name' => 'C', 'voice' => 'Leda']]])
            ->assertStatus(422)->assertJsonValidationErrors('speakers');
        $this->withHeaders($pro)->postJson('/api/video-editor/ai/dialogue', [...$body, 'turns' => [['speaker' => 'Z', 'text' => 'Hi']]])
            ->assertStatus(422)->assertJsonValidationErrors('turns.0.speaker');
        $this->withHeaders($pro)->postJson('/api/video-editor/ai/dialogue', [...$body, 'speakers' => [['name' => 'A', 'voice' => 'Puck'], ['name' => 'A', 'voice' => 'Kore']]])
            ->assertStatus(422)->assertJsonValidationErrors('speakers.0.name');
        $this->withHeaders($pro)->postJson('/api/video-editor/ai/dialogue', [...$body, 'turns' => [['speaker' => 'A', 'text' => str_repeat('a', 2000)], ['speaker' => 'B', 'text' => str_repeat('b', 1500)]]])
            ->assertStatus(422)->assertJsonValidationErrors('turns');
    }

    public function test_gemini_dialogue_sends_one_tagged_turn_per_line_and_a_voice_per_speaker(): void
    {
        $wav = Wav::fromPcm16(str_repeat("\1\0", 24000), 24000);
        Http::fake(['*/interactions' => Http::response(['status' => 'completed', 'steps' => [
            ['type' => 'model_output', 'content' => [['type' => 'audio', 'data' => base64_encode($wav)]]],
        ]])]);
        $synth = new GeminiSpeechSynthesizer('test-key', 'tts-main');

        $out = $synth->speakDialogue(
            [['name' => 'නිමල්', 'voice' => 'Puck', 'style' => 'calm'], ['name' => 'Maya', 'voice' => 'Kore']],
            [['speaker' => 'නිමල්', 'text' => 'ආයුබෝවන්! 🔥'], ['speaker' => 'Maya', 'text' => 'Hi!', 'style' => 'excited'], ['speaker' => 'Maya', 'text' => 'How are you?']],
        );

        $this->assertSame($wav, $out);
        Http::assertSent(function ($request) {
            $content = $request['input'][0]['content'];

            return $request['generation_config']['speech_config'] === ['speakers' => [['speaker' => 'Speaker A', 'voice' => 'Puck'], ['speaker' => 'Speaker B', 'voice' => 'Kore']]]
                && count($content) === 3
                && $content[0]['text'] === 'ආයුබෝවන්!'
                && $content[0]['annotations'][0] === ['type' => 'speech_metadata', 'speaker' => 'Speaker A', 'style' => 'calm']
                && $content[1]['annotations'][0] === ['type' => 'speech_metadata', 'speaker' => 'Speaker B', 'style' => 'excited']
                && $content[2]['annotations'][0] === ['type' => 'speech_metadata', 'speaker' => 'Speaker B'];
        });
    }

    public function test_gemini_dialogue_with_one_speaker_uses_the_single_voice_form(): void
    {
        Http::fake(['*/interactions' => Http::response(['steps' => [['content' => [['type' => 'audio', 'data' => base64_encode(Wav::fromPcm16("\0\0", 24000))]]]]])]);

        (new GeminiSpeechSynthesizer('test-key', 'tts-main'))->speakDialogue([['name' => 'Maya', 'voice' => 'Kore']], [['speaker' => 'Maya', 'text' => 'Hello'], ['speaker' => 'Maya', 'text' => 'Again']]);

        Http::assertSent(fn ($request) => $request['generation_config']['speech_config'] === [['voice' => 'Kore']]
            && $request['input'][0]['content'][0] === ['type' => 'text', 'text' => 'Hello']);
    }

    private function jpeg(): string
    {
        ob_start();
        imagejpeg(imagecreatetruecolor(16, 9));

        return base64_encode((string) ob_get_clean());
    }

    public function test_auto_style_is_pro_and_only_takes_a_few_jpeg_frames(): void
    {
        $lines = [['start' => 0, 'end' => 2, 'text' => 'මේක බලන්න'], ['start' => 2, 'end' => 4, 'text' => 'මිල රු. 4,500 යි'], ['start' => 4, 'end' => 6, 'text' => 'හරි ලස්සනයි']];
        [, $free] = $this->userWithToken();
        $this->withHeaders($free)->postJson('/api/video-editor/ai/auto-style', ['lines' => $lines])->assertStatus(402);

        $this->app['auth']->forgetGuards();
        [$user, $headers] = $this->userWithToken(['plan' => 'pro', 'plan_expires_at' => now()->addMonth()]);
        $post = fn (array $data) => $this->withHeaders($headers)->postJson('/api/video-editor/ai/auto-style', $data);
        $frame = ['time' => 1, 'image' => $this->jpeg()];

        $post(['lines' => $lines, 'frames' => [$frame]])->assertOk()
            ->assertJsonPath('data.lines.0.role', 'hook')
            ->assertJsonPath('data.lines.1', ['role' => 'detail', 'key_word' => '4,500'])
            ->assertJsonPath('data.lines.2.role', 'normal')
            ->assertJsonCount(1, 'data.frame_places');
        $this->assertSame(1, UsageRecord::where('user_id', $user->id)->where('action', UsageRecord::ACTION_AI_REQUEST)->count());

        $post(['lines' => []])->assertStatus(422);
        $post(['lines' => $lines, 'frames' => [['time' => 1, 'image' => base64_encode('not a picture')]]])->assertStatus(422)->assertJsonValidationErrors('frames.0.image');
        $post(['lines' => $lines, 'frames' => array_fill(0, 9, $frame)])->assertStatus(422)->assertJsonValidationErrors('frames');
    }

    public function test_auto_style_long_videos_are_sorted_in_batches(): void
    {
        [$user, $headers] = $this->userWithToken(['plan' => 'pro', 'plan_expires_at' => now()->addMonth()]);
        $lines = array_map(fn ($i) => ['start' => $i, 'end' => $i + 1, 'text' => 'line'], range(0, 200));

        $this->withHeaders($headers)->postJson('/api/video-editor/ai/auto-style', ['lines' => $lines])->assertOk()->assertJsonCount(201, 'data.lines');
        $this->assertSame(2, UsageRecord::where('user_id', $user->id)->where('action', UsageRecord::ACTION_AI_REQUEST)->count());
    }

    public function test_gemini_auto_style_sends_the_frames_and_keeps_only_valid_answers(): void
    {
        Http::fake(['*' => Http::response(['candidates' => [['content' => ['parts' => [['text' => json_encode([
            'mood' => 'angry', 'accent' => 'lime', 'background' => 'busy', 'place' => 'top', 'frame_places' => ['middle', 'left'],
            'important' => [
                ['number' => 1, 'role' => 'hook', 'key_word' => 'SALE'],
                ['number' => 2, 'role' => 'detail', 'key_word' => 'only Rs 500'],
                ['number' => 3, 'role' => 'detail', 'key_word' => 'missing'],
                ['number' => 9, 'role' => 'hook', 'key_word' => 'x'],
            ],
        ])]]]]]])]);
        $line = fn (string $text) => ['start' => 0.0, 'end' => 1.0, 'text' => $text];

        $answer = (new GeminiTextAssistant('key', 'gemini-test', 'https://ai.test'))->autoStyle(
            [$line('Big "sale" today'), $line('It is only Rs 500!'), $line('Come and see'), $line('Bye')],
            [['time' => 1.0, 'image' => 'AAAA'], ['time' => 5.0, 'image' => 'BBBB']],
        );

        $this->assertSame(['energetic', 'lime', 'busy', 'top', ['middle', 'top']], [$answer['mood'], $answer['accent'], $answer['background'], $answer['place'], $answer['frame_places']]);
        $this->assertSame([
            ['role' => 'hook', 'key_word' => 'sale'],
            ['role' => 'detail', 'key_word' => '500'],
            ['role' => 'detail', 'key_word' => ''],
            ['role' => 'normal', 'key_word' => ''],
        ], $answer['lines']);
        Http::assertSent(fn ($request) => $request['contents'][0]['parts'][2]['inline_data'] === ['mime_type' => 'image/jpeg', 'data' => 'AAAA']
            && count($request['contents'][0]['parts']) === 5);
    }
}

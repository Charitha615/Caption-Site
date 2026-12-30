<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Services\AI\SupportAssistant;
use App\Traits\ApiResponseTrait;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * The support chat, for visitors and signed-in users. Conversations are kept by the browser and
 * sent along with each question; nothing is stored here.
 */
class SupportChatController extends Controller
{
    use ApiResponseTrait;

    public function store(Request $request, SupportAssistant $assistant): JsonResponse
    {
        $validated = $request->validate([
            'messages' => ['required', 'array', 'list', 'min:1', 'max:'.config('support.chat.max_messages')],
            'messages.*.role' => ['required', 'in:user,assistant'],
            'messages.*.text' => ['required', 'string', 'max:4000'],
        ]);
        $last = $validated['messages'][array_key_last($validated['messages'])];
        abort_unless($last['role'] === 'user', 422, 'Write a message first.');
        abort_if(mb_strlen($last['text']) > config('support.chat.max_characters'), 422, 'That message is too long. Please shorten it.');

        return $this->successResponse(['reply' => $assistant->reply($validated['messages'], $request->user('sanctum'))], 'Reply');
    }
}

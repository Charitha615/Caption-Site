<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Tutorial;
use App\Traits\ApiResponseTrait;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/** The Learn page: how-to videos for signed-in users, managed by admins on the same page. */
class TutorialController extends Controller
{
    use ApiResponseTrait;

    /** Published videos; admins also get the hidden ones. */
    public function index(Request $request): JsonResponse
    {
        $tutorials = Tutorial::query()
            ->when(! $request->user()->isAdmin(), fn ($q) => $q->where('is_published', true))
            ->orderBy('sort_order')->orderBy('id')->get();

        return $this->successResponse(['tutorials' => $tutorials->map(fn (Tutorial $t) => $this->present($t))], 'Tutorials retrieved');
    }

    public function store(Request $request): JsonResponse
    {
        $tutorial = new Tutorial($this->validated($request));
        $tutorial->created_by = $request->user()->id;
        $tutorial->save();

        return $this->successResponse(['tutorial' => $this->present($tutorial)], 'Tutorial added', 201);
    }

    public function update(Request $request, Tutorial $tutorial): JsonResponse
    {
        $tutorial->update($this->validated($request));

        return $this->successResponse(['tutorial' => $this->present($tutorial)], 'Tutorial updated');
    }

    /** Removes it from the Learn page. The video stays on YouTube. */
    public function destroy(Tutorial $tutorial): JsonResponse
    {
        $tutorial->delete();

        return $this->successResponse(null, 'Tutorial deleted');
    }

    private function validated(Request $request): array
    {
        $data = $request->validate([
            'title' => ['required', 'string', 'max:150'],
            'description' => ['nullable', 'string', 'max:2000'],
            'category' => ['required', Rule::in(Tutorial::CATEGORIES)],
            'youtube_url' => ['required', 'string', 'max:500'],
            'sort_order' => ['nullable', 'integer', 'min:0', 'max:100000'],
            'is_published' => ['nullable', 'boolean'],
        ]);
        $id = Tutorial::youtubeId($data['youtube_url']);
        if ($id === null) {
            throw ValidationException::withMessages(['youtube_url' => 'Paste a YouTube video link, like https://youtu.be/…']);
        }

        return [
            'title' => trim($data['title']),
            'description' => trim((string) ($data['description'] ?? '')) ?: null,
            'category' => $data['category'],
            'youtube_id' => $id,
            'sort_order' => (int) ($data['sort_order'] ?? 0),
            'is_published' => (bool) ($data['is_published'] ?? true),
        ];
    }

    private function present(Tutorial $tutorial): array
    {
        return $tutorial->only(['uuid', 'title', 'description', 'category', 'youtube_id', 'sort_order', 'is_published']);
    }
}

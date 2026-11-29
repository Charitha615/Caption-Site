<?php

namespace App\Services\AI;

use App\Exceptions\AIProviderException;

/** Text to speech for voice-overs. */
interface SpeechSynthesizerInterface
{
    public function model(): ?string;

    /**
     * Spoken audio for `$text` as WAV bytes.
     *
     * @throws AIProviderException
     */
    public function speak(string $text, string $voice, string $style = ''): string;

    /**
     * A conversation between one or two speakers as WAV bytes.
     *
     * @param  list<array{name: string, voice: string, style?: string|null}>  $speakers
     * @param  list<array{speaker: string, text: string, style?: string|null}>  $turns
     *
     * @throws AIProviderException
     */
    public function speakDialogue(array $speakers, array $turns): string;

    /**
     * Voices that can be chosen.
     *
     * @return list<array{id: string, name: string, description: string, gender: string|null}>
     */
    public function voices(): array;
}

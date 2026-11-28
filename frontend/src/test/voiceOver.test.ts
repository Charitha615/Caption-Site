import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeVoiceOver, splitSpeechText, SPEECH_PART_CHARS } from '../features/videoEditor/ai/voiceOver';
import { aiService } from '../features/videoEditor/ai/aiService';

const squash = (s: string) => s.replace(/\s+/g, '');

describe('Voice-over of any length', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('keeps short text as one request', () => {
    expect(splitSpeechText('  ආයුබෝවන්! අද අපි බලමු.  ')).toEqual(['ආයුබෝවන්! අද අපි බලමු.']);
    expect(splitSpeechText('   ')).toEqual([]);
  });

  it('cuts long text at sentence ends, within the limit, without losing a word', () => {
    const sentence = 'මේ තමයි අපේ ගමේ ලස්සනම තැන, [laughs] ඔයාලත් එන්න! ';
    const text = sentence.repeat(120) + '. . Last line?';
    const parts = splitSpeechText(text);
    expect(parts.length).toBeGreaterThan(1);
    parts.forEach((p) => expect(p.length).toBeLessThanOrEqual(SPEECH_PART_CHARS));
    parts.slice(0, -1).forEach((p) => expect(p).toMatch(/[!.?]$/));
    expect(squash(parts.join(' '))).toBe(squash(text));
  });

  it('cuts one very long sentence at spaces, and text with no spaces anywhere', () => {
    const words = 'word '.repeat(1000).trim();
    const parts = splitSpeechText(words, 100);
    parts.forEach((p) => expect(p.length).toBeLessThanOrEqual(100));
    expect(squash(parts.join(' '))).toBe(squash(words));

    const blob = 'x'.repeat(250);
    expect(splitSpeechText(blob, 100)).toEqual(['x'.repeat(100), 'x'.repeat(100), 'x'.repeat(50)]);
  });

  it('speaks each part in order and reports progress', async () => {
    const speech = vi.spyOn(aiService, 'speech').mockResolvedValue(new Blob(['wav'], { type: 'audio/wav' }));
    const progress = vi.fn();
    const blob = await makeVoiceOver('Hello there.', 'Kore', '', progress);
    expect(speech).toHaveBeenCalledOnce();
    expect(speech).toHaveBeenCalledWith('Hello there.', 'Kore', '');
    expect(blob.size).toBe(3);
    expect(progress).toHaveBeenLastCalledWith({ done: 1, total: 1 });
  });
});

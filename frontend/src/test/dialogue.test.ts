import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeDialogue, parseScript, splitDialogue } from '../features/videoEditor/ai/dialogue';
import { aiService, type DialogueSpeaker } from '../features/videoEditor/ai/aiService';

const cast: DialogueSpeaker[] = [
  { name: 'Host', voice: 'Puck', style: '' },
  { name: 'නිමල්', voice: 'Kore', style: 'calm' },
  { name: 'Maya', voice: 'Leda' },
];

describe('Conversation voice-over', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('reads "Name: line" turns, any case, with lines that continue a turn', () => {
    const parsed = parseScript('host: Welcome!\nනිමල්：ආයුබෝවන්.\nFirst: thanks for inviting me.\n\nMAYA: Hi', cast);
    expect(parsed.turns).toEqual([
      { speaker: 'Host', text: 'Welcome!' },
      { speaker: 'නිමල්', text: 'ආයුබෝවන්.\nFirst: thanks for inviting me.' },
      { speaker: 'Maya', text: 'Hi' },
    ]);
    // "First:" looks like a label but isn't in the cast, so the user is told.
    expect(parsed.unknownNames).toEqual(['First']);
    expect(parsed.orphanText).toBe('');
  });

  it('flags text before the first speaker and drops empty turns', () => {
    const parsed = parseScript('Intro words\nHost:\nMaya: Hello', cast);
    expect(parsed.orphanText).toBe('Intro words');
    expect(parsed.turns).toEqual([{ speaker: 'Maya', text: 'Hello' }]);
  });

  it('groups turns into parts of at most two speakers and the character limit', () => {
    const turns = [
      { speaker: 'Host', text: 'a' },
      { speaker: 'Maya', text: 'b' },
      { speaker: 'Host', text: 'c' },
      { speaker: 'නිමල්', text: 'd' }, // a third voice starts a new part
      { speaker: 'Maya', text: 'e' },
    ];
    expect(splitDialogue(turns)).toEqual([turns.slice(0, 3), turns.slice(3)]);

    const long = [{ speaker: 'Host', text: 'One. '.repeat(30).trim() }, { speaker: 'Maya', text: 'Two.' }];
    const parts = splitDialogue(long, 60);
    parts.forEach((p) => expect(p.reduce((n, t) => n + t.text.length, 0)).toBeLessThanOrEqual(60));
    expect(parts.flat().map((t) => t.text).join(' ').replace(/\s+/g, ' ')).toBe(`${long[0]!.text} Two.`);
  });

  it('sends each part with only its own speakers and their styles, in order', async () => {
    const dialogue = vi.spyOn(aiService, 'dialogue').mockResolvedValue(new Blob(['wav'], { type: 'audio/wav' }));
    const progress = vi.fn();
    await makeDialogue(cast, [{ speaker: 'නිමල්', text: 'ආයුබෝවන්' }, { speaker: 'Host', text: 'Hi' }], progress);

    expect(dialogue).toHaveBeenCalledOnce();
    expect(dialogue).toHaveBeenCalledWith(
      [{ name: 'නිමල්', voice: 'Kore', style: 'calm' }, { name: 'Host', voice: 'Puck' }],
      [{ speaker: 'නිමල්', text: 'ආයුබෝවන්' }, { speaker: 'Host', text: 'Hi' }],
    );
    expect(progress).toHaveBeenLastCalledWith({ done: 1, total: 1 });
    await expect(makeDialogue(cast, [])).rejects.toThrow('Write some lines');
  });
});

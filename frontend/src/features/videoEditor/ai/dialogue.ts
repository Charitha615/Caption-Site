import { aiService, type DialogueSpeaker, type DialogueTurn } from './aiService';
import { SPEECH_PART_CHARS, joinWavs, splitSpeechText, type VoiceOverProgress } from './voiceOver';

/**
 * Conversation voice-overs: a cast of characters, each with their own voice, and a script of
 * "Name: line" turns. Gemini speaks at most two speakers per request, so the script is cut into
 * parts of consecutive turns with at most two speakers (and a comfortable length), each part is
 * spoken as a natural back-and-forth, and the parts are joined into one WAV.
 */

/** Most characters in one conversation. */
export const MAX_CAST = 6;

/** Gemini's multi-speaker limit per request (the server checks it too). */
export const SPEAKERS_PER_PART = 2;

export interface ParsedScript {
  turns: DialogueTurn[];
  /** Words before a colon that are not in the cast; those lines were read as part of the line above. */
  unknownNames: string[];
  /** Text before the first named line, which no one says. */
  orphanText: string;
}

const LABEL = /^\s*([^:：\n]{1,40}?)\s*[:：]\s?(.*)$/u;
const key = (name: string) => name.trim().toLocaleLowerCase();

/**
 * Reads "Name: line" turns. A line without a cast name continues the turn above, so a speech can
 * run over several lines, and a colon inside a sentence ("First: thanks…") is not taken as a speaker.
 */
export function parseScript(script: string, cast: DialogueSpeaker[]): ParsedScript {
  const names = new Map(cast.filter((c) => c.name.trim()).map((c) => [key(c.name), c.name]));
  const turns: DialogueTurn[] = [];
  const unknown = new Set<string>();
  let orphan = '';
  for (const raw of script.split('\n')) {
    const match = LABEL.exec(raw);
    const speaker = match ? names.get(key(match[1]!)) : undefined;
    if (match && speaker) {
      turns.push({ speaker, text: match[2]!.trim() });
      continue;
    }
    // Looks like a label ("Kamal:"), but no one in the cast has that name.
    if (match && match[1]!.trim().split(/\s+/).length <= 3) unknown.add(match[1]!.trim());
    const last = turns.at(-1);
    if (last) last.text = `${last.text}\n${raw}`.trim();
    else orphan = `${orphan}\n${raw}`.trim();
  }
  return { turns: turns.filter((t) => t.text.trim()), unknownNames: [...unknown], orphanText: orphan };
}

/**
 * Consecutive turns grouped into parts that one request can speak: at most two speakers and
 * `max` characters each. A single turn longer than `max` is cut at sentence ends.
 */
export function splitDialogue(turns: DialogueTurn[], max = SPEECH_PART_CHARS): DialogueTurn[][] {
  const parts: DialogueTurn[][] = [];
  let current: DialogueTurn[] = [];
  let chars = 0;
  for (const turn of turns) {
    for (const text of splitSpeechText(turn.text, max)) {
      const speakers = new Set(current.map((t) => t.speaker)).add(turn.speaker);
      if (current.length && (speakers.size > SPEAKERS_PER_PART || chars + text.length > max)) {
        parts.push(current);
        current = [];
        chars = 0;
      }
      current.push({ speaker: turn.speaker, text });
      chars += text.length;
    }
  }
  if (current.length) parts.push(current);
  return parts;
}

/** Speaks a conversation as one WAV, part by part, in order. */
export async function makeDialogue(
  cast: DialogueSpeaker[],
  turns: DialogueTurn[],
  onProgress: (p: VoiceOverProgress) => void = () => undefined,
): Promise<Blob> {
  const parts = splitDialogue(turns);
  if (parts.length === 0) throw new Error('Write some lines for the characters to say.');
  const byName = new Map(cast.map((c) => [c.name, c]));
  onProgress({ done: 0, total: parts.length });
  const blobs: Blob[] = [];
  for (const part of parts) {
    // The part's speakers, in order of first line; style is only sent when set.
    const speakers = [...new Set(part.map((t) => t.speaker))].map((name) => {
      const { voice, style } = byName.get(name)!;
      return style?.trim() ? { name, voice, style: style.trim() } : { name, voice };
    });
    blobs.push(await aiService.dialogue(speakers, part));
    onProgress({ done: blobs.length, total: parts.length });
  }
  return blobs.length === 1 ? blobs[0]! : joinWavs(blobs);
}

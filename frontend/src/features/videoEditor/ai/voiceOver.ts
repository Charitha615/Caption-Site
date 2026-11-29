import { encodeWav } from '../audio';
import { aiService } from './aiService';

/**
 * Voice-overs of any length. One speech request makes only so much audio (and the server takes at
 * most 3000 characters), so long text is cut at sentence ends into parts, each part is spoken, and
 * the parts are joined into one WAV with a short breath between them.
 */

/** Characters per speech request: well inside the server's limit, and a comfortable length to speak. */
export const SPEECH_PART_CHARS = 1500;

/** Silence between joined parts, in seconds. */
const PART_GAP = 0.3;

/** Gemini speech comes back at 24 kHz. */
const OUTPUT_RATE = 24_000;

/** Packs pieces (with their spacing) into parts of at most `max` characters. */
function pack(pieces: string[], max: number): string[] {
  const parts: string[] = [];
  let current = '';
  for (const piece of pieces) {
    if (current && (current + piece).trim().length > max) {
      parts.push(current.trim());
      current = '';
    }
    current += piece;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

/** Cuts a piece longer than `max` at commas, then spaces, then anywhere. */
function cutLong(piece: string, max: number): string[] {
  if (piece.trim().length <= max) return [piece];
  for (const at of [/(?<=[,;:،])\s+/, /\s+/]) {
    const smaller = piece.split(at).filter(Boolean).map((p) => `${p} `);
    if (smaller.length > 1) return pack(smaller.flatMap((p) => cutLong(p, max)), max);
  }
  const out: string[] = [];
  for (let i = 0; i < piece.length; i += max) out.push(piece.slice(i, i + max));
  return out;
}

/** The text in speakable parts of at most `max` characters, cut at sentence ends where possible. */
export function splitSpeechText(text: string, max = SPEECH_PART_CHARS): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= max) return [clean];
  // Sentence ends: . ! ? … the Sinhala kunddaliya ෴, Indic danda । ॥, and line breaks. The spacing stays with the sentence.
  const sentences = (clean.match(/[^.!?…෴।॥\n]*(?:[.!?…෴।॥]+|\n+|$)\s*/gu) ?? [clean]).filter(Boolean);
  return pack(sentences.flatMap((s) => cutLong(s, max)), max);
}

export interface VoiceOverProgress {
  done: number;
  total: number;
}

async function decode(blob: Blob): Promise<AudioBuffer> {
  if (typeof OfflineAudioContext === 'undefined') throw new Error('This browser cannot join the voice-over parts.');
  return new OfflineAudioContext(1, 1, OUTPUT_RATE).decodeAudioData(await blob.arrayBuffer());
}

/** Joins spoken parts into one mono WAV. */
export async function joinWavs(blobs: Blob[]): Promise<Blob> {
  const buffers = await Promise.all(blobs.map(decode));
  const gap = Math.round(PART_GAP * OUTPUT_RATE);
  const length = buffers.reduce((n, b) => n + b.length, 0) + gap * (buffers.length - 1);
  const data = new Float32Array(length);
  let at = 0;
  buffers.forEach((b) => {
    data.set(b.getChannelData(0), at);
    at += b.length + gap;
  });
  return encodeWav({ numberOfChannels: 1, sampleRate: OUTPUT_RATE, length, getChannelData: () => data });
}

/** Speaks text of any length as one WAV file. */
export async function makeVoiceOver(
  text: string,
  voice: string,
  style: string,
  onProgress: (p: VoiceOverProgress) => void = () => undefined,
): Promise<Blob> {
  const parts = splitSpeechText(text);
  if (parts.length === 0) throw new Error('Write something for the voice to say.');
  onProgress({ done: 0, total: parts.length });
  const blobs: Blob[] = [];
  // One part at a time, in order: steady on the API limits, and a failure stops early.
  for (const part of parts) {
    blobs.push(await aiService.speech(part, voice, style));
    onProgress({ done: blobs.length, total: parts.length });
  }
  return blobs.length === 1 ? blobs[0]! : joinWavs(blobs);
}

import { FRAME_BYTES } from "../lib.mjs";

/** One 20 ms frame of a tone (loud) or near-silence. */
export function frame(level) {
  const pcm = Buffer.alloc(FRAME_BYTES);
  for (let i = 0; i < FRAME_BYTES / 2; i += 1) pcm.writeInt16LE(Math.round(Math.sin(i / 3) * level), i * 2);
  return pcm;
}

/** Speech-like sound: a gliding voice of changing timbre in syllables, never the same for two seeds. */
export function speech(ms, seed, pitch = 120) {
  let state = seed * 7919 + 1;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  const samples = ms * 24;
  const pcm = Buffer.alloc(samples * 2);
  let phase = 0;
  let syllable = { until: 0 };
  for (let i = 0; i < samples; i += 1) {
    if (i >= syllable.until) {
      const length = 24 * (120 + random() * 160);
      syllable = { from: i, until: i + length, pitch: pitch * (0.8 + random() * 0.6), parts: Array.from({ length: 12 }, () => random() ** 2) };
    }
    const at = (i - syllable.from) / (syllable.until - syllable.from);
    phase += (2 * Math.PI * syllable.pitch * (1 + 0.15 * at)) / 24_000;
    let value = 0;
    syllable.parts.forEach((part, n) => (value += part * Math.sin(phase * (n + 1) + n)));
    value += (random() - 0.5) * 0.6;
    pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, (value / 4) * Math.sin(Math.PI * at) ** 0.5)) * 14_000), i * 2);
  }
  return pcm;
}

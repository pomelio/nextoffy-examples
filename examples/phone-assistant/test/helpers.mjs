import { FRAME_BYTES } from "../lib.mjs";

/** One 20 ms frame of a tone (loud) or near-silence. */
export function frame(level) {
  const pcm = Buffer.alloc(FRAME_BYTES);
  for (let i = 0; i < FRAME_BYTES / 2; i += 1) pcm.writeInt16LE(Math.round(Math.sin(i / 3) * level), i * 2);
  return pcm;
}

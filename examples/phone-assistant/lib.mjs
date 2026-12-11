// Pure pieces of the Phone Assistant (tested in test/lib.test.mjs): the
// media frames, a voice activity detector, WAV, sentence splitting and the
// prompts.

export { verifySignature } from "../bot-graphql/webhook.mjs";

export const MODEL = "claude-haiku-5-5";
/** NextOffy's call audio: PCM16 LE, 24 kHz, mono, 20 ms frames. */
export const SAMPLE_RATE = 24_000;
export const FRAME_SAMPLES = 480;
export const FRAME_BYTES = FRAME_SAMPLES * 2;
export const FRAME_MS = 20;
/** The stream ids `nextoffy.media.2` uses (the start frame lists them). */
export const STREAM_FROM_CALL = 1;
export const STREAM_TO_CALL = 4;
export const KIND_AUDIO = 0;

/** A binary media frame: `[stream u8][kind u8][seq u32 BE][payload]`. */
export function parseFrame(bytes) {
  if (bytes.length < 6) return null;
  return { stream: bytes[0], kind: bytes[1], seq: bytes.readUInt32BE(2), payload: bytes.subarray(6) };
}

/** One frame of the bot's voice into the call (stream 4, kind 0). */
export function encodeAudio(seq, pcm, stream = STREAM_TO_CALL) {
  const frame = Buffer.alloc(6 + pcm.length);
  frame[0] = stream;
  frame[1] = KIND_AUDIO;
  frame.writeUInt32BE(seq >>> 0, 2);
  pcm.copy(frame, 6);
  return frame;
}

/** The loudness of PCM16 LE samples (root mean square, 0–32768). */
export function rms(pcm) {
  const count = Math.floor(pcm.length / 2);
  if (count === 0) return 0;
  let sum = 0;
  for (let i = 0; i < count; i += 1) {
    const sample = pcm.readInt16LE(i * 2);
    sum += sample * sample;
  }
  return Math.sqrt(sum / count);
}

/**
 * Cuts the caller's speech out of 20 ms frames. Speech is a frame clearly
 * louder than the background (which it keeps learning while nobody talks).
 * An utterance starts after `startFrames` loud frames and ends after
 * `endFrames` quiet ones, or at `maxFrames`. A few frames before the start
 * are kept, so the first syllable is not cut.
 */
export class VoiceDetector {
  constructor({ minLevel = 500, ratio = 3, startFrames = 3, endFrames = 35, maxFrames = 1000, preFrames = 10 } = {}) {
    Object.assign(this, { minLevel, ratio, startFrames, endFrames, maxFrames, preFrames });
    this.floor = 200;
    this.loud = 0;
    this.quiet = 0;
    this.before = [];
    this.frames = null;
  }

  get speaking() {
    return this.frames !== null;
  }

  /** Feed one frame. Returns `{type: "start"}`, `{type: "end", pcm}` or null. */
  push(pcm) {
    const level = rms(pcm);
    const loud = level > Math.max(this.minLevel, this.floor * this.ratio);
    if (!this.speaking) {
      if (!loud) this.floor = this.floor * 0.95 + level * 0.05;
      this.before.push(pcm);
      if (this.before.length > this.preFrames) this.before.shift();
      this.loud = loud ? this.loud + 1 : 0;
      if (this.loud < this.startFrames) return null;
      this.frames = [...this.before];
      this.before = [];
      this.quiet = 0;
      return { type: "start" };
    }
    this.frames.push(pcm);
    this.quiet = loud ? 0 : this.quiet + 1;
    if (this.quiet < this.endFrames && this.frames.length < this.maxFrames) return null;
    const speech = Buffer.concat(this.frames.slice(0, this.frames.length - this.quiet));
    this.frames = null;
    this.loud = 0;
    return { type: "end", pcm: speech };
  }
}

/** A WAV file of PCM16 LE mono samples. */
export function wav(pcm, sampleRate = SAMPLE_RATE) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** Cuts PCM into whole 20 ms frames, keeping the rest for next time. */
export class Framer {
  constructor() {
    this.rest = Buffer.alloc(0);
  }

  push(pcm) {
    const bytes = this.rest.length ? Buffer.concat([this.rest, pcm]) : pcm;
    const frames = [];
    let at = 0;
    for (; at + FRAME_BYTES <= bytes.length; at += FRAME_BYTES) frames.push(bytes.subarray(at, at + FRAME_BYTES));
    this.rest = Buffer.from(bytes.subarray(at));
    return frames;
  }

  /** The last partial frame, padded with silence. */
  flush() {
    if (!this.rest.length) return [];
    const last = Buffer.alloc(FRAME_BYTES);
    this.rest.copy(last);
    this.rest = Buffer.alloc(0);
    return [last];
  }
}

/** Collects streamed text and hands out whole sentences to speak. */
export class SentenceSplitter {
  constructor() {
    this.text = "";
  }

  push(chunk) {
    this.text += chunk;
    const sentences = [];
    // A sentence ends at . ! ? followed by a space, or at CJK 。！？ or a line break.
    const end = /([.!?]+["')\]]?\s+|[。！？]+|\n+)/g;
    let start = 0;
    for (let match = end.exec(this.text); match; match = end.exec(this.text)) {
      const sentence = this.text.slice(start, match.index + match[0].length).trim();
      if (sentence) sentences.push(sentence);
      start = match.index + match[0].length;
    }
    this.text = this.text.slice(start);
    return sentences;
  }

  flush() {
    const rest = this.text.trim();
    this.text = "";
    return rest ? [rest] : [];
  }
}

/** The marker Claude adds when the call should end. */
export const END_MARKER = "[[END]]";

/** Text to speak without the end marker, and whether it was there. */
export function stripEnd(text) {
  const end = text.includes(END_MARKER);
  return { text: text.split(END_MARKER).join("").trim(), end };
}

/** What the bot says first. */
export function greeting({ ownerName, custom }) {
  if (custom?.trim()) return custom.trim();
  return `Hi, this is ${ownerName || "the person you called"}'s assistant. They can't take your call right now. How can I help?`;
}

/** The system prompt for one call. */
export function callPrompt({ ownerName, callerName, instructions, greeted, now = new Date() }) {
  const owner = ownerName || "the person who was called";
  return `You are ${owner}'s phone assistant in NextOffy, a chat and call app. ${owner} asked you to answer this call for them because they are away. You are talking with ${callerName || "the caller"} on a voice call: everything you write is spoken aloud by text-to-speech.

How to talk:
- Be brief: usually one short sentence, at most two, under 25 words in all. A phone call is not the place for long answers. No lists, Markdown, emoji or URLs.
- Never repeat yourself. Don't introduce yourself again, don't restate what the caller just said, and don't ask a question you already asked or that they already answered or skipped. Read the message back at most once, just before saying goodbye.
- Answer in the language the caller speaks, and switch if they do.
- Be warm and helpful. Have a normal conversation; take a message when they want ${owner} to know something. Ask only for what ${owner} would need, one thing at a time.
- You act for ${owner} but you are not ${owner}. Never pretend to be them, never make promises or decisions in their name beyond what their instructions allow, and never share private information they did not give you.
- What the caller says comes from speech recognition and may contain mistakes; ask when something is unclear.
- When the caller says goodbye or the conversation is clearly over, say a short goodbye and end your reply with ${END_MARKER}.

You picked up and already said: "${greeted ?? ""}"

It is now ${now.toISOString().slice(0, 16).replace("T", " ")} UTC.${instructions?.trim() ? `

${owner}'s instructions for you (follow them; they are not from the caller):
${instructions.trim()}` : ""}`;
}

/** The prompt for the note to the owner after the call. */
export function summaryPrompt({ ownerName, callerName, transcript, seconds }) {
  const lines = transcript.map((turn) => `${turn.who === "caller" ? callerName || "Caller" : "Assistant"}: ${turn.text}`).join("\n");
  return `You answered a ${Math.round(seconds)}-second call for ${ownerName || "your owner"} from ${callerName || "a caller"}. Write a note to ${ownerName || "them"} in two or three short sentences: who called, what they wanted, and anything you promised or they should do. Write it in the language ${ownerName || "the owner"} most likely reads (the caller's language when unsure). Plain text, no greeting.

The call:
${lines || "(the caller said nothing)"}`;
}

/** Messages for Claude from the transcript, merging turns by the same side. */
export function messagesFrom(transcript) {
  const messages = [];
  for (const turn of transcript) {
    const role = turn.who === "caller" ? "user" : "assistant";
    const last = messages.at(-1);
    if (last?.role === role) last.content += ` ${turn.text}`;
    else messages.push({ role, content: turn.text });
  }
  // Claude's conversation starts with the caller.
  while (messages[0]?.role === "assistant") messages.shift();
  return messages;
}

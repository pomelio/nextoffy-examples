// Live speech to text with the owner's own ElevenLabs key: a WebSocket to
// Scribe Realtime that is open only while people talk. ElevenLabs charges
// for silence too, so after `idleMs` without speech it is closed, and opened
// again (with the last second of sound) when someone speaks.
//
// https://elevenlabs.io/docs/api-reference/speech-to-text/v-1-speech-to-text-realtime
//
// `CommitTranscriber` does the same with NextOffy's models and OpenAI's.

import WebSocket from "ws";

import { refused } from "../bot-ai/chat.mjs";
import { FRAME_BYTES, FRAME_MS, SAMPLE_RATE, guessLanguage, rms } from "./lib.mjs";

const URL_ = "wss://api.elevenlabs.io/v1/speech-to-text/realtime";
export const REALTIME_MODEL = "scribe_v2_realtime";
/** Sound is sent in pieces of this many 20 ms frames (ElevenLabs asks for 0.1 to 1 s). */
const CHUNK_FRAMES = 5;
/** Kept while the socket is closed: what was said just before it opened. */
const PRE_FRAMES = 1_000 / FRAME_MS;
/** Kept at most while it is being opened. */
const WAIT_FRAMES = 8_000 / FRAME_MS;
/** The errors that trying again does not solve, as HTTP answers. */
const FATAL = { auth_error: 401, quota_exceeded: 402, unaccepted_terms: 403 };
const TRIES = 5;

export function realtimeUrl() {
  const url = new URL(URL_);
  url.search = new URLSearchParams({
    model_id: REALTIME_MODEL,
    audio_format: `pcm_${SAMPLE_RATE}`,
    commit_strategy: "vad",
    vad_silence_threshold_secs: "0.7",
    include_language_detection: "true",
  }).toString();
  return url.href;
}

export class LiveTranscriber {
  /**
   * @param {object} options
   * @param {string} options.key the owner's ElevenLabs key
   * @param {(text: string) => void} options.onPartial the sentence so far
   * @param {(text: string, language: string) => void} options.onFinal a finished sentence
   * @param {(error: Error & {status?: number}) => void} options.onFailure it gave up
   */
  constructor({ key, name = "ElevenLabs", onPartial, onFinal, onFailure, log = () => {}, connect = (url, options) => new WebSocket(url, options), idleMs = 30_000, retryMs = 1_000 }) {
    Object.assign(this, { key, name, onPartial, onFinal, onFailure, log, connect, idleMs, retryMs });
    this.waiting = [];
    this.floor = 150;
    this.loud = 0;
    this.spokeAt = 0;
    this.tries = 0;
    this.socket = null;
    this.ready = false;
    this.stopped = false;
    this.settling = null;
  }

  /** One 20 ms frame of the room. */
  push(pcm) {
    if (this.stopped) return;
    const now = Date.now();
    const level = rms(pcm);
    const loud = level > Math.max(250, this.floor * 2.5);
    if (!loud) this.floor = this.floor * 0.95 + level * 0.05;
    this.loud = loud ? this.loud + 1 : 0;
    // Three loud frames are speech, not a click.
    if (this.loud >= 3) this.spokeAt = now;
    this.waiting.push(pcm);
    if (!this.socket) {
      if (this.loud >= 3 && !this.retry) this.open();
      const keep = this.retry ? WAIT_FRAMES : PRE_FRAMES;
      if (this.waiting.length > keep) this.waiting.splice(0, this.waiting.length - keep);
      return;
    }
    if (!this.ready) {
      if (this.waiting.length > WAIT_FRAMES) this.waiting.shift();
      return;
    }
    if (now - this.spokeAt > this.idleMs) {
      this.log("nobody spoke for a while: speech to text rests");
      this.close();
      return;
    }
    this.flush();
  }

  flush() {
    while (this.waiting.length >= CHUNK_FRAMES && this.ready) {
      const sound = Buffer.concat(this.waiting.splice(0, CHUNK_FRAMES));
      this.socket.send(JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: sound.toString("base64"), commit: false, sample_rate: SAMPLE_RATE }));
    }
  }

  open() {
    this.attach(this.connect(realtimeUrl(), { headers: { "xi-api-key": this.key } }));
  }

  attach(socket) {
    this.socket = socket;
    this.ready = false;
    socket.on("message", (data) => this.socket === socket && this.receive(data));
    socket.on("unexpected-response", (request, response) => {
      // Refused before the socket opened.
      response.resume?.();
      request.destroy?.();
      this.broke(socket, `${this.name} answered ${response.statusCode}`, response.statusCode);
    });
    socket.on("error", (error) => this.broke(socket, error.message));
    socket.on("close", () => this.broke(socket, "the connection closed"));
  }

  receive(data) {
    let message;
    try {
      message = JSON.parse(String(data));
    } catch {
      return;
    }
    switch (message.message_type) {
      case "session_started":
        this.ready = true;
        this.flush();
        return;
      case "partial_transcript":
        if (message.text?.trim()) this.onPartial(message.text.trim());
        return;
      case "committed_transcript":
        // The same sentence follows with its language; don't wait for long.
        this.settle();
        if (message.text?.trim()) this.settling = { text: message.text.trim(), timer: setTimeout(() => this.settle(), 400) };
        return;
      case "committed_transcript_with_timestamps":
        if (this.settling?.text === message.text?.trim()) this.settle(message.language_code);
        else if (message.text?.trim()) {
          this.settle();
          this.finished(message.text.trim(), message.language_code);
        }
        return;
      default:
        if (typeof message.error === "string") {
          this.broke(this.socket, `ElevenLabs ${message.message_type}: ${message.error.slice(0, 200)}`, FATAL[message.message_type]);
        }
    }
  }

  /** Hand on a sentence whose language was awaited. */
  settle(language) {
    const held = this.settling;
    if (!held) return;
    clearTimeout(held.timer);
    this.settling = null;
    this.finished(held.text, language);
  }

  finished(text, language) {
    // Words came back: it works.
    this.tries = 0;
    this.onFinal(text, language ?? "");
  }

  broke(socket, why, status) {
    if (this.socket !== socket || this.stopped) return;
    this.drop();
    this.settle();
    this.log(`speech to text: ${why}`);
    this.tries += 1;
    const fatal = [401, 402, 403, 404].includes(status);
    if (fatal || this.tries >= TRIES) {
      this.stop();
      this.onFailure(Object.assign(new Error(why), { status }));
      return;
    }
    this.retry = setTimeout(() => {
      this.retry = null;
      if (Date.now() - this.spokeAt < this.idleMs) this.open();
    }, this.retryMs * 2 ** (this.tries - 1));
  }

  drop() {
    const { socket } = this;
    this.socket = null;
    this.ready = false;
    if (socket) {
      socket.on("error", () => {});
      socket.close();
    }
  }

  /** Rest until someone speaks. */
  close() {
    this.settle();
    this.drop();
    this.waiting = [];
  }

  stop() {
    this.settle();
    this.stopped = true;
    clearTimeout(this.retry);
    this.drop();
    this.waiting = [];
  }
}

/** The end of a sentence: this long without speech. */
const SENTENCE_MS = 700;
/** A long one is cut at a breath after this long, and in any case a while later. */
const LONG_MS = 20_000;
const LONGEST_MS = 35_000;

/**
 * Live speech to text the way OpenAI and NextOffy do it: the server does not
 * notice pauses, so this says when a sentence is over (`commit`). Sound is
 * charged by the second, so between sentences nothing is sent.
 */
export class CommitTranscriber extends LiveTranscriber {
  /**
   * @param {object} options as for `LiveTranscriber`, without `key`, and:
   * @param {() => Promise<{url: string, headers: object}>} options.address
   * @param {object} options.session what `session.update` sets
   */
  constructor({ address, session, sentenceMs = SENTENCE_MS, ...options }) {
    super(options);
    Object.assign(this, { address, session, sentenceMs });
    /** When the sentence being sent began, or 0. */
    this.since = 0;
    this.partials = new Map();
  }

  open() {
    this.since = Date.now();
    this.partials.clear();
    // Getting the bot's pass takes a moment; meanwhile sound waits.
    const waiting = { on() {}, close() {} };
    this.socket = waiting;
    this.ready = false;
    this.address().then(
      ({ url, headers }) => this.socket === waiting && !this.stopped && this.attach(this.connect(url, { headers })),
      (error) => this.broke(waiting, error.message, error.status),
    );
  }

  flush() {
    if (!this.ready) return;
    const now = Date.now();
    if (!this.since) {
      if (this.loud < 3) {
        if (this.waiting.length > PRE_FRAMES) this.waiting.splice(0, this.waiting.length - PRE_FRAMES);
        return;
      }
      this.since = now;
    }
    const quiet = now - this.spokeAt;
    const long = now - this.since;
    const over = quiet >= this.sentenceMs || (long > LONG_MS && quiet > 200) || long > LONGEST_MS;
    while (this.waiting.length >= CHUNK_FRAMES || (over && this.waiting.length)) {
      this.socket.send(JSON.stringify({ type: "input_audio_buffer.append", audio: Buffer.concat(this.waiting.splice(0, CHUNK_FRAMES)).toString("base64") }));
    }
    if (!over) return;
    this.socket.send(JSON.stringify({ type: "input_audio_buffer.commit" }));
    this.since = 0;
  }

  receive(data) {
    let event;
    try {
      event = JSON.parse(String(data));
    } catch {
      return;
    }
    const item = event.item_id ?? "";
    switch (event.type) {
      case "session.created":
        this.socket.send(JSON.stringify({ type: "session.update", session: this.session }));
        this.ready = true;
        this.flush();
        return;
      case "conversation.item.input_audio_transcription.delta": {
        const text = (this.partials.get(item) ?? "") + (event.delta ?? "");
        this.partials.set(item, text);
        if (text.trim()) this.onPartial(text.trim());
        return;
      }
      case "conversation.item.input_audio_transcription.completed": {
        this.partials.delete(item);
        const text = String(event.transcript ?? "").trim();
        if (text) this.finished(text, event.languages?.[0]?.code ?? guessLanguage(text));
        return;
      }
      case "conversation.item.input_audio_transcription.failed":
        this.partials.delete(item);
        this.log(`speech to text: a sentence was lost (${event.error?.code ?? "unknown"})`);
        return;
      case "error": {
        const { code, message } = event.error ?? {};
        // A cough too short to be written down.
        if (/commit_empty/.test(code ?? "")) return;
        const error = refused(this.name, undefined, code, String(message ?? "").slice(0, 200));
        this.broke(this.socket, error.message, error.status);
      }
    }
  }
}

/** Silence in place of sound that must not be transcribed (the bot's own voice coming back). */
export const SILENCE = Buffer.alloc(FRAME_BYTES);

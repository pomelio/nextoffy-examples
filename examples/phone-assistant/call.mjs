// One call the assistant answered: the `nextoffy.media.2` socket NextOffy
// opened to the bot after `calls.answer`.
//
//   the caller's voice ─► VoiceDetector ─► speech to text ─► Claude ─┐
//   the call ◄── 20 ms frames on stream 4 ◄── text to speech ◄───────┘
//
// NextOffy sends the call's sound without the bot's own voice (mix-minus),
// so the bot never hears itself. When the caller talks over the bot, the
// bot stops speaking and listens (barge-in).

import { readFileSync } from "node:fs";
import {
  FRAME_MS,
  Framer,
  KIND_AUDIO,
  SAMPLE_RATE,
  SentenceSplitter,
  STREAM_FROM_CALL,
  STREAM_TO_CALL,
  VoiceDetector,
  callPrompt,
  encodeAudio,
  greeting,
  messagesFrom,
  parseFrame,
  stripEnd,
  takeLanguage,
  summaryPrompt,
} from "./lib.mjs";
import { serviceText } from "./problems.mjs";
const personalGreetings = JSON.parse(readFileSync(new URL("./call-locales.json", import.meta.url), "utf8"));

/** Speech shorter than this is a cough or a click, not a turn. */
const MIN_SPEECH_MS = 300;
/** Hang up after this long without hearing the caller. */
const SILENCE_MS = 60_000;
/** The longest call the assistant holds. */
const MAX_CALL_MS = 10 * 60_000;
/** How far ahead of real time frames are sent (NextOffy buffers a little). */
const LEAD_MS = 60;

/** Sends queued 20 ms frames into the call in real time. */
export class Player {
  constructor(send, stream = STREAM_TO_CALL) {
    this.send = send;
    this.stream = stream;
    this.queue = [];
    this.seq = 0;
    this.next = 0;
    this.waiting = [];
    this.timer = setInterval(() => this.tick(), 10);
  }

  get busy() {
    return this.queue.length > 0;
  }

  enqueue(frames) {
    if (!this.queue.length) this.next = Math.max(this.next, performance.now());
    this.queue.push(...frames);
  }

  tick() {
    const now = performance.now();
    while (this.queue.length && this.next <= now + LEAD_MS) {
      this.send(encodeAudio(this.seq++, this.queue.shift(), this.stream));
      this.next += FRAME_MS;
    }
    if (!this.queue.length) {
      for (const resolve of this.waiting.splice(0)) resolve();
    }
  }

  /** Drop what has not been said yet. */
  clear() {
    this.queue = [];
  }

  /** Resolves once everything queued has been sent. */
  drained() {
    return this.queue.length ? new Promise((resolve) => this.waiting.push(resolve)) : Promise.resolve();
  }

  stop() {
    clearInterval(this.timer);
    this.clear();
    for (const resolve of this.waiting.splice(0)) resolve();
  }
}

/** Enough to tell the language by: three words, or six Chinese, Japanese or Korean characters. */
export function fullSentence(text) {
  const cjk = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)?.length ?? 0;
  return cjk >= 6 || text.trim().split(/\s+/).length >= 3;
}

export class PhoneCall {
  /**
   * @param {object} options
   * @param {import("ws").WebSocket} options.ws the media socket
   * @param {object} options.start its start frame
   * @param {string} [options.callerName] from `call.ringing`
   * @param {object} options.own the owner's settings (keys, model, voice, greeting, instructions)
   * @param {(text: string, signal: AbortSignal) => AsyncIterable<string>} options.think streams Claude's reply
   * @param {(prompt: string) => Promise<string>} options.write one short answer from Claude
   * @param {(pcm: Buffer, signal: AbortSignal, language?: string) => Promise<{text: string, language: string} | string>} options.transcribe
   * @param {(text: string, signal: AbortSignal) => AsyncIterable<Buffer>} options.speak
   * @param {(text: string, signal: AbortSignal) => AsyncIterable<Buffer>} [options.greet] speaks the greeting (from a cache), else `speak`
   * @param {boolean} [options.cardOnly] return model responses without generating or sending speech
   * @param {(name: string, params: object) => Promise<unknown>} options.command a NextOffy bot command
   * @param {(line: string) => void} [options.said] keeps what was said (`log` never gets names or words)
   */
  constructor({ ws, start, callerName, own, think, write, transcribe, speak, greet, command, cardOnly = false, log = () => {}, said = () => {}, pickup = { wait: 2_000, lead: 500 } }) {
    Object.assign(this, { ws, own, think, write, transcribe, speak, greet: greet ?? speak, command, cardOnly, log, said, pickup });
    // The caller's audio arriving means their side of the call is connected.
    this.connected = new Promise((resolve) => (this.onConnected = resolve));
    // The greeting's language until the caller's first full sentence settles it.
    this.locale = String(start.owner?.language || own.language || "");
    this.language = this.locale.split(/[-_]/)[0].toLowerCase();
    this.settled = false;
    this.installation = start.installation;
    this.personal = start.personal_call === true;
    this.call = start.meeting;
    this.ownerName = start.owner?.name ?? "";
    this.callerName = callerName ?? "";
    const streams = Array.isArray(start.streams) ? start.streams : [];
    this.from = streams.find((s) => s.kind === "audio" && s.direction === "from_meeting")?.id ?? STREAM_FROM_CALL;
    const to = streams.find((s) => s.kind === "audio" && s.direction === "to_meeting")?.id ?? STREAM_TO_CALL;
    this.player = new Player((frame) => this.ws.readyState === 1 && this.ws.send(frame), to);
    this.detector = new VoiceDetector();
    this.transcript = [];
    this.startedAt = Date.now();
    this.heardAt = Date.now();
    this.turn = null;
    this.ended = false;
    this.leaving = false;
    /** The first service failure of this call, for the owner's note. */
    this.problem = null;
    this.timer = setInterval(() => this.watch(), 1_000);
    ws.on("message", (data, isBinary) => (isBinary ? this.onAudio(data) : this.onText(data)));
    ws.on("close", () => this.finish("closed"));
    ws.on("error", (error) => this.log(`media socket: ${error.message}`));
  }

  /** Pick up: say hello. */
  async begin() {
    if (this.cardOnly) return;
    const locale = /^zh[-_](tw|hk|mo|hant)/i.test(this.locale) ? "zh-TW" : this.language;
    const hello = this.personal
      ? (personalGreetings.personal[locale] ?? personalGreetings.personal.en)
      : greeting({ ownerName: this.ownerName, custom: this.own.greeting, language: this.locale || this.language });
    this.greeted = hello;
    this.log("answered a call");
    this.said(`answered a call from ${this.callerName || "someone"}`);
    this.transcript.push({ who: "assistant", text: hello });
    this.turn = new AbortController();
    // Audio sent before the caller's phone is connected is lost (they'd hear
    // only the end of the greeting), so wait for their audio, then a moment.
    const asked = Date.now();
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.());
    const heard = await Promise.race([this.connected.then(() => true), pause(this.pickup.wait).then(() => false)]);
    await pause(this.pickup.lead);
    this.log(`greeting after ${Date.now() - asked} ms${heard ? "" : " (no audio from the caller yet)"}`);
    try {
      await this.say(hello, this.turn.signal, this.greet);
    } catch (error) {
      if (!this.turn.signal.aborted) this.fault("ElevenLabs", error, "greeting failed");
    }
  }

  onText(data) {
    let message;
    try {
      message = JSON.parse(String(data));
    } catch {
      return;
    }
    if (message.type === "stop") this.finish(message.reason ?? "stopped");
  }

  onAudio(data) {
    if (this.ended) return;
    const frame = parseFrame(data);
    if (!frame || frame.stream !== this.from || frame.kind !== KIND_AUDIO) return;
    this.onConnected();
    const found = this.detector.push(frame.payload);
    if (!found) return;
    this.heardAt = Date.now();
    if (found.type === "start") {
      // Barge-in: stop talking and listen.
      if (this.player.busy && !this.leaving) {
        this.turn?.abort();
        this.player.clear();
      }
      return;
    }
    if (found.pcm.length / 2 / 24 < MIN_SPEECH_MS || this.leaving) return;
    this.answer(found.pcm).catch((error) => this.log(`turn failed: ${error.message}`));
  }

  /** A service failed: log it, and keep the first for the owner's note. */
  fault(service, error, what) {
    this.log(`${what}: ${error.message}`);
    // Anthropic says "out of credit" with a 400.
    this.problem ??= { service, status: /credit balance/i.test(error.message) ? 402 : error.status };
  }

  /** One turn: understand the caller, think, and speak the reply. */
  async answer(pcm) {
    this.turn?.abort();
    const turn = new AbortController();
    this.turn = turn;
    const { signal } = turn;
    const heard = Date.now();
    // Short replies (under 1.2 s) are where speech recognition mislabels the language, so
    // they're heard in the call's language; a full sentence is detected
    // freely, so a caller asking for another language comes through.
    const short = pcm.length < SAMPLE_RATE * 2 * 1.2;
    const result = await this.transcribe(pcm, signal, short ? this.language || undefined : undefined).catch((error) => {
      if (!signal.aborted) this.fault("ElevenLabs", error, "speech to text failed");
      return "";
    });
    const text = typeof result === "string" ? result : result.text;
    if (signal.aborted || !text) return;
    // One language for the whole call: the caller's first full sentence sets it.
    if (!this.settled && result.language && fullSentence(text)) {
      this.settled = true;
      this.language = result.language;
      this.log(`the call's language: ${this.language}`);
    }
    this.transcript.push({ who: "caller", text });
    this.log(`caller: ${Date.now() - heard} ms to text`);
    this.said(`caller: ${text}`);
    if (this.cardOnly) {
      try {
        let answer = "";
        for await (const chunk of this.think(this.prompt(), signal)) answer += chunk;
        if (!signal.aborted && answer.trim()) this.transcript.push({ who: "assistant", text: answer.trim() });
      } catch (error) {
        if (!signal.aborted) this.fault("Anthropic (Claude)", error, "reply failed");
      }
      return;
    }
    const splitter = new SentenceSplitter();
    let spoken = "";
    let end = false;
    let speaking = Promise.resolve();
    let firstAt = 0;
    let unspoken = false;
    const queue = (sentence) => {
      const asked = takeLanguage(sentence);
      if (asked.language && asked.language !== this.language) {
        this.language = asked.language;
        this.log(`the caller asked for another language: ${this.language}`);
      }
      const part = stripEnd(asked.text);
      end ||= part.end;
      if (!part.text) return;
      // Never rejects: a turn cut short by the caller is not awaited.
      speaking = speaking.then(async () => {
        if (signal.aborted || unspoken) return;
        if (!firstAt) firstAt = Date.now();
        try {
          await this.say(part.text, signal);
          spoken += `${spoken ? " " : ""}${part.text}`;
        } catch (error) {
          unspoken = true;
          if (!signal.aborted) this.fault("ElevenLabs", error, "speaking failed");
        }
      });
    };
    try {
      for await (const chunk of this.think(this.prompt(), signal)) {
        for (const sentence of splitter.push(chunk)) queue(sentence);
      }
      for (const sentence of splitter.flush()) queue(sentence);
      await speaking;
    } catch (error) {
      if (!signal.aborted) this.fault("Anthropic (Claude)", error, "reply failed");
    }
    if (spoken) this.transcript.push({ who: "assistant", text: spoken });
    if (signal.aborted) return;
    this.log(`assistant: ${firstAt ? firstAt - heard : "?"} ms to first words${end ? " [end]" : ""}`);
    this.said(`assistant: ${spoken}${end ? " [end]" : ""}`);
    if (end) {
      await this.player.drained();
      await this.leave("goodbye");
    }
  }

  prompt() {
    return {
      system: this.personal
        ? `You are a voice assistant speaking directly with your owner ${this.ownerName}. Respond naturally and concisely in their language. ${this.own.instructions || ""}`
        : callPrompt({ ownerName: this.ownerName, callerName: this.callerName, instructions: this.own.instructions, greeted: this.greeted }),
      messages: messagesFrom(this.transcript),
    };
  }

  /** Speak a sentence into the call. */
  async say(text, signal, voice = this.speak) {
    const framer = new Framer();
    for await (const pcm of voice(text, signal)) {
      if (signal.aborted) return;
      this.player.enqueue(framer.push(pcm));
    }
    if (!signal.aborted) this.player.enqueue(framer.flush());
  }

  watch() {
    if (this.ended || this.leaving) return;
    // The owner controls the duration of their own conversation.
    if (this.personal) return;
    const now = Date.now();
    if (now - this.startedAt > MAX_CALL_MS) this.leave("too_long");
    else if (now - this.heardAt > SILENCE_MS && !this.player.busy) this.leave("silence");
  }

  /** Hang up (NextOffy then closes the socket). */
  async leave(why) {
    if (this.leaving || this.ended) return;
    this.leaving = true;
    this.log(`hanging up (${why})`);
    try {
      if (!this.personal) await this.command("calls.leave", { installation: this.installation, call: this.call });
    } catch (error) {
      this.log(`calls.leave failed: ${error.message}`);
    }
    this.finish(why);
  }

  /** The call is over: stop, and tell the owner what happened. */
  finish(why) {
    if (this.ended) return;
    this.ended = true;
    clearInterval(this.timer);
    this.turn?.abort();
    this.player.stop();
    if (this.ws.readyState === 1) this.ws.close(1000);
    const seconds = (Date.now() - this.startedAt) / 1000;
    this.log(`call ended (${why}) after ${Math.round(seconds)} s`);
    this.done = this.personal ? Promise.resolve() : this.report(seconds).catch((error) => this.log(`note to the owner failed: ${error.message}`));
  }

  async report(seconds) {
    const said = this.transcript.filter((turn) => turn.who === "caller").map((turn) => turn.text);
    let note = "They hung up without saying anything.";
    if (said.length) {
      const summary = (await this.write(summaryPrompt({ ownerName: this.ownerName, callerName: this.callerName, transcript: this.transcript, seconds })).catch((error) => {
        this.fault("Anthropic (Claude)", error, "summary failed");
        return "";
      })).trim();
      // Without a summary, pass on what they said.
      note = summary || `They said: ${said.join(" ").slice(0, 600)}`;
    }
    const title = `📞 ${this.callerName || "Someone"} called (${Math.max(1, Math.round(seconds))} s)`;
    await this.command("owner.notify", { installation: this.installation, text: `${title}\n\n${note}${this.problem ? `\n\n${serviceText(this.locale, this.problem)}` : ""}` });
  }
}

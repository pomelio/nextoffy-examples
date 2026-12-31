// One call the assistant answered: the `nextoffy.media.2` socket NextOffy
// opened to the bot after `calls.answer`.
//
//   the caller's voice ─► VoiceDetector ─► speech to text ─► Claude ─┐
//   the call ◄── 20 ms frames on stream 4 ◄── text to speech ◄───────┘
//
// NextOffy sends the call's sound without the bot's own voice (mix-minus),
// but the caller's phone may send the bot's voice back: `EchoGuard` tells it
// from the caller's. When the caller talks over the bot, the bot holds and
// listens (barge-in); if it was nothing, it finishes its sentence.

import { EchoGuard } from "./echo.mjs";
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
  farewell,
  goodbye,
  greeting,
  messagesFrom,
  parseFrame,
  stripEnd,
  courtesy,
  languageCode,
  languageRule,
  otherLanguage,
  takeLanguage,
  summaryPrompt,
} from "./lib.mjs";
import { serviceText } from "./problems.mjs";
import { speechKey } from "./speech.mjs";

/** Speech shorter than this is a cough or a click, not a turn. */
const MIN_SPEECH_MS = 300;
/** Hang up after this long without hearing the caller. */
const SILENCE_MS = 60_000;
/** The longest call the assistant holds. */
const MAX_CALL_MS = 10 * 60_000;
/** How far ahead of real time frames are sent (NextOffy buffers a little). */
const LEAD_MS = 60;
/** This much speech (20 ms frames) is the caller talking, not a cough: the bot then stops to listen. */
const TALKING_FRAMES = 15;
/** While its own voice may be coming back, long enough to be sure whose it is. */
const TALKING_OVER_FRAMES = 25;
/** After the last word, before hanging up: what was sent is still being played. */
const GOODBYE_MS = 250;

/** Sends queued 20 ms frames into the call in real time. */
export class Player {
  constructor(send, stream = STREAM_TO_CALL) {
    this.send = send;
    this.stream = stream;
    this.queue = [];
    this.seq = 0;
    this.next = 0;
    this.waiting = [];
    this.paused = false;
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
    while (!this.paused && this.queue.length && this.next <= now + LEAD_MS) {
      const pcm = this.queue.shift();
      this.send(encodeAudio(this.seq++, pcm, this.stream), pcm, this.next);
      this.next += FRAME_MS;
    }
    if (!this.queue.length) {
      for (const resolve of this.waiting.splice(0)) resolve();
    }
  }

  /** Hold what is queued (the caller is talking). */
  pause() {
    this.paused = true;
  }

  /** Go on from where it was held. */
  resume() {
    if (!this.paused) return;
    this.paused = false;
    this.next = Math.max(this.next, performance.now());
  }

  /** Drop what has not been said yet. */
  clear() {
    this.queue = [];
  }

  /** Resolves once everything queued has been sent (or dropped). */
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

/** Whether `text` was said by the bot itself (`words`: its latest sentences). */
export function ownWords(text, words) {
  const plain = (said) => speechKey(said).replaceAll(" ", "");
  const heard = plain(text);
  return heard.length > 0 && plain(words.join(" ")).includes(heard);
}

export class PhoneCall {
  /**
   * @param {object} options
   * @param {import("ws").WebSocket} options.ws the media socket
   * @param {object} options.start its start frame
   * @param {string} [options.callerName] from `call.ringing`
   * @param {object} options.own the owner's settings (keys, model, voice, greeting, instructions)
   * @param {{talk: string, hear: string, speak: string}} [options.services] the providers' names, for the owner's note
   * @param {(text: string, signal: AbortSignal) => AsyncIterable<string>} options.think streams the model's reply
   * @param {(prompt: string) => Promise<string>} options.write one short answer from the model
   * @param {(pcm: Buffer, signal: AbortSignal, language?: string) => Promise<{text: string, language: string} | string>} options.transcribe
   * @param {(text: string, signal: AbortSignal) => AsyncIterable<Buffer>} options.speak
   * @param {(text: string, signal: AbortSignal) => AsyncIterable<Buffer>} [options.greet] speaks the greeting (from a cache), else `speak`
   * @param {(name: string, params: object) => Promise<unknown>} options.command a NextOffy bot command
   * @param {(line: string) => void} [options.said] keeps what was said (`log` never gets names or words)
   */
  constructor({ ws, start, callerName, own, services = { talk: "Anthropic (Claude)", hear: "ElevenLabs", speak: "ElevenLabs" }, think, write, transcribe, speak, greet, command, log = () => {}, said = () => {}, pickup = { wait: 7_000, lead: 500 } }) {
    Object.assign(this, { ws, own, services, think, write, transcribe, speak, greet: greet ?? speak, command, log, said, pickup });
    // The caller's audio arriving means their side of the call is connected.
    this.connected = new Promise((resolve) => (this.onConnected = resolve));
    // The greeting's language until the caller's first full sentence settles it.
    this.locale = String(start.owner?.language || own.language || "");
    this.language = languageCode(this.locale);
    this.settled = false;
    this.installation = start.installation;
    this.call = start.meeting;
    this.ownerName = start.owner?.name ?? "";
    this.callerName = callerName ?? "";
    const streams = Array.isArray(start.streams) ? start.streams : [];
    this.from = streams.find((s) => s.kind === "audio" && s.direction === "from_meeting")?.id ?? STREAM_FROM_CALL;
    const to = streams.find((s) => s.kind === "audio" && s.direction === "to_meeting")?.id ?? STREAM_TO_CALL;
    this.echo = new EchoGuard();
    this.player = new Player((frame, pcm, at) => {
      this.echo.sent(pcm, at);
      if (this.ws.readyState === 1) this.ws.send(frame);
    }, to);
    this.detector = new VoiceDetector();
    /** The caller is talking now, for sure. */
    this.talking = false;
    /** Utterances still being turned into text, in order. */
    this.hearing = 0;
    this.heard = Promise.resolve();
    this.over = new AbortController();
    /** The turn that said goodbye, once it has all been said. */
    this.closing = null;
    /** The bot's latest sentences. */
    this.words = [];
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
    const hello = greeting({ ownerName: this.ownerName, custom: this.own.greeting, language: this.locale || this.language });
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
      if (!this.turn.signal.aborted) this.fault(this.services.speak, error, "greeting failed");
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
    const now = performance.now();
    const echo = this.echo.heard(frame.payload, now);
    const found = this.detector.push(frame.payload, echo);
    // What sounded like the caller is the bot itself.
    if (echo && !this.talking && this.detector.voiced < TALKING_FRAMES) this.detector.drop();
    if (found?.type === "end") {
      this.talking = false;
      this.heardAt = Date.now();
      if (found.pcm.length / 2 / 24 < MIN_SPEECH_MS || this.leaving) this.goOn();
      else this.answer(found.pcm).catch((error) => this.log(`turn failed: ${error.message}`));
      return;
    }
    const enough = this.echo.audible(now) ? TALKING_OVER_FRAMES : TALKING_FRAMES;
    if (!this.talking && this.detector.speaking && this.detector.voiced >= enough) {
      // Barge-in: hold what is left to say and listen.
      this.talking = true;
      this.heardAt = Date.now();
      if (!this.leaving) this.player.pause();
    }
  }

  /** Say the rest, once nobody is talking and everything heard is understood. */
  goOn() {
    if (this.talking || this.hearing) return;
    this.player.resume();
    if (this.closing && !this.closing.aborted && !this.player.busy) this.leave("goodbye");
  }

  /** Whether `text` is the bot's own words, heard while it still had more to say. */
  ownWords(text) {
    return this.player.busy && ownWords(text, this.words);
  }

  /** The text of what the caller said, "" when it was nothing. */
  async listen(pcm) {
    const { signal } = this.over;
    // Short replies (under 1.2 s) are where speech recognition mislabels the language, so
    // they're heard in the call's language; a full sentence is detected
    // freely, so a caller asking for another language comes through.
    const short = pcm.length < SAMPLE_RATE * 2 * 1.2;
    const before = this.heard;
    this.hearing += 1;
    const asked = this.transcribe(pcm, signal, short ? this.language || undefined : undefined).catch((error) => {
      if (!signal.aborted) this.fault(this.services.hear, error, "speech to text failed");
      return "";
    });
    // In the order they were said.
    const turn = (async () => {
      await before;
      return asked;
    })();
    this.heard = turn;
    const result = await turn;
    this.hearing -= 1;
    return typeof result === "string" ? { text: result } : result;
  }

  /** A service failed: log it, and keep the first for the owner's note. */
  fault(service, error, what) {
    this.log(`${what}: ${error.message}`);
    // Anthropic says "out of credit" with a 400.
    this.problem ??= { service, status: /credit balance/i.test(error.message) ? 402 : error.status, code: error.code };
  }

  /** One turn: understand the caller, think, and speak the reply. */
  async answer(pcm) {
    const heard = Date.now();
    const result = await this.listen(pcm);
    const { text } = result;
    if (this.ended || this.leaving) return;
    if (!text || this.ownWords(text)) {
      // A noise, or the bot itself: finish the sentence.
      if (text) this.log("heard its own words");
      this.goOn();
      return;
    }
    // The caller said something: this answer replaces the one being given.
    this.turn?.abort();
    this.player.clear();
    this.goOn();
    const turn = new AbortController();
    this.turn = turn;
    const { signal } = turn;
    // One language for the whole call: the caller's first full sentence sets it.
    if (!this.settled && result.language && fullSentence(text)) {
      this.settled = true;
      this.language = languageCode(result.language) || this.language;
      this.log(`the call's language: ${this.language}`);
    }
    this.transcript.push({ who: "caller", text });
    this.log(`caller: ${Date.now() - heard} ms to text`);
    this.said(`caller: ${text}`);
    let spoken = "";
    let end = false;
    let begun = false;
    let again = false;
    let speaking = Promise.resolve();
    let firstAt = 0;
    let unspoken = false;
    const queue = (sentence) => {
      const asked = takeLanguage(sentence);
      const wanted = languageCode(asked.language);
      if (wanted && wanted !== this.language && !courtesy(text)) {
        this.settled = true;
        this.language = wanted;
        this.log(`the caller asked for another language: ${this.language}`);
      }
      const part = stripEnd(asked.text);
      // Nothing said yet: have it said again in the call's language.
      if (!again && !begun && this.settled && otherLanguage(part.text, this.language)) return false;
      end ||= part.end;
      if (!part.text) return true;
      begun = true;
      // Never rejects: a turn cut short by the caller is not awaited.
      speaking = speaking.then(async () => {
        if (signal.aborted || unspoken) return;
        if (!firstAt) firstAt = Date.now();
        try {
          await this.say(part.text, signal);
          spoken += `${spoken ? " " : ""}${part.text}`;
        } catch (error) {
          unspoken = true;
          if (!signal.aborted) this.fault(this.services.speak, error, "speaking failed");
        }
      });
      return true;
    };
    /** Speak Claude's reply; false when it began in another language. */
    const reply = async (prompt) => {
      const splitter = new SentenceSplitter();
      for await (const chunk of this.think(prompt, signal)) {
        for (const sentence of splitter.push(chunk)) if (!queue(sentence)) return false;
      }
      for (const sentence of splitter.flush()) if (!queue(sentence)) return false;
      return true;
    };
    try {
      const prompt = this.prompt();
      if (!(await reply(prompt))) {
        this.log(`a reply in another language than ${this.language}: asked again`);
        again = true;
        await reply({ ...prompt, system: `${prompt.system}\n\nYour last attempt was in the wrong language. ${languageRule(this.language)}` });
      }
      // Some models say nothing when they hang up, or say goodbye and forget to.
      if (end && !begun) queue(goodbye(this.language));
      await speaking;
      if (!end && farewell(text) && farewell(spoken)) end = true;
    } catch (error) {
      if (!signal.aborted) this.fault(this.services.talk, error, "reply failed");
    }
    if (spoken) this.transcript.push({ who: "assistant", text: spoken });
    if (signal.aborted) return;
    this.log(`assistant: ${firstAt ? firstAt - heard : "?"} ms to first words${end ? " [end]" : ""}`);
    this.said(`assistant: ${spoken}${end ? " [end]" : ""}`);
    if (end) {
      await this.player.drained();
      await new Promise((resolve) => setTimeout(resolve, GOODBYE_MS));
      // The caller had more to say.
      if (signal.aborted) return;
      this.closing = signal;
      this.goOn();
    }
  }

  prompt() {
    return {
      system: callPrompt({ ownerName: this.ownerName, callerName: this.callerName, instructions: this.own.instructions, greeted: this.greeted, language: this.settled ? this.language : "" }),
      messages: messagesFrom(this.transcript),
    };
  }

  /** Speak a sentence into the call. */
  async say(text, signal, voice = this.speak) {
    this.words = [...this.words, text].slice(-3);
    const framer = new Framer();
    for await (const pcm of voice(text, signal)) {
      if (signal.aborted) return;
      this.player.enqueue(framer.push(pcm));
    }
    if (!signal.aborted) this.player.enqueue(framer.flush());
  }

  watch() {
    if (this.ended || this.leaving) return;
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
      await this.command("calls.leave", { installation: this.installation, call: this.call });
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
    this.over.abort();
    this.turn?.abort();
    this.player.stop();
    if (this.ws.readyState === 1) this.ws.close(1000);
    const seconds = (Date.now() - this.startedAt) / 1000;
    this.log(`call ended (${why}) after ${Math.round(seconds)} s`);
    this.done = this.report(seconds).catch((error) => this.log(`note to the owner failed: ${error.message}`));
  }

  async report(seconds) {
    const said = this.transcript.filter((turn) => turn.who === "caller").map((turn) => turn.text);
    let note = "They hung up without saying anything.";
    if (said.length) {
      const summary = (await this.write(summaryPrompt({ ownerName: this.ownerName, callerName: this.callerName, transcript: this.transcript, seconds })).catch((error) => {
        this.fault(this.services.talk, error, "summary failed");
        return "";
      })).trim();
      // Without a summary, pass on what they said.
      note = summary || `They said: ${said.join(" ").slice(0, 600)}`;
    }
    const title = `📞 ${this.callerName || "Someone"} called (${Math.max(1, Math.round(seconds))} s)`;
    await this.command("owner.notify", { installation: this.installation, text: `${title}\n\n${note}${this.problem ? `\n\n${serviceText(this.locale, this.problem)}` : ""}` });
  }
}

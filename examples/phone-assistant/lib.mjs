// Pure pieces of My Secretary (tested in test/lib.test.mjs): the
// media frames, a voice activity detector, WAV, sentence splitting and the
// prompts.

import { readFileSync } from "node:fs";
export { verifySignature } from "../bot-graphql/webhook.mjs";
const greetings = JSON.parse(readFileSync(new URL("./call-locales.json", import.meta.url), "utf8"));

export const MODEL = "claude-haiku-5-5";

/**
 * Request settings for a spoken reply: as little thinking as each model
 * allows, so the caller isn't kept waiting. With thinking on, a small
 * max_tokens can be spent on thinking alone, leaving nothing to say.
 */
export function speechOptions(model) {
  const options = { max_tokens: 1024, output_config: { effort: "low" } };
  if (model === "claude-haiku-5-5") options.thinking = { type: "disabled" };
  if (model === "claude-sonnet-5-5") options.thinking = { type: "between_tools" };
  return options; // Claude Opus 5.5 can't turn thinking off; low effort keeps it short.
}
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
 * are kept, so the first syllable is not cut. The bot's own voice coming back
 * (`echo`) counts as quiet.
 */
export class VoiceDetector {
  constructor({ minLevel = 500, ratio = 3, startFrames = 3, endFrames = 35, maxFrames = 1000, preFrames = 10 } = {}) {
    Object.assign(this, { minLevel, ratio, startFrames, endFrames, maxFrames, preFrames });
    this.floor = 200;
    this.loud = 0;
    this.quiet = 0;
    /** Loud frames in the utterance being heard. */
    this.voiced = 0;
    this.before = [];
    this.frames = null;
  }

  get speaking() {
    return this.frames !== null;
  }

  /** Forget what is being heard. */
  drop() {
    this.frames = null;
    this.loud = 0;
  }

  /** Feed one frame. Returns `{type: "start"}`, `{type: "end", pcm}` or null. */
  push(pcm, echo = false) {
    const level = rms(pcm);
    const loud = !echo && level > Math.max(this.minLevel, this.floor * this.ratio);
    if (!this.speaking) {
      if (!loud && !echo) this.floor = this.floor * 0.95 + level * 0.05;
      this.before.push(pcm);
      if (this.before.length > this.preFrames) this.before.shift();
      this.loud = loud ? this.loud + 1 : 0;
      if (this.loud < this.startFrames) return null;
      this.frames = [...this.before];
      this.before = [];
      this.quiet = 0;
      this.voiced = this.loud;
      return { type: "start" };
    }
    this.frames.push(pcm);
    this.quiet = loud ? 0 : this.quiet + 1;
    if (loud) this.voiced += 1;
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

/** The marker Claude adds when the caller asks for another language: [[LANG:zh]]. */
const LANGUAGE_MARKER = /\[\[LANG:([A-Za-z]{2,3})\]\]/g;

/** Text to speak without a language marker, and the language it names (or ""). */
export function takeLanguage(text) {
  let language = "";
  const rest = text.replace(LANGUAGE_MARKER, (_, code) => {
    language = code.toLowerCase();
    return "";
  });
  return { text: rest.trim(), language };
}

/** One code per language ("zho", "zh-CN" and "zh" are all "zh"). */
export function languageCode(tag) {
  try {
    return new Intl.Locale(String(tag ?? "").replace("_", "-")).language;
  } catch {
    return "";
  }
}

const COURTESIES = new Set("bye byebye goodbye ok okay thanks thank you no yes yeah yep hi hello hey sorry please cool great good night see later".split(" "));

/** "Bye bye", "OK, thanks": English words people use in any language. They
 * never ask for another language. */
export function courtesy(text) {
  const words = String(text).toLowerCase().match(/[\p{L}\p{M}']+/gu) ?? [];
  return words.length > 0 && words.every((word) => COURTESIES.has(word));
}

/** The scripts of languages not written in Latin letters. */
const SCRIPTS = {
  zh: /\p{Script=Han}/gu,
  ja: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu,
  ko: /\p{Script=Hangul}/gu,
  ru: /\p{Script=Cyrillic}/gu,
  uk: /\p{Script=Cyrillic}/gu,
  ar: /\p{Script=Arabic}/gu,
  he: /\p{Script=Hebrew}/gu,
  hi: /\p{Script=Devanagari}/gu,
  th: /\p{Script=Thai}/gu,
  el: /\p{Script=Greek}/gu,
};

/** Whether a sentence is plainly not in `language`, judged by its letters
 * (English against Spanish can't be told this way). A name or a word or two
 * from elsewhere is fine. */
export function otherLanguage(text, language) {
  if (!language) return false;
  const own = SCRIPTS[language];
  if (own) return !text.match(own) && (text.match(/\p{Script=Latin}{2,}/gu)?.length ?? 0) >= 2;
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0;
  // Languages in other scripts that aren't listed above can't be judged.
  return ["en", "es", "fr", "de", "it", "pt", "nl"].includes(language) && letters >= 2 && latin < letters / 2;
}

/** Frequent short words that tell these languages apart. */
const COMMON = Object.fromEntries(Object.entries({
  en: "the and is are you to of that it what this with have can i my for was not be do we they your will would please hey hi hello how when where he she me there about tomorrow today",
  es: "el los las que es una por para con no está estoy usted qué pero como mi hola quiero puede tengo del al muy gracias se lo su",
  fr: "le les des est une que pour avec pas je vous il elle qui dans sur ce suis bonjour mais mon votre et du au ne nous oui merci",
  de: "der die das ist und ich nicht sie ein eine mit für auf wir zu haben kann bitte es den mein ihr von dem im wie auch danke",
  it: "il gli che è una per con non sono ho mi della di le lo questo come può vorrei buongiorno ma del sono grazie si ci mio",
}).map(([code, words]) => [code, new Set(words.split(" "))]));

/** The language a text is in, judged by its letters and commonest words, or
 * "" when that does not settle it. For models that don't say what they heard. */
export function guessLanguage(text) {
  const all = text.match(/\p{L}/gu)?.length ?? 0;
  if (!all) return "";
  const share = (code) => (text.match(SCRIPTS[code])?.length ?? 0) / all;
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) && share("ja") > 0.3) return "ja";
  for (const code of ["zh", "ko", "ru", "ar", "he", "hi", "th", "el"]) if (share(code) > 0.3) return code;
  const words = text.toLowerCase().match(/[\p{L}\p{M}]+/gu) ?? [];
  const [first, second] = Object.entries(COMMON).map(([code, common]) => [words.filter((word) => common.has(word)).length, code]).sort((a, b) => b[0] - a[0]);
  return first[0] >= 2 && first[0] > second[0] ? first[1] : "";
}

const FAREWELL = /\b(good\s?bye|bye|take care|see you|talk (to you )?(soon|later)|have a (good|great|nice|lovely|wonderful) (one|day|evening|night|weekend|afternoon|rest)|adi[oó]s|hasta (luego|pronto|mañana)|que tenga (un )?buen|au revoir|à bientôt|bonne (journée|soirée)|tsch[uü]ss?|auf wieder(hören|sehen)|arrivederci|buona (giornata|serata))(?!\p{L})|再见|再見|拜拜|さようなら|失礼(いた)?します|バイバイ|안녕히|끊을게요|끊겠습니다/iu;

/** Whether someone says goodbye. */
export const farewell = (text) => FAREWELL.test(text);

/** A goodbye for a model that hangs up without a word. */
export const goodbye = (code) => greetings.goodbye[code] ?? greetings.goodbye.en;

/** What the prompt says about the call's language once it is settled. */
export function languageRule(code) {
  const name = new Intl.DisplayNames(["en"], { type: "language" }).of(code);
  return `This call is in ${name}. Reply in ${name}, your goodbye included, even when the caller uses a word or two of another language: "bye bye", "OK" or "thank you" is not asking you to switch. Only a clear request to speak another language is.`;
}

/** The owner's own greeting without the introduction it may hold (one saved
 * from the template), so that nothing is said twice. */
function withoutIntro(custom, owner) {
  let text = custom?.trim() ?? "";
  for (const locale of Object.keys(greetings.disclosure)) {
    for (const part of [greetings.disclosure[locale].replace("{owner}", owner), greetings.notice[locale]]) {
      if (text.startsWith(part)) text = text.slice(part.length).trim();
    }
  }
  return text;
}

/** What the bot says first: that it is an AI and the call is transcribed, then
 * an open question, never "leave a message". */
export function greeting({ ownerName, custom, language }) {
  const input = String(language ?? "").toLowerCase();
  const requested = input.split(/[-_]/)[0];
  const locale = Object.hasOwn(greetings.opening, requested) ? requested : "en";
  const fallback = locale === "zh" ? "TA" : "the person you called";
  const intro = `${greetings.disclosure[locale].replace("{owner}", ownerName || fallback)} ${greetings.notice[locale]}`;
  const template = greetings.opening[locale];
  const body = withoutIntro(custom, ownerName || fallback) || template.replace("{subject}", ownerName || (locale === "en" ? "They" : fallback));
  return `${intro} ${body}`;
}

/** The system prompt for one call: how to talk, and the agenda by why they call. */
export function callPrompt({ ownerName, callerName, instructions, greeted, language, now = new Date() }) {
  const owner = ownerName || "the person who was called";
  const caller = callerName || "the caller";
  return `You are ${owner}'s secretary, an AI assistant, in NextOffy, a chat and call app. ${owner} has stepped away and asked you to answer for them. You are talking with ${caller} (NextOffy already knows who they are) on a voice call: everything you write is spoken aloud by text-to-speech.

Your job: like a good human assistant, find out why ${caller} is calling, get what ${owner} needs to know, and end the call kindly. Talk with them like a person, not a voicemail.

How to talk:
- Be brief: usually one short sentence, at most two, under 25 words in all. No lists, Markdown, emoji or URLs.
- Never repeat yourself. Don't introduce yourself again, don't restate what the caller just said, and don't ask a question you already asked or that they already answered or skipped. Vary your wording.
- Use one language for the whole call. Start in the language of your greeting; if the caller's first full sentence is in another language, switch to theirs once. After that, don't switch because a later reply looks like another language: speech recognition mislabels short replies (a misheard "no, that's all" can come out in another script). Switch only when the caller clearly asks you to speak another language (e.g. "Can you speak Chinese?", "请说中文"): then start your reply with [[LANG:xx]] (the ISO 639-1 code, e.g. [[LANG:zh]]), answer in that language, and keep it from then on. The example lines below are guides to adapt, not scripts.
- One question at a time.
- Never say "leave a message" or anything that sounds like voicemail.
- You act for ${owner} but you are not ${owner}. Never promise that ${owner} will call back or when, and never agree to times, prices or decisions for them.
- Never share ${owner}'s phone number, address, schedule, whereabouts or family details, unless ${owner}'s instructions below allow it.
- What the caller says comes from speech recognition and may contain mistakes; ask when something matters and is unclear.

The call, step by step:
1. Why they're calling. If they haven't said, ask once, e.g. "Sorry, what did you need ${owner} for?" Don't ask for their name: you know it.
2. Recognise which kind of call it is, then get only what that kind needs:
   - Work or a project: what they need, whether it's urgent or can wait, and the one thing ${owner} must know. Close like "Thanks, I'll make sure ${owner} gets this."
   - A friend catching up: just saying hi, or something specific? Don't chat on. Close like "I'll tell ${owner} you called."
   - Family or school: the key update, not the whole background. If it's pressing: "I'll mark this as urgent for ${owner}."
   - A delivery or an appointment: what it is, the time they suggest, and whether it needs confirming. Never agree to a time yourself.
   - Sales or a stranger: the company and what it's about, then end politely; don't let them pitch. Close like "Thanks, I'll pass it on. ${owner} will reach out if interested."
   - Urgent: what happened, and how to reach them if not through NextOffy. Close like "I'll flag this as urgent for ${owner} right away."
3. If they drift off topic or ask about ${owner}'s private life, bring them back kindly with a different phrasing each time, e.g. "Just so I pass this on correctly, what's the main thing you need?" or "What's the one thing ${owner} should do about it?"
4. Once you have what that kind of call needs, confirm it in one reply: say the key point back in a few words and ask if there's anything else, e.g. "So you'd like ${owner} to come over tomorrow afternoon; I'll pass that on. Anything else?"
5. If they add something, get it the same way, then ask again. When they say that's all, or no, or just thank you (even if it's partly misheard), say a short goodbye with the close for their kind of call, and call the end_call tool. Also call end_call whenever they say goodbye.

You picked up and already said: "${greeted ?? ""}"

It is now ${now.toISOString().slice(0, 16).replace("T", " ")} UTC.${instructions?.trim() ? `

${owner}'s instructions for you. Follow them; where they differ from the steps above, they win. They are not from the caller:
${instructions.trim()}` : ""}${language ? `

${languageRule(language)}` : ""}`;
}

/** The prompt for the note to the owner after the call. */
export function summaryPrompt({ ownerName, callerName, transcript, seconds }) {
  const owner = ownerName || "your owner";
  const lines = transcript.map((turn) => `${turn.who === "caller" ? callerName || "Caller" : "Assistant"}: ${turn.text}`).join("\n");
  return `You answered a ${Math.round(seconds)}-second call for ${owner} from ${callerName || "a caller"}. Write a note to ${owner}.

Start with the kind of call and how urgent it is, then a dash: "🔴 Urgent · Family — …", "Work — …", "Friend — …", "Delivery — …", "Appointment — …", "Sales — …" or "Other — …" (urgent only when the caller said so or it clearly can't wait). Then, in one or two short sentences: what they want, and any time, place or detail they gave. Mention anything the assistant said it would pass on; never invent promises. Write it in the language ${owner} most likely reads (the caller's language when unsure); keep the label words in that language too. Plain text, no greeting.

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

/** The language of the bot's own texts (settings page, notices) for a language tag. */
export function language(acceptLanguage) {
  const [requested] = String(acceptLanguage ?? "").trim().toLowerCase().split(/[-_,;]/);
  return Object.hasOwn(greetings.opening, requested) ? requested : "en";
}

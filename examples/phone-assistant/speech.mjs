// Speech with the owner's own ElevenLabs key: the caller's words to text,
// and the assistant's replies to the call's audio format (PCM16, 24 kHz).
// Also the store of spoken audio, whoever spoke it (engines.mjs).

import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SAMPLE_RATE, wav } from "./lib.mjs";
// Sarah, one of ElevenLabs' default voices (free plans may use it): the
// voice when the key may not list voices.
import { DEFAULT_VOICE, isVoiceId } from "./voices.mjs";

export { DEFAULT_VOICE };

const ELEVENLABS = "https://api.elevenlabs.io/v1";
/**
 * The voice to speak with: the owner's choice (one of ElevenLabs' default
 * voices from the settings page, or their own id), else Sarah. Default
 * voices work on every plan and need no voices_read permission.
 */
export async function voiceFor({ voice }) {
  return isVoiceId(voice) ? voice : DEFAULT_VOICE;
}

/** ElevenLabs' fastest multilingual voice model. */
const TTS_MODEL = "eleven_flash_v2_5";

/**
 * The text of one utterance (PCM16 LE at 24 kHz) and its language. Pass the
 * call's `language` once known, so short replies aren't heard as another one.
 */
export async function transcribe({ key, pcm, language, signal, fetch = globalThis.fetch }) {
  const form = new FormData();
  form.append("model_id", "scribe_v2");
  if (language) form.append("language_code", language);
  form.append("file", new Blob([wav(pcm, SAMPLE_RATE)], { type: "audio/wav" }), "speech.wav");
  const response = await fetch(`${ELEVENLABS}/speech-to-text`, {
    method: "POST",
    headers: { "xi-api-key": key },
    body: form,
    signal,
  });
  if (!response.ok) throw await failure("speech-to-text", response);
  const body = await response.json();
  return { text: String(body.text ?? "").trim(), language: body.language_code || "" };
}

/** The text of a recording as it was made: WebM, MP4 or Ogg. */
export async function transcribeFile({ key, bytes, type, signal, fetch = globalThis.fetch }) {
  const form = new FormData();
  form.append("model_id", "scribe_v2");
  form.append("file", new Blob([bytes], { type }), `question.${/mp4|m4a|aac/.test(type) ? "m4a" : type.includes("ogg") ? "ogg" : "webm"}`);
  const response = await fetch(`${ELEVENLABS}/speech-to-text`, { method: "POST", headers: { "xi-api-key": key }, body: form, signal });
  if (!response.ok) throw await failure("speech-to-text", response);
  return String((await response.json()).text ?? "").trim();
}

/** Speak `text`: yields PCM16 LE chunks at 24 kHz as ElevenLabs streams them. */
export async function* speak({ key, voice, text, signal, fetch = globalThis.fetch }) {
  const id = await voiceFor({ key, voice, signal, fetch });
  const response = await fetch(`${ELEVENLABS}/text-to-speech/${id}/stream?output_format=pcm_${SAMPLE_RATE}`, {
    method: "POST",
    headers: { "xi-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({ text, model_id: TTS_MODEL }),
    signal,
  });
  if (!response.ok || !response.body) throw await failure("text-to-speech", response);
  let odd = null;
  for await (const chunk of response.body) {
    let bytes = Buffer.from(chunk);
    // Keep samples whole: a chunk may end half-way through one.
    if (odd) bytes = Buffer.concat([odd, bytes]);
    odd = bytes.length % 2 ? bytes.subarray(bytes.length - 1) : null;
    if (odd) bytes = bytes.subarray(0, bytes.length - 1);
    if (bytes.length) yield bytes;
  }
}

/** ElevenLabs' reason (`detail.status` and `detail.message`), which never holds the key. */
async function failure(what, response) {
  let reason = "";
  try {
    const detail = (await response.json())?.detail;
    reason = typeof detail === "string" ? detail : [detail?.status, detail?.message].filter(Boolean).join(": ");
  } catch {
    // Not JSON.
  }
  const error = new Error(`ElevenLabs ${what} answered ${response.status}${reason ? ` (${reason.slice(0, 300)})` : ""}`);
  // A used-up quota comes as a 401 with this reason: not a refused key.
  error.status = /quota/i.test(reason) ? 402 : response.status;
  return error;
}

/** Text as the cache sees it: no punctuation, symbols, case or extra spaces. */
export function speechKey(text) {
  return text.normalize("NFKC").toLowerCase().replace(/[\p{P}\p{S}]+/gu, " ").replace(/\s+/g, " ").trim();
}

/**
 * Spoken audio kept on disk per installation, so text said before plays from
 * the file with no request to anyone. Texts that differ only in punctuation,
 * case or spacing share one file. The files stay across restarts. The
 * greeting has a slot of its own (only the latest is kept); other phrases are
 * kept up to `limit`, least recently used dropped first, and a phrase not
 * played for `maxAgeDays` is deleted by `sweep()`.
 */
export class SpeechCache {
  constructor({ dir, speak: say = speak, limit = 300, maxAgeDays = 30 }) {
    Object.assign(this, { dir, say, limit, maxAgeDays });
  }

  /** Delete phrases not played for `maxAgeDays`; returns how many went. */
  async sweep(now = Date.now()) {
    const root = join(this.dir, "phrases");
    let gone = 0;
    for (const installation of await readdir(root).catch(() => [])) {
      const folder = join(root, installation);
      for (const name of await readdir(folder).catch(() => [])) {
        const path = join(folder, name);
        const used = (await stat(path).catch(() => null))?.mtimeMs;
        if (used !== undefined && now - used > this.maxAgeDays * 86_400_000) {
          await rm(path, { force: true });
          gone += 1;
        }
      }
    }
    return gone;
  }

  folder(installation, kind) {
    if (!/^[A-Za-z0-9-]{1,64}$/.test(installation)) throw new Error("bad installation id");
    return join(this.dir, kind === "greeting" ? "greetings" : "phrases", installation);
  }

  /** Delete an installation's audio (its owner uninstalled the bot). */
  async remove(installation) {
    for (const kind of ["greeting", "phrase"]) await rm(this.folder(installation, kind), { recursive: true, force: true });
  }

  /** `engine.voice` names another provider's model and voice. */
  static name({ engine, voice, text }) {
    const id = engine?.voice ? [engine.voice] : [isVoiceId(voice) ? voice : DEFAULT_VOICE, TTS_MODEL];
    return `${createHash("sha256").update(JSON.stringify([...id, SAMPLE_RATE, speechKey(text)])).digest("hex").slice(0, 32)}.pcm`;
  }

  /** Yields the audio of `text`: from the file if there is one, else from `engine` (and keeps it). */
  async *speak({ installation, engine, key, voice, text, signal, kind = "phrase" }) {
    const say = () => (engine ? engine.speak({ text, signal }) : this.say({ key, voice, text, signal }));
    if (!speechKey(text)) {
      yield* say();
      return;
    }
    const folder = this.folder(installation, kind);
    const file = join(folder, SpeechCache.name({ engine, voice, text }));
    const kept = await readFile(file).catch(() => null);
    if (kept) {
      const now = new Date();
      utimes(file, now, now).catch(() => {});
      for (let at = 0; at < kept.length; at += 9600) yield kept.subarray(at, at + 9600);
      return;
    }
    const parts = [];
    for await (const pcm of say()) {
      parts.push(pcm);
      yield pcm;
    }
    if (!signal?.aborted && parts.length) await this.keep(folder, file, Buffer.concat(parts), kind);
  }

  /** Make the audio ahead of time (the greeting, after the owner saves their settings). */
  async prepare(options) {
    for await (const _ of this.speak(options));
  }

  async keep(folder, file, audio, kind) {
    await mkdir(folder, { recursive: true });
    await writeFile(`${file}.tmp`, audio);
    await rename(`${file}.tmp`, file);
    const others = (await readdir(folder)).map((name) => join(folder, name)).filter((path) => path !== file);
    if (kind === "greeting") {
      for (const path of others) await rm(path, { force: true });
      return;
    }
    if (others.length < this.limit) return;
    const used = await Promise.all(others.map(async (path) => ({ path, at: (await stat(path).catch(() => null))?.mtimeMs ?? 0 })));
    used.sort((a, b) => a.at - b.at);
    for (const { path } of used.slice(0, others.length + 1 - this.limit)) await rm(path, { force: true });
  }
}

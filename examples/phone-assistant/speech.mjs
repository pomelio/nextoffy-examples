// Speech with the owner's own ElevenLabs key: the caller's words to text,
// and the assistant's replies to the call's audio format (PCM16, 24 kHz).

import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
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

/** The text of one utterance (PCM16 LE at 24 kHz). */
export async function transcribe({ key, pcm, signal, fetch = globalThis.fetch }) {
  const form = new FormData();
  form.append("model_id", "scribe_v2");
  form.append("file", new Blob([wav(pcm, SAMPLE_RATE)], { type: "audio/wav" }), "speech.wav");
  const response = await fetch(`${ELEVENLABS}/speech-to-text`, {
    method: "POST",
    headers: { "xi-api-key": key },
    body: form,
    signal,
  });
  if (!response.ok) throw await failure("speech-to-text", response);
  const body = await response.json();
  return String(body.text ?? "").trim();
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
  return new Error(`ElevenLabs ${what} answered ${response.status}${reason ? ` (${reason.slice(0, 300)})` : ""}`);
}

/**
 * Speech that is said again and again (the greeting), kept on disk per
 * installation: the same voice and text play from the file, with no
 * ElevenLabs request. Only the latest one is kept for each installation.
 */
export class SpeechCache {
  constructor({ dir, speak: say = speak }) {
    Object.assign(this, { dir, say });
  }

  folder(installation) {
    if (!/^[A-Za-z0-9-]{1,64}$/.test(installation)) throw new Error("bad installation id");
    return join(this.dir, "greetings", installation);
  }

  static name({ voice, text }) {
    const id = isVoiceId(voice) ? voice : DEFAULT_VOICE;
    return `${createHash("sha256").update(JSON.stringify([id, TTS_MODEL, SAMPLE_RATE, text])).digest("hex").slice(0, 32)}.pcm`;
  }

  /** Yields the audio of `text`: from the file if there is one, else from ElevenLabs (and keeps it). */
  async *speak({ installation, key, voice, text, signal }) {
    const folder = this.folder(installation);
    const file = join(folder, SpeechCache.name({ voice, text }));
    const kept = await readFile(file).catch(() => null);
    if (kept) {
      for (let at = 0; at < kept.length; at += 9600) yield kept.subarray(at, at + 9600);
      return;
    }
    const parts = [];
    for await (const pcm of this.say({ key, voice, text, signal })) {
      parts.push(pcm);
      yield pcm;
    }
    if (!signal?.aborted && parts.length) await this.keep(folder, file, Buffer.concat(parts));
  }

  /** Make the audio ahead of time (after the owner saves their settings). */
  async prepare(options) {
    for await (const _ of this.speak(options));
  }

  async keep(folder, file, audio) {
    await mkdir(folder, { recursive: true });
    await writeFile(`${file}.tmp`, audio);
    await rename(`${file}.tmp`, file);
    for (const name of await readdir(folder)) {
      if (join(folder, name) !== file) await rm(join(folder, name), { force: true });
    }
  }
}

// Speech with the owner's own ElevenLabs key: the caller's words to text,
// and the assistant's replies to the call's audio format (PCM16, 24 kHz).

import { SAMPLE_RATE, wav } from "./lib.mjs";

const ELEVENLABS = "https://api.elevenlabs.io/v1";
/** A clear, multilingual default voice. */
export const DEFAULT_VOICE = "21m00Tcm4TlvDq8ikWAM";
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
  if (!response.ok) throw new Error(`ElevenLabs speech-to-text answered ${response.status}`);
  const body = await response.json();
  return String(body.text ?? "").trim();
}

/** Speak `text`: yields PCM16 LE chunks at 24 kHz as ElevenLabs streams them. */
export async function* speak({ key, voice, text, signal, fetch = globalThis.fetch }) {
  const id = /^[A-Za-z0-9_-]{1,64}$/.test(voice ?? "") ? voice : DEFAULT_VOICE;
  const response = await fetch(`${ELEVENLABS}/text-to-speech/${id}/stream?output_format=pcm_${SAMPLE_RATE}`, {
    method: "POST",
    headers: { "xi-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({ text, model_id: TTS_MODEL }),
    signal,
  });
  if (!response.ok || !response.body) throw new Error(`ElevenLabs text-to-speech answered ${response.status}`);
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

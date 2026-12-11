// Speech with the owner's own ElevenLabs key: the caller's words to text,
// and the assistant's replies to the call's audio format (PCM16, 24 kHz).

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

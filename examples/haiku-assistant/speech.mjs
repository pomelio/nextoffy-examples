// Speech with the owner's own ElevenLabs keys (set on the settings page):
// their voice questions to text, and a spoken version of an answer for the
// card (bots never speak in meetings; the owner plays it on the card).

const ELEVENLABS = "https://api.elevenlabs.io/v1";
/** A clear, multilingual default voice. */
export const DEFAULT_VOICE = "21m00Tcm4TlvDq8ikWAM";
const MAX_SPOKEN_CHARS = 1500;

/** The text of a recording (ElevenLabs speech-to-text). */
export async function transcribe({ key, bytes, contentType, fetch = globalThis.fetch }) {
  const form = new FormData();
  form.append("model_id", "scribe_v2");
  form.append("file", new Blob([bytes], { type: contentType || "audio/webm" }), "voice");
  const response = await fetch(`${ELEVENLABS}/speech-to-text`, {
    method: "POST",
    headers: { "xi-api-key": key },
    body: form,
  });
  if (!response.ok) throw new Error(`ElevenLabs speech-to-text answered ${response.status}`);
  const body = await response.json();
  return String(body.text ?? "").trim();
}

/** Plain text to read out from a card's Markdown (no headings, links or images). */
export function spokenText(markdown) {
  return String(markdown ?? "")
    .split("\n")
    .filter((line) => !/^\s*!\[/.test(line) && !/^\s*```/.test(line))
    .map((line) => line.replace(/^#+\s*/, "").replace(/^\s*[-*]\s+/, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`]/g, ""))
    .join("\n")
    .replace(/\n{2,}/g, "\n")
    .trim()
    .slice(0, MAX_SPOKEN_CHARS);
}

/** MP3 of `text` (ElevenLabs text-to-speech). */
export async function speak({ key, voice, text, fetch = globalThis.fetch }) {
  const id = /^[A-Za-z0-9_-]{1,64}$/.test(voice ?? "") ? voice : DEFAULT_VOICE;
  const response = await fetch(`${ELEVENLABS}/text-to-speech/${id}?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "xi-api-key": key, "content-type": "application/json", accept: "audio/mpeg" },
    body: JSON.stringify({ text, model_id: "eleven_multilingual_v2" }),
  });
  if (!response.ok) throw new Error(`ElevenLabs text-to-speech answered ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

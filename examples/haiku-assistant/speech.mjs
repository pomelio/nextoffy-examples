// Speech-to-text for the owner's voice questions. Haiku responds in cards.

const ELEVENLABS = "https://api.elevenlabs.io/v1";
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

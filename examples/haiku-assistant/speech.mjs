// Speech-to-text for the owner's voice questions. Haiku responds in cards.

const ELEVENLABS = "https://api.elevenlabs.io/v1";

export class SpeechToTextError extends Error {
  constructor(status) {
    super(`ElevenLabs speech-to-text answered ${status}`);
    this.status = status;
  }
}

export function speechErrorCard(error) {
  if (error instanceof SpeechToTextError && (error.status === 401 || error.status === 403)) {
    return "# Speech-to-text key rejected\n\nCheck the ElevenLabs speech-to-text key and its permissions in Provider settings, or type your question.";
  }
  return "# Could not transcribe\n\nThe recording could not be transcribed. Please try again or type your question.";
}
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
  if (!response.ok) throw new SpeechToTextError(response.status);
  const body = await response.json();
  return String(body.text ?? "").trim();
}

// Loaded only by the personal-call integration test; no requests leave it.
import { appendFileSync } from "node:fs";
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith("https://api.elevenlabs.io/v1/speech-to-text")) {
    return Promise.resolve(Response.json({ text: "What building is this?", language_code: "en" }));
  }
  if (url.startsWith("https://api.elevenlabs.io/v1/text-to-speech/")) {
    if (process.env.FAKE_SPEECH_TRACE) appendFileSync(process.env.FAKE_SPEECH_TRACE, "tts\n");
    return Promise.resolve(new Response(Buffer.alloc(960 * 5, 1), { status: 200 }));
  }
  return realFetch(input, init);
};

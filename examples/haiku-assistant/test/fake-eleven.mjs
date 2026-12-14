// Loaded only by the personal-call integration test; no requests leave it.
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith("https://api.elevenlabs.io/v1/speech-to-text")) {
    return Promise.resolve(Response.json({ text: "What building is this?", language_code: "en" }));
  }
  if (url.startsWith("https://api.elevenlabs.io/v1/text-to-speech/")) {
    return Promise.resolve(new Response(Buffer.alloc(960 * 5, 1), { status: 200 }));
  }
  return realFetch(input, init);
};

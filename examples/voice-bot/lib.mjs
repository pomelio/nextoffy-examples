export { verifySignature } from "../bot-graphql/webhook.mjs";
export const MODEL = process.env.ANTHROPIC_MODEL || "claude-haiku-5-5";

export function sttConfig(env) {
  const provider = String(env.STT_PROVIDER ?? "local").toLowerCase();
  if (provider === "elevenlabs") {
    if (!env.ELEVENLABS_API_KEY) throw new Error("STT_PROVIDER=elevenlabs needs ELEVENLABS_API_KEY");
    return { provider, model: env.ELEVENLABS_MODEL || "scribe_v2" };
  }
  if (provider !== "local") throw new Error(`unknown STT_PROVIDER ${provider} (local or elevenlabs)`);
  return { provider, model: env.WHISPER_MODEL || "onnx-community/whisper-base", cache: env.MODEL_CACHE || ".cache", language: env.WHISPER_LANGUAGE || undefined };
}
export function ffmpegArgs() {
  return ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", "pipe:1"];
}
export function photoCard({ file, description }) {
  return [`# Photo`, description?.trim() || "The photo was captured, but could not be analyzed.", `![Photo](attachment:${file})`].join("\n\n");
}
export function videoCard({ file, seconds, description }) {
  return [`# Video`, description?.trim() || `The ${seconds}-second clip was captured, but could not be analyzed.`, `![Video](attachment:${file})`].join("\n\n");
}
export function stillArgs(input, at) {
  return ["-hide_banner", "-loglevel", "error", "-ss", String(at), "-i", input, "-frames:v", "1", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1"];
}
export function refusalText(reason, _unused, video) {
  const action = video ? "record video" : "take a photo";
  if (reason === "not_in_meeting") return `Join a meeting before asking me to ${action}.`;
  if (reason === "asleep") return "Wake the bot before requesting a capture.";
  return "The meeting stage is unavailable or its video is not shared.";
}
export function problemCard(title, text) { return `# ${title}\n\n${text}`; }

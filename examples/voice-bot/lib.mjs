// The parts of the voice bot that need no network: NextOffy's
// signature, choosing the speech-to-text provider, the ffmpeg command that
// decodes a recording, understanding a question without Claude, and the
// Markdown of its cards.

import { createHmac, timingSafeEqual } from "node:crypto";

/** The cheapest Claude Haiku. */
export const MODEL = "claude-haiku-5-5";

/** NextOffy's signature header: `t=<unix>,v1=<hex HMAC-SHA256(secret, t + "." + payload)>`. */
export function verifySignature(secret, header, payload, nowSeconds = Date.now() / 1000, windowSeconds = 300) {
  const parts = Object.fromEntries(
    String(header ?? "")
      .split(",")
      .map((part) => part.trim().split("=")),
  );
  const t = Number(parts.t);
  if (!Number.isFinite(t) || !parts.v1 || Math.abs(nowSeconds - t) > windowSeconds) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${payload}`).digest();
  const given = Buffer.from(parts.v1, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** The speech-to-text provider from the environment (the vendor's choice). */
export function sttConfig(env) {
  const provider = String(env.STT_PROVIDER ?? "local").toLowerCase();
  if (provider === "elevenlabs") {
    if (!env.ELEVENLABS_API_KEY) throw new Error("STT_PROVIDER=elevenlabs needs ELEVENLABS_API_KEY");
    return { provider, model: env.ELEVENLABS_MODEL || "scribe_v2" };
  }
  if (provider !== "local") throw new Error(`unknown STT_PROVIDER ${provider} (local or elevenlabs)`);
  // Whisper here does not detect the language: the vendor sets the one its
  // users speak (it transcribes, never translates).
  return {
    provider,
    model: env.WHISPER_MODEL || "onnx-community/whisper-base",
    cache: env.MODEL_CACHE || ".cache",
    language: env.WHISPER_LANGUAGE || "chinese",
  };
}

/** ffmpeg arguments: any recording on stdin → 16 kHz mono 32-bit float PCM on stdout (Whisper's input). */
export function ffmpegArgs() {
  return ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", "pipe:1"];
}

const PHOTO_WORDS = [/拍.{0,4}(照|相|张)/, /照(一|个)?张?(相|照)/, /\btake\s+(a\s+)?(photo|picture|pic|shot)\b/i, /\bsnap\b/i, /\bphoto\s+please\b/i];

const VIDEO_WORDS = [/录.{0,8}(视频|影片|像|一段)/, /錄.{0,8}(影片|視頻|影|一段)/, /拍.{0,6}(视频|影片)/, /\brecord\b.{0,20}\b(video|clip)\b/i, /\b(video|clip)\b.{0,12}\bplease\b/i];
const CHINESE_NUMBERS = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十五: 15, 二十: 20, 三十: 30 };

/** The longest clip NextOffy records (`owner.capture`), and the default. */
export const MAX_CLIP_SECONDS = 30;
export const DEFAULT_CLIP_SECONDS = 5;

/** A clip length from 1 to 30 seconds (anything else: the default). */
export function clipSeconds(value) {
  const seconds = Math.round(Number(value));
  if (!Number.isFinite(seconds) || seconds < 1) return DEFAULT_CLIP_SECONDS;
  return Math.min(seconds, MAX_CLIP_SECONDS);
}

/** "3 秒", "三秒", "10 seconds" → seconds (or the default). */
export function secondsIn(text) {
  const said = String(text ?? "");
  const digits = said.match(/(\d+)\s*(秒|s\b|sec|second)/i);
  if (digits) return clipSeconds(digits[1]);
  const chinese = said.match(/(三十|二十|十五|[一两二三四五六七八九十])\s*秒/);
  if (chinese) return clipSeconds(CHINESE_NUMBERS[chinese[1]]);
  return DEFAULT_CLIP_SECONDS;
}

/** Without Claude: a photo or clip request, or an answer saying it could not understand. */
export function ruleIntent(text) {
  const said = String(text ?? "").trim();
  if (VIDEO_WORDS.some((pattern) => pattern.test(said))) return { action: "record_video", seconds: secondsIn(said) };
  if (PHOTO_WORDS.some((pattern) => pattern.test(said))) return { action: "take_photo" };
  return { action: "answer", markdown: `# Sorry\n\nI could not work out what you need right now. You said: “${said.slice(0, 300)}”.` };
}

/** The JSON Claude answers with (structured output). */
export const INTENT_SCHEMA = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["take_photo", "record_video", "answer"] },
    seconds: { type: "integer", description: "For record_video: the clip's length in seconds (1 to 30; 5 if they did not say). Otherwise 0." },
    answer: { type: "string", description: "For answer: the reply as Markdown, starting with a '# ' title line." },
  },
  required: ["action", "seconds", "answer"],
  additionalProperties: false,
};

/** Claude's JSON → an intent (anything odd falls back to the rules). */
export function parseIntent(json, text) {
  try {
    const value = typeof json === "string" ? JSON.parse(json) : json;
    if (value?.action === "take_photo") return { action: "take_photo" };
    if (value?.action === "record_video") return { action: "record_video", seconds: clipSeconds(value.seconds) };
    if (value?.action === "answer" && typeof value.answer === "string" && value.answer.trim()) {
      return { action: "answer", markdown: withTitle(value.answer.trim(), "Answer") };
    }
  } catch {
    // Fall through.
  }
  return ruleIntent(text);
}

/** Make sure a card's Markdown starts with a `# ` title (NextOffy needs one). */
export function withTitle(markdown, title) {
  return /^#\s+\S/.test(markdown.trimStart()) ? markdown : `# ${title}\n\n${markdown}`;
}

/** The card for a photo: a title, what is in it, the picture, and buttons. */
export function photoCard({ file, description, language }) {
  const chinese = language === "zh";
  const lines = [
    chinese ? "# 照片" : "# Photo",
    "",
    description?.trim() || (chinese ? "这是刚才拍的会议舞台。" : "Here is the meeting's stage I just took."),
    "",
    `![${chinese ? "刚拍的照片" : "Just taken"}](attachment:${file})`,
    "",
    "```form",
    JSON.stringify({
      actions: [
        { id: "again", label: chinese ? "再拍一张" : "Take another", style: "primary", submit: false },
        { id: "done", label: chinese ? "完成" : "Done", submit: false },
      ],
    }),
    "```",
  ];
  return lines.join("\n");
}

/** The card for a clip: a title, what is in it, the video, and buttons. */
export function videoCard({ file, seconds, description, language }) {
  const chinese = language === "zh";
  const lines = [
    chinese ? "# 视频" : "# Video",
    "",
    description?.trim() || (chinese ? `这是刚才录的 ${seconds} 秒视频。` : `Here is the ${seconds}-second clip I just recorded.`),
    "",
    `![${chinese ? "刚录的视频" : "Just recorded"}](attachment:${file})`,
    "",
    "```form",
    JSON.stringify({
      actions: [
        { id: "again", label: chinese ? "再录一段" : "Record another", style: "primary", submit: false },
        { id: "done", label: chinese ? "完成" : "Done", submit: false },
      ],
    }),
    "```",
  ];
  return lines.join("\n");
}

/** ffmpeg arguments for one JPEG frame `at` seconds into the clip at
 * `input` (a file: Safari's mp4 clips cannot be read from a pipe). */
export function stillArgs(input, at) {
  return ["-hide_banner", "-loglevel", "error", "-ss", String(at), "-i", input, "-frames:v", "1", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1"];
}

/** Why NextOffy refused a photo or clip, in the owner's words. The bot sees
 * the meeting's stage its owner sees, never their own camera. */
export function refusalText(reason, chinese, video) {
  const what = chinese ? (video ? "录像" : "拍照") : video ? "record" : "take photos";
  if (reason === "not_in_meeting") {
    return chinese ? `我只能看到会议的舞台。请先加入会议再让我${what}。` : `I can only see a meeting's stage. Join a meeting, then ask me to ${what} again.`;
  }
  if (reason === "asleep") return chinese ? "我在休眠，请先点球唤醒我。" : "I am asleep: tap the ball to wake me first.";
  return chinese ? "我看不到会议的画面（视频通道关着？）。" : "I cannot see the meeting (is my video channel off?).";
}

/** A short card saying something went wrong. */
export function problemCard(title, text) {
  return `# ${title}\n\n${text}`;
}

/** Whether the text is mostly Chinese (to answer in kind). */
export function languageOf(text) {
  const han = (String(text).match(/\p{Script=Han}/gu) ?? []).length;
  return han > 0 && han * 2 >= String(text).replace(/\s/g, "").length * 0.5 ? "zh" : "en";
}

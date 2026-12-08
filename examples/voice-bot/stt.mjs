// Speech to text, run by the bot's vendor (the person who installs the bot
// pays nothing for it): Whisper on this machine (default) or ElevenLabs.

import { spawn } from "node:child_process";

import { ffmpegArgs, sttConfig } from "./lib.mjs";

/** Decode any recording to 16 kHz mono Float32 samples with ffmpeg. */
export function decodeAudio(bytes) {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn("ffmpeg", ffmpegArgs(), { stdio: ["pipe", "pipe", "pipe"] });
    const chunks = [];
    let errors = "";
    ffmpeg.stdout.on("data", (chunk) => chunks.push(chunk));
    ffmpeg.stderr.on("data", (chunk) => (errors += chunk));
    ffmpeg.on("error", (error) => reject(new Error(`ffmpeg could not start (${error.message}); install ffmpeg`)));
    ffmpeg.on("close", (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg failed: ${errors.trim().slice(0, 200)}`));
      const pcm = Buffer.concat(chunks);
      resolve(new Float32Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.length / 4)));
    });
    ffmpeg.stdin.on("error", () => undefined);
    ffmpeg.stdin.end(bytes);
  });
}

let whisper = null;

/** Whisper (ONNX on the CPU), loaded once on first use. */
async function localTranscriber(config) {
  if (!whisper) {
    whisper = (async () => {
      const { pipeline, env } = await import("@huggingface/transformers");
      env.cacheDir = config.cache;
      return pipeline("automatic-speech-recognition", config.model);
    })();
  }
  return whisper;
}

/** The text of a recording. */
export async function transcribe(bytes, contentType, environment = process.env) {
  const config = sttConfig(environment);
  if (config.provider === "elevenlabs") {
    const form = new FormData();
    form.append("model_id", config.model);
    form.append("file", new Blob([bytes], { type: contentType || "audio/webm" }), "voice");
    const response = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
      method: "POST",
      headers: { "xi-api-key": environment.ELEVENLABS_API_KEY },
      body: form,
    });
    if (!response.ok) throw new Error(`ElevenLabs answered ${response.status}`);
    const body = await response.json();
    return String(body.text ?? "").trim();
  }
  const samples = await decodeAudio(bytes);
  if (samples.length < 1600) return "";
  const transcriber = await localTranscriber(config);
  const result = await transcriber(samples, {
    chunk_length_s: 30,
    return_timestamps: false,
    language: config.language,
    task: "transcribe",
  });
  return String(result?.text ?? "").trim();
}

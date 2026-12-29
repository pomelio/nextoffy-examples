// Sound between formats: models speak at 44.1 kHz or in stereo, phones
// record WebM or MP4, and a call is PCM16 LE, 24 kHz, mono.

import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SAMPLE_RATE } from "./lib.mjs";

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

/** Turns a stream of PCM16 LE pieces into 24 kHz mono. Pieces may end anywhere. */
export class Resampler {
  constructor({ rate = SAMPLE_RATE, channels = 1 }) {
    this.channels = channels;
    const shared = gcd(rate, SAMPLE_RATE);
    /** Output samples per `down` input samples. */
    this.up = SAMPLE_RATE / shared;
    this.down = rate / shared;
    this.bytes = Buffer.alloc(0);
    if (this.up === this.down) return;
    // A windowed sinc that keeps what 24 kHz can hold: without it, sharp
    // "s" sounds fold back as noise. One set of weights per phase.
    const cut = Math.min(1, SAMPLE_RATE / rate) * 0.92;
    this.half = Math.ceil(12 / cut);
    this.weights = Array.from({ length: this.up }, (_, phase) => {
      const row = Float64Array.from({ length: this.half * 2 }, (__, tap) => {
        const x = tap - this.half + 1 - phase / this.up;
        const sinc = x === 0 ? 1 : Math.sin(Math.PI * cut * x) / (Math.PI * cut * x);
        return Math.abs(x) >= this.half ? 0 : sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / this.half));
      });
      const sum = row.reduce((all, one) => all + one, 0);
      return row.map((one) => one / sum);
    });
    this.samples = new Float64Array(this.half - 1);
    /** Where the next output sample lies: whole input samples, and a phase. */
    this.at = 0;
    this.phase = 0;
  }

  push(piece) {
    const width = 2 * this.channels;
    const all = this.bytes.length ? Buffer.concat([this.bytes, piece]) : Buffer.from(piece);
    const frames = Math.floor(all.length / width);
    this.bytes = all.subarray(frames * width);
    const mono = new Float64Array(frames);
    for (let i = 0; i < frames; i += 1) {
      let sum = 0;
      for (let channel = 0; channel < this.channels; channel += 1) sum += all.readInt16LE(i * width + channel * 2);
      mono[i] = sum / this.channels;
    }
    return this.up === this.down ? pcm16(mono) : this.convert(mono);
  }

  /** The last samples, still waiting for what comes after them. */
  flush() {
    return this.up === this.down ? Buffer.alloc(0) : this.convert(new Float64Array(this.half));
  }

  convert(mono) {
    const held = new Float64Array(this.samples.length + mono.length);
    held.set(this.samples);
    held.set(mono, this.samples.length);
    const out = [];
    while (this.at + this.half * 2 <= held.length) {
      const row = this.weights[this.phase];
      let sum = 0;
      for (let tap = 0; tap < row.length; tap += 1) sum += row[tap] * held[this.at + tap];
      out.push(sum);
      this.phase += this.down;
      this.at += Math.floor(this.phase / this.up);
      this.phase %= this.up;
    }
    this.samples = held.slice(this.at);
    this.at = 0;
    return pcm16(out);
  }
}

function pcm16(samples) {
  const out = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i += 1) out.writeInt16LE(Math.max(-32_768, Math.min(32_767, Math.round(samples[i]))), i * 2);
  return out;
}

/** A recording (WebM, MP4, Ogg) as PCM16 LE, 24 kHz, mono; needs ffmpeg. */
export async function recordingToPcm(bytes, { signal } = {}) {
  // Safari's MP4 can't be read from a pipe.
  const folder = await mkdtemp(join(tmpdir(), "my-secretary-"));
  try {
    const input = join(folder, "recording");
    await writeFile(input, bytes, { mode: 0o600 });
    return await new Promise((resolve, reject) => {
      const ffmpeg = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", input, "-vn", "-ac", "1", "-ar", String(SAMPLE_RATE), "-f", "s16le", "pipe:1"], { stdio: ["ignore", "pipe", "ignore"], signal });
      const parts = [];
      ffmpeg.stdout.on("data", (part) => parts.push(part));
      ffmpeg.on("error", reject);
      ffmpeg.on("close", (code) => (code === 0 ? resolve(Buffer.concat(parts)) : reject(new Error(`the recording could not be read (ffmpeg ${code})`))));
    });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

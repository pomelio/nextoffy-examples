import { spawn } from "node:child_process";

const ANNEX_B_START = Buffer.from([0, 0, 1]);

/** Grab one frame from an independently decodable H.264 access unit. */
export function stageJpeg(unit) {
  return new Promise((resolve) => {
    const ffmpeg = spawn("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-f", "h264", "-i", "pipe:0",
      "-frames:v", "1",
      "-vf", "scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
      "-f", "image2pipe", "-c:v", "mjpeg", "pipe:1",
    ], { stdio: ["pipe", "pipe", "ignore"], timeout: 3000 });
    const chunks = [];
    ffmpeg.stdout.on("data", (chunk) => chunks.push(chunk));
    ffmpeg.stdin.on("error", () => {});
    ffmpeg.on("error", () => resolve(null));
    ffmpeg.on("close", (code) => {
      resolve(code === 0 && chunks.length ? Buffer.concat(chunks) : null);
    });
    ffmpeg.stdin.end(unit);
  });
}

/** A question waits for a new IDR from this live socket. No earlier frame
 * is reused across a stage or lens change. */
export class StageSnapshots {
  #pending;
  #closed = false;

  constructor(requestKeyframe, { decode = stageJpeg, waitMs = 6000 } = {}) {
    this.requestKeyframe = requestKeyframe;
    this.decode = decode;
    this.waitMs = waitMs;
  }

  capture() {
    if (this.#closed) return Promise.resolve(null);
    if (this.#pending) return this.#pending.result;
    const pending = { decoding: false };
    pending.result = new Promise((resolve) => { pending.resolve = resolve; });
    pending.timer = setTimeout(() => this.#finish(pending, null), this.waitMs);
    this.#pending = pending;
    try {
      this.requestKeyframe();
    } catch {
      this.#finish(pending, null);
    }
    return pending.result;
  }

  offer(unit) {
    const pending = this.#pending;
    if (!pending || pending.decoding || !hasIdr(unit)) return;
    pending.decoding = true;
    Promise.resolve().then(() => this.decode(unit)).then(
      (jpeg) => this.#finish(pending, jpeg),
      () => this.#finish(pending, null),
    );
  }

  close() {
    this.#closed = true;
    if (this.#pending) this.#finish(this.#pending, null);
  }

  #finish(pending, jpeg) {
    if (this.#pending !== pending) return;
    this.#pending = undefined;
    clearTimeout(pending.timer);
    pending.resolve(jpeg);
  }
}

function hasIdr(unit) {
  for (let at = unit.indexOf(ANNEX_B_START); at !== -1; at = unit.indexOf(ANNEX_B_START, at + 3)) {
    if ((unit[at + 3] & 31) === 5) return true;
  }
  return false;
}

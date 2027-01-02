// Clips of the meeting's stage, recorded by the bot itself from its media
// channel: the stage's H.264 as NextOffy sends it (not re-encoded) and the
// room's sound (PCM16 LE, 24 kHz mono), put into an MP4 by ffmpeg.
//
// NextOffy relays every access unit in order (after a gap it restarts at a
// keyframe), so the stream decodes as it is. The bot keeps the frames since
// the last keyframe and starts every clip there (up to a GOP earlier than
// asked); with none yet it asks for one (`{"type": "keyframe"}`).

import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const STREAM_AUDIO_MIX = 1;
const KIND_AUDIO = 0;
const AUDIO_HEADER_BYTES = 6;
/** Frames kept while waiting for the next keyframe. */
const MAX_GOP_FRAMES = 600;
const MAX_GOP_BYTES = 16 << 20;
/** The room's sound: PCM16 LE, 24 kHz mono. */

/** The room's sound in one binary frame (`[1][0][seq u32][PCM16 LE]`), or null. */
export function parseAudioFrame(data) {
  const frame = Buffer.isBuffer(data) ? data : Buffer.from(data ?? []);
  if (frame.length <= AUDIO_HEADER_BYTES || frame[0] !== STREAM_AUDIO_MIX || frame[1] !== KIND_AUDIO) return null;
  return frame.subarray(AUDIO_HEADER_BYTES);
}

/** Whether an Annex B access unit starts a picture on its own (IDR or SPS). */
export function isKeyframe(accessUnit) {
  const bytes = accessUnit;
  for (let i = 0; i + 3 < bytes.length; i++) {
    if (bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 1) {
      const type = bytes[i + 3] & 0x1f;
      if (type === 5 || type === 7) return true;
      i += 2;
    }
  }
  return false;
}

/** Records clips from a meeting's media channel. Feed it every video and
 * audio frame; `record(seconds)` resolves with the clip's frames. */
export class StageRecorder {
  constructor(now = () => Date.now()) {
    this.now = now;
    /** Frames since the last keyframe (each `{timestamp90k, accessUnit}`). */
    this.gop = [];
    this.gopBytes = 0;
    this.clips = [];
  }

  /** Whether a clip can start now (a keyframe has been seen). */
  get ready() {
    return this.gop.length > 0;
  }

  video(frame) {
    if (isKeyframe(frame.accessUnit)) {
      this.gop = [];
      this.gopBytes = 0;
    } else if (this.gop.length === 0) {
      // No keyframe yet: nothing to start from.
      for (const clip of this.clips) if (clip.video.length > 0) clip.video.push(frame);
      return;
    }
    if (this.gop.length < MAX_GOP_FRAMES && this.gopBytes < MAX_GOP_BYTES) {
      this.gop.push(frame);
      this.gopBytes += frame.accessUnit.length;
    } else {
      this.gop = [];
      this.gopBytes = 0;
    }
    for (const clip of this.clips) {
      // A clip waiting for its first keyframe starts with this one.
      if (clip.video.length > 0 || isKeyframe(frame.accessUnit)) clip.video.push(frame);
    }
    this.finish();
  }

  audio(pcm) {
    // Sound starts with the picture, so the two stay together.
    for (const clip of this.clips) if (clip.video.length > 0) clip.audio.push(pcm);
  }

  /** Record `seconds` from now (video from the last keyframe; the sound
   * gets as much silence first, so they stay together). */
  record(seconds) {
    return new Promise((resolve) => {
      const video = [...this.gop];
      const audio = [];
      if (video.length > 0) {
        const lead = (((video.at(-1).timestamp90k - video[0].timestamp90k) >>> 0) / 90_000) + 1 / frameRate(video);
        audio.push(Buffer.alloc(Math.round(Math.min(lead, 30) * 24_000) * 2));
      }
      const clip = { video, audio, until: this.now() + seconds * 1000, resolve };
      this.clips.push(clip);
      // Give up if no picture comes at all.
      setTimeout(() => this.finish(true), seconds * 1000 + 5_000).unref?.();
    });
  }

  /** Hand over the clips whose time is up (`force`: those past their end). */
  finish(force = false) {
    const now = this.now();
    const done = this.clips.filter((clip) => now >= clip.until || (force && now >= clip.until));
    if (done.length === 0) return;
    this.clips = this.clips.filter((clip) => !done.includes(clip));
    for (const clip of done) clip.resolve({ video: clip.video, audio: Buffer.concat(clip.audio) });
  }

  /** Stop: every clip ends now with what it has. */
  close() {
    const clips = this.clips;
    this.clips = [];
    for (const clip of clips) clip.resolve({ video: clip.video, audio: Buffer.concat(clip.audio) });
  }
}

/** Frames a second of the clip's video, from its RTP timestamps (90 kHz). */
export function frameRate(video) {
  if (video.length < 2) return 15;
  let span = (video.at(-1).timestamp90k - video[0].timestamp90k) >>> 0;
  if (span === 0 || span > 90_000 * 120) return 15;
  const fps = ((video.length - 1) * 90_000) / span;
  return Math.min(60, Math.max(1, Math.round(fps * 100) / 100));
}

/** ffmpeg arguments: raw H.264 (+ PCM16 LE 24 kHz mono) → MP4 (H.264 copied,
 * each frame timed from the frame rate; AAC). */
export function muxArgs({ videoPath, audioPath, fps, output }) {
  return [
    "-hide_banner",
    "-loglevel",
    "error",
    "-framerate",
    String(fps),
    "-f",
    "h264",
    "-i",
    videoPath,
    ...(audioPath ? ["-f", "s16le", "-ar", "24000", "-ac", "1", "-i", audioPath] : []),
    "-c:v",
    "copy",
    // Raw H.264 has no timestamps: without them `-shortest` drops the sound.
    "-bsf:v",
    `setts=ts=N/(${fps}*TB)`,
    ...(audioPath ? ["-c:a", "aac", "-b:a", "64k", "-shortest"] : []),
    "-movflags",
    "+faststart",
    "-y",
    output,
  ];
}

/** The clip as an MP4 (`null` when there is no picture or ffmpeg fails). */
export async function clipToMp4(clip) {
  if (clip.video.length === 0) return null;
  const folder = await mkdtemp(join(tmpdir(), "assistant-clip-"));
  try {
    const videoPath = join(folder, "stage.h264");
    await writeFile(videoPath, Buffer.concat(clip.video.map((frame) => frame.accessUnit)));
    let audioPath = null;
    if (clip.audio.length > 0) {
      audioPath = join(folder, "room.pcm");
      await writeFile(audioPath, clip.audio);
    }
    const output = join(folder, "clip.mp4");
    const ok = await new Promise((resolve) => {
      const ffmpeg = spawn("ffmpeg", muxArgs({ videoPath, audioPath, fps: frameRate(clip.video), output }), { stdio: "ignore" });
      ffmpeg.on("error", () => resolve(false));
      ffmpeg.on("close", (code) => resolve(code === 0));
    });
    return ok ? await readFile(output) : null;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

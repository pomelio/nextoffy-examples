import assert from "node:assert/strict";
import { test } from "node:test";

import { StageRecorder, frameRate, isKeyframe, muxArgs, parseAudioFrame } from "../clip.mjs";

const IDR = Buffer.from([0, 0, 0, 1, 0x67, 1, 2, 0, 0, 0, 1, 0x65, 9]);
const P = Buffer.from([0, 0, 0, 1, 0x41, 9]);
const frame = (accessUnit, timestamp90k) => ({ accessUnit, timestamp90k });

test("keyframes are IDR or SPS units", () => {
  assert.ok(isKeyframe(IDR));
  assert.ok(isKeyframe(Buffer.from([0, 0, 1, 0x65, 1])));
  assert.ok(!isKeyframe(P));
});

test("room audio frames carry PCM after a six-byte header", () => {
  const pcm = parseAudioFrame(Buffer.from([1, 0, 0, 0, 0, 7, 10, 20]));
  assert.deepEqual([...pcm], [10, 20]);
  assert.equal(parseAudioFrame(Buffer.from([3, 1, 0, 0, 0, 7, 10])), null);
});

test("a clip starts at the last keyframe and lasts its seconds", async () => {
  let now = 0;
  const recorder = new StageRecorder(() => now);
  recorder.video(frame(P, 0)); // before any keyframe: not kept
  assert.ok(!recorder.ready);
  recorder.video(frame(IDR, 3000));
  recorder.video(frame(P, 6000));
  assert.ok(recorder.ready);
  const clip = recorder.record(2);
  recorder.audio(Buffer.from([1, 2]));
  now = 1000;
  recorder.video(frame(P, 9000));
  now = 2000;
  recorder.audio(Buffer.from([3, 4]));
  recorder.video(frame(P, 12000));
  const { video, audio } = await clip;
  assert.equal(video.length, 4);
  assert.ok(isKeyframe(video[0].accessUnit));
  // Silence for the frames before the request (1/30 s span + one frame at 30 fps).
  const lead = Math.round((3000 / 90_000 + 1 / 30) * 24_000) * 2;
  assert.equal(audio.length, lead + 4);
  assert.ok(audio.subarray(0, lead).every((byte) => byte === 0));
  assert.deepEqual([...audio.subarray(lead)], [1, 2, 3, 4]);
});

test("a clip asked before any keyframe starts at the first one", async () => {
  let now = 0;
  const recorder = new StageRecorder(() => now);
  const clip = recorder.record(1);
  recorder.audio(Buffer.from([9])); // before the picture: dropped
  recorder.video(frame(P, 0));
  recorder.video(frame(IDR, 3000));
  recorder.audio(Buffer.from([1]));
  recorder.video(frame(P, 6000));
  now = 1000;
  recorder.video(frame(P, 9000));
  const { video, audio } = await clip;
  assert.deepEqual([...audio], [1]);
  assert.equal(video.length, 3);
  assert.ok(isKeyframe(video[0].accessUnit));
});

test("the frame rate comes from the RTP timestamps", () => {
  const video = Array.from({ length: 31 }, (_, i) => frame(P, i * 3000));
  assert.equal(frameRate(video), 30);
  assert.equal(frameRate([frame(P, 0)]), 15);
});

test("ffmpeg copies the video and adds the room's sound", () => {
  const args = muxArgs({ videoPath: "v.h264", audioPath: "a.pcm", fps: 25, output: "o.mp4" });
  assert.deepEqual(args.slice(args.indexOf("-framerate"), args.indexOf("-framerate") + 2), ["-framerate", "25"]);
  assert.ok(args.includes("s16le") && args.includes("24000"));
  assert.equal(args[args.indexOf("-c:v") + 1], "copy");
  assert.equal(args[args.indexOf("-bsf:v") + 1], "setts=ts=N/(25*TB)");
  assert.ok(!muxArgs({ videoPath: "v", audioPath: null, fps: 15, output: "o" }).includes("s16le"));
});

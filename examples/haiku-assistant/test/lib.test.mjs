import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import {
  MODEL,
  buildCoachPrompt,
  buildPrompt,
  cleanReply,
  parseNote,
  parsePicture,
  rateLimiter,
  verifySignature,
} from "../lib.mjs";

test("signatures verify within five minutes only", () => {
  const tag = createHmac("sha256", "nobs_s").update("1000.a,b").digest("hex");
  assert.ok(verifySignature("nobs_s", `t=1000,v1=${tag}`, "a,b", 1100));
  assert.ok(!verifySignature("nobs_s", `t=1000,v1=${tag}`, "a,b", 1400));
  assert.ok(!verifySignature("nobs_s", `t=1000,v1=${tag}`, "a,c", 1000));
  assert.ok(!verifySignature("other", `t=1000,v1=${tag}`, "a,b", 1000));
  assert.ok(!verifySignature("nobs_s", "garbage", "a,b", 1000));
});

test("the prompt carries the conversation and the latest message", () => {
  const prompt = buildPrompt({ authorName: 'Bob "B"', text: "Lunch?", transcript: "Bob at 10:00:\nHi" });
  assert.match(prompt, /<conversation>\nBob at 10:00:\nHi\n<\/conversation>/);
  assert.match(prompt, /<latest_message from="Bob  B ">\nLunch\?/);
  assert.ok(!buildPrompt({ authorName: "Bob", text: "Hi", transcript: "" }).includes("<conversation>"));
});

test("SKIP and empty answers send nothing", () => {
  assert.equal(cleanReply("SKIP"), null);
  assert.equal(cleanReply(" skip. "), null);
  assert.equal(cleanReply(""), null);
  assert.equal(cleanReply(" Sure, Friday works. "), "Sure, Friday works.");
  assert.equal(cleanReply("x".repeat(3000)).length, 2000);
});

test("one reply per conversation per gap", () => {
  const allow = rateLimiter(1000);
  assert.ok(allow("c", 0));
  assert.ok(!allow("c", 500));
  assert.ok(allow("d", 500));
  assert.ok(allow("c", 1500));
});

test("the model is the cheapest Haiku", () => {
  assert.equal(MODEL, "claude-haiku-5-5");
});

test("stage pictures parse; audio and junk do not", () => {
  const jpeg = Buffer.from([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]);
  const header = Buffer.alloc(14);
  header[0] = 1;
  header[1] = 2;
  header.writeUInt32BE(7, 2);
  header.writeUInt32BE(5000, 6);
  header.writeUInt16BE(1280, 10);
  header.writeUInt16BE(720, 12);
  const picture = parsePicture(Buffer.concat([header, jpeg]));
  assert.deepEqual(
    { seq: picture.seq, ms: picture.ms, width: picture.width, height: picture.height },
    { seq: 7, ms: 5000, width: 1280, height: 720 },
  );
  assert.deepEqual([...picture.jpeg], [...jpeg]);
  const audio = Buffer.concat([Buffer.from([1, 0, 0, 0, 0, 1]), Buffer.alloc(960)]);
  assert.equal(parsePicture(audio), null);
  assert.equal(parsePicture(Buffer.concat([header, Buffer.from("not a jpeg")])), null);
  assert.equal(parsePicture(Buffer.alloc(3)), null);
});

test("the coach prompt says whose picture it is and what was noted", () => {
  const prompt = buildCoachPrompt({ ownerName: "Ava", title: 'Q4 "plan"', sourceIsOwner: false, previousNote: "Revenue\n- up 5%" });
  assert.match(prompt, /the meeting "Q4  plan "/);
  assert.match(prompt, /another participant/);
  assert.match(prompt, /<previous_note>\nRevenue\n- up 5%\n<\/previous_note>/);
  assert.match(buildCoachPrompt({ ownerName: "Ava", sourceIsOwner: true }), /Ava themselves/);
});

test("notes have a title and a body; SKIP shows nothing", () => {
  assert.deepEqual(parseNote("**Q4 revenue**\n- Up 5%\n- Ask: why EMEA?"), { title: "Q4 revenue", body: "- Up 5%\n- Ask: why EMEA?" });
  assert.deepEqual(parseNote("## Roadmap"), { title: "Roadmap", body: "" });
  assert.equal(parseNote("SKIP"), null);
  assert.equal(parseNote(" skip. "), null);
  assert.equal(parseNote(""), null);
  assert.equal(parseNote("x".repeat(300)).title.length, 80);
});

test("copilot questions say where the owner is and keep the question apart", async () => {
  const { buildAskPrompt } = await import("../lib.mjs");
  const camera = buildAskPrompt({ ownerName: "Jay", question: "What building is this?", context: "meeting.camera", hasPicture: true });
  assert.match(camera, /screenshot is from the shared meeting stage/);
  assert.match(camera, /<question from="Jay">\nWhat building is this\?\n<\/question>/);
  const blind = buildAskPrompt({ ownerName: "Jay", question: "Hi", context: "meeting", hasPicture: false });
  assert.match(blind, /no picture is available/);
  const chat = buildAskPrompt({ ownerName: 'J"ay', question: "What now?", context: "chat", transcript: "Ava: hello" });
  assert.match(chat, /<conversation>\nAva: hello\n<\/conversation>/);
  assert.match(chat, /from="J ay"/);
});

test("photos and clips are told apart from questions", async () => {
  const { asksAboutStage, captureIntent, clipSeconds } = await import("../lib.mjs");
  assert.deepEqual(captureIntent("take a picture"), { kind: "photo" });
  assert.deepEqual(captureIntent("Snap a photo of this slide"), { kind: "photo" });
  assert.deepEqual(captureIntent("拍一张照片"), { kind: "photo" });
  assert.deepEqual(captureIntent("record a 3 second video"), { kind: "video", seconds: 3 });
  assert.deepEqual(captureIntent("record video"), { kind: "video", seconds: 5 });
  assert.deepEqual(captureIntent("请录制三秒视频"), { kind: "video", seconds: 3 });
  assert.deepEqual(captureIntent("录一段十五秒的视频"), { kind: "video", seconds: 15 });
  assert.equal(captureIntent("What building is this?"), null);
  assert.equal(captureIntent("What is in this picture?"), null);
  assert.equal(captureIntent(""), null);
  for (const question of ["这是哪里？", "台上的是什么？", "视频里是什么？", "Where is this?", "What building is this?"]) {
    assert.equal(asksAboutStage(question), true, question);
  }
  assert.equal(asksAboutStage("请录制三秒视频"), false);
  assert.equal(clipSeconds("record 90 seconds"), 30);
  assert.equal(clipSeconds("二十秒"), 20);
  assert.equal(clipSeconds("二十五秒"), 25);
});

test("capture cards show the media and say what went wrong", async () => {
  const { captureCard, captureProblem, isChinese } = await import("../lib.mjs");
  const card = captureCard({ kind: "video", file: "f1", seconds: 3, title: "", body: "", chinese: false });
  assert.match(card, /^# Video\n/);
  assert.match(card, /3-second clip/);
  assert.match(card, /!\[Just recorded\]\(attachment:f1\)$/);
  assert.match(captureCard({ kind: "photo", file: "f2", title: "A sofa", body: "A man on a red sofa.", chinese: false }), /^# A sofa\n\nA man on a red sofa\.\n\n!\[Just taken\]\(attachment:f2\)$/);
  assert.match(captureProblem("not_in_meeting", "photo", true), /请先加入会议再让我拍照/);
  assert.match(captureProblem("timeout", "video", false), /^# No video/);
  assert.ok(isChinese("请录制三秒视频"));
  assert.ok(!isChinese("take a picture"));
});

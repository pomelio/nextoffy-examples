import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import { ffmpegArgs, languageOf, parseIntent, photoCard, ruleIntent, sttConfig, verifySignature, withTitle } from "../lib.mjs";

test("NextOffy's signature is checked within the window", () => {
  const secret = "nobs_test";
  const t = 1_000;
  const v1 = createHmac("sha256", secret).update(`${t}.a,b`).digest("hex");
  assert.ok(verifySignature(secret, `t=${t},v1=${v1}`, "a,b", 1_100));
  assert.ok(!verifySignature(secret, `t=${t},v1=${v1}`, "a,c", 1_100));
  assert.ok(!verifySignature(secret, `t=${t},v1=${v1}`, "a,b", 2_000));
  assert.ok(!verifySignature(secret, "t=1000", "a,b", 1_000));
});

test("the vendor picks the speech to text provider", () => {
  assert.deepEqual(sttConfig({}), { provider: "local", model: "onnx-community/whisper-base", cache: ".cache", language: "chinese" });
  assert.equal(sttConfig({ WHISPER_LANGUAGE: "english" }).language, "english");
  assert.equal(sttConfig({ STT_PROVIDER: "elevenlabs", ELEVENLABS_API_KEY: "k" }).model, "scribe_v2");
  assert.throws(() => sttConfig({ STT_PROVIDER: "elevenlabs" }), /ELEVENLABS_API_KEY/);
  assert.throws(() => sttConfig({ STT_PROVIDER: "other" }), /unknown/);
  const args = ffmpegArgs();
  assert.deepEqual(args.slice(args.indexOf("-ar"), args.indexOf("-ar") + 2), ["-ar", "16000"]);
  assert.ok(args.includes("f32le") && args.at(-1) === "pipe:1");
});

test("photo requests are understood without Claude too", () => {
  for (const said of ["拍摄一张照片", "帮我拍张照", "Take a photo", "take picture please"]) {
    assert.equal(ruleIntent(said).action, "take_photo", said);
  }
  assert.equal(ruleIntent("what time is it").action, "answer");
  assert.match(ruleIntent("hello").markdown, /^# /);
});

test("Claude's answer becomes an intent, falling back to the rules", () => {
  assert.deepEqual(parseIntent('{"action":"take_photo","answer":""}', "x"), { action: "take_photo" });
  const answer = parseIntent({ action: "answer", answer: "It is sunny." }, "weather?");
  assert.equal(answer.markdown, "# Answer\n\nIt is sunny.");
  assert.equal(parseIntent("not json", "拍照片").action, "take_photo");
  assert.equal(withTitle("# Weather\nSunny", "x"), "# Weather\nSunny");
});

test("a photo card shows the picture and the buttons, in the owner's language", () => {
  const card = photoCard({ file: "f1", description: "悉尼歌剧院。", language: "zh" });
  assert.match(card, /^# 照片\n/);
  assert.match(card, /!\[刚拍的照片\]\(attachment:f1\)/);
  const form = JSON.parse(card.split("```form\n")[1].split("\n```")[0]);
  assert.deepEqual(form.actions.map((action) => action.id), ["again", "done"]);
  assert.ok(form.actions.every((action) => action.submit === false));
  assert.match(photoCard({ file: "f2", language: "en" }), /^# Photo\n\nHere is the meeting.s stage/);
  assert.equal(languageOf("拍摄一张照片"), "zh");
  assert.equal(languageOf("take a photo"), "en");
});

test("clip requests are understood, with their length", async () => {
  const { clipSeconds, parseIntent, ruleIntent, secondsIn, stillArgs, videoCard } = await import("../lib.mjs");
  assert.deepEqual(ruleIntent("请录制三秒视频"), { action: "record_video", seconds: 3 });
  assert.deepEqual(ruleIntent("帮我录一段视频"), { action: "record_video", seconds: 5 });
  assert.deepEqual(ruleIntent("record a 10 second video"), { action: "record_video", seconds: 10 });
  assert.equal(ruleIntent("拍摄一张照片").action, "take_photo");
  assert.equal(secondsIn("录 45 秒"), 30);
  assert.equal(clipSeconds(0), 5);
  assert.deepEqual(parseIntent('{"action":"record_video","seconds":3,"answer":""}', "x"), { action: "record_video", seconds: 3 });
  assert.deepEqual(parseIntent({ action: "record_video", seconds: 99, answer: "" }, "x"), { action: "record_video", seconds: 30 });
  const card = videoCard({ file: "v1", seconds: 3, language: "zh" });
  assert.match(card, /^# 视频\n\n这是刚才录的 3 秒视频。/);
  assert.match(card, /!\[刚录的视频\]\(attachment:v1\)/);
  const form = JSON.parse(card.split("```form\n")[1].split("\n```")[0]);
  assert.deepEqual(form.actions.map((action) => action.label), ["再录一段", "完成"]);
  const args = stillArgs("/tmp/clip", 1);
  assert.deepEqual(args.slice(args.indexOf("-ss"), args.indexOf("-ss") + 4), ["-ss", "1", "-i", "/tmp/clip"]);
});

test("outside a meeting the bot says it only sees the stage", async () => {
  const { refusalText } = await import("../lib.mjs");
  assert.match(refusalText("not_in_meeting", true, false), /会议的舞台.*拍照/);
  assert.match(refusalText("not_in_meeting", false, true), /meeting's stage.*record/);
  assert.match(refusalText("asleep", true, false), /休眠/);
});

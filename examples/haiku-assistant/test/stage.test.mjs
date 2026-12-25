import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { WebSocket } from "ws";
import { StageSnapshots, stageJpeg } from "../stage.mjs";
import { SettingsStore } from "../settings-store.mjs";

test("stage capture waits for a fresh IDR and cancels on media stop", async () => {
  const before = Buffer.from([0, 0, 1, 0x65, 1]);
  const after = Buffer.from([0, 0, 0, 1, 0x65, 2]);
  const delta = Buffer.from([0, 0, 1, 0x61, 3]);
  let requests = 0;
  const decoded = [];
  const stage = new StageSnapshots(() => { requests++; }, {
    decode: async (unit) => { decoded.push(unit); return unit; },
    waitMs: 100,
  });
  stage.offer(before);
  const first = stage.capture();
  assert.equal(stage.capture(), first);
  stage.offer(delta);
  stage.offer(after);
  assert.deepEqual(await first, after);
  assert.deepEqual(decoded, [after]);
  assert.equal(requests, 1);
  const pending = stage.capture();
  stage.close();
  stage.offer(after);
  assert.equal(await pending, null);
  assert.equal(await stage.capture(), null);
});

const ffmpegAvailable = spawnSync("ffmpeg", ["-version"]).status === 0;

test("signed stage question uploads the same fresh screenshot shown to the model", {
  skip: ffmpegAvailable ? false : "requires ffmpeg",
  timeout: 20_000,
}, async (t) => {
  const app = "sample-app", secret = "sample-shared-secret", meeting = "meeting-example";
  const firstOwner = randomUUID(), secondOwner = randomUUID();
  const dir = await mkdtemp(join(tmpdir(), "haiku-card-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const key = Buffer.alloc(32, 9);
  const store = new SettingsStore({ dir, key });
  await store.update(firstOwner, { anthropic_key: "mock", tts_key: "legacy-tts" });
  await store.update(secondOwner, { anthropic_key: "mock" });
  const modelRequests = [], commands = [], uploads = [];
  const mock = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const bytes = Buffer.concat(chunks);
    const json = (obj) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(obj));
    if (req.url === "/upload") {
      uploads.push({ bytes, type: req.headers["content-type"] });
      return res.writeHead(200).end();
    }
    const body = JSON.parse(bytes);
    if (req.url === "/v1/messages") {
      modelRequests.push(body);
      const last = body.messages.at(-1);
      if (last.role === "user" && typeof last.content === "string") {
        return json({
          id: "msg_example", type: "message", role: "assistant", model: body.model,
          content: [{ type: "tool_use", id: "tool_1", name: "view_stage", input: {} }],
          stop_reason: "tool_use", usage: { input_tokens: 1, output_tokens: 1 },
        });
      }
      const failed = last.content[0].is_error;
      return json({
        id: "msg_example", type: "message", role: "assistant", model: body.model,
        content: [{ type: "text", text: failed ? "# No stage picture" : "# Opera house\nA landmark." }],
        stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 },
      });
    }
    if (body.query.includes("exchangeBotToken")) {
      return json({ data: { exchangeBotToken: {
        accessToken: body.variables.installation, expiresAt: "2100-01-01T00:00:00Z",
      } } });
    }
    const { command, parameters } = body.variables;
    const installation = req.headers.authorization.slice("Bearer ".length);
    commands.push({ command, parameters, installation });
    if (command === "files.upload") {
      return json({ data: { botCommand: { upload_url: origin + "/upload", file: "stage-file" } } });
    }
    return json({ data: { botCommand: {} } });
  });
  const listening = once(mock, "listening");
  mock.listen(0, "127.0.0.1");
  await listening;
  t.after(() => { mock.closeAllConnections(); mock.close(); });
  const origin = `http://127.0.0.1:${mock.address().port}`;
  const bot = spawn(process.execPath, [new URL("../bot.mjs", import.meta.url).pathname], {
    env: {
      PATH: process.env.PATH, BOT_PORT: "0", BOT_APP_ID: app, BOT_SECRET: secret,
      ANTHROPIC_BASE_URL: origin, NEXTOFFY_URL: origin,
      SETTINGS_DIR: dir, SETTINGS_KEY: key.toString("base64"), FAKE_SPEECH_TRACE: join(dir, "tts-trace"),
      NODE_OPTIONS: `--import=${new URL("./fake-eleven.mjs", import.meta.url).pathname}`,
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(() => bot.kill());
  const logs = createInterface({ input: bot.stdout });
  t.after(() => logs.close());
  let port;
  for await (const line of logs) {
    const match = /Haiku assistant on http:\/\/127\.0\.0\.1:(\d+)\/events/.exec(line);
    if (match) { port = Number(match[1]); break; }
  }
  assert.ok(port, "Haiku started");
  bot.stdout.resume();

  function sign(payload) {
    const seconds = Math.floor(Date.now() / 1000);
    return `t=${seconds},v1=${createHmac("sha256", secret).update(`${seconds}.${payload}`).digest("hex")}`;
  }

  async function openMedia(installation) {
    const session = installation + "-media";
    const ws = new WebSocket(`ws://127.0.0.1:${port}/media`, "nextoffy.media.1", { headers: {
      "x-nextoffy-app": app,
      "x-nextoffy-session": session,
      "x-nextoffy-installations": installation,
      "x-nextoffy-signature": sign(`${installation}.${session}`),
    } });
    t.after(() => ws.terminate());
    await once(ws, "open");
    ws.send(JSON.stringify({ type: "start", meeting, installation, video: { receive: true } }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    return ws;
  }
  async function ask(installation, id, picture = true) {
    const body = JSON.stringify({
      installation, id, type: "copilot.asked",
      data: { ask: id, context: "meeting.camera", meeting, text: "这是哪里？", picture },
    });
    const result = await fetch(`http://127.0.0.1:${port}/events`, {
      method: "POST", body, headers: { "x-nextoffy-app": app, "x-nextoffy-signature": sign(body) },
    });
    assert.equal(result.status, 204);
  }
  function accessUnit(color) {
    const video = spawnSync("ffmpeg", [
      "-v", "error", "-f", "lavfi", "-i", `color=${color}:size=160x120`,
      "-frames:v", "1", "-c:v", "libx264", "-f", "h264", "pipe:1",
    ]);
    assert.equal(video.status, 0, video.stderr?.toString());
    return video.stdout;
  }
  function frame(unit, sequence) {
    const header = Buffer.alloc(10);
    header[0] = 3;
    header[1] = 1;
    header.writeUInt32BE(sequence, 2);
    return Buffer.concat([header, unit]);
  }

  const first = await openMedia(firstOwner);
  const second = await openMedia(secondOwner);
  const old = accessUnit("blue"), fresh = accessUnit("red");
  const expectedImage = await stageJpeg(fresh);
  assert.ok(expectedImage?.length);
  assert.notDeepEqual(await stageJpeg(old), expectedImage);
  first.send(frame(old, 0));
  const notice = JSON.stringify({ type: "picture", seq: 1, source: "speaker" });
  const jpeg = Buffer.alloc(16);
  jpeg[0] = 1; jpeg[1] = 2; jpeg.writeUInt32BE(1, 2); jpeg[14] = 0xff; jpeg[15] = 0xd8;
  first.send(notice);
  first.send(jpeg);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(modelRequests.length, 0, "Stage frames alone do not invoke the model");
  assert.equal(commands.length, 0, "Stage frames alone do not create cards");

  const keyframe = once(first, "message");
  await ask(firstOwner, "ask-with-image");
  assert.equal(JSON.parse((await keyframe)[0]).type, "keyframe");
  first.send(frame(fresh, 1));
  await t.waitFor(() => {
    assert.equal(commands.filter(({ command }) => command === "assist.card").length, 1);
  }, { timeout: 8000 });
  assert.equal(modelRequests.length, 2);
  assert.match(modelRequests[0].messages[0].content, /这是哪里/);
  assert.ok(modelRequests[0].tools.some((tool) => tool.name === "view_stage"));
  const content = modelRequests[1].messages.at(-1).content[0].content;
  assert.deepEqual(Buffer.from(content[1].source.data, "base64"), expectedImage);
  assert.deepEqual(uploads, [{ bytes: expectedImage, type: "image/jpeg" }]);
  assert.deepEqual(commands.map(({ command }) => command), ["files.upload", "files.complete", "assist.card"]);
  const [, completed, card] = commands;
  assert.equal(completed.parameters.sha256, createHash("sha256").update(expectedImage).digest("hex"));
  assert.equal(card.installation, firstOwner);
  assert.equal(card.parameters.reply_to, "ask-with-image");
  assert.equal(card.parameters.meeting, meeting);
  assert.match(card.parameters.markdown, /Opera house[\s\S]+!\[Meeting stage\]\(attachment:stage-file\)/);

  const shutdown = once(second, "message");
  await ask(secondOwner, "ask-on-stop");
  assert.equal(JSON.parse((await shutdown)[0]).type, "keyframe");
  second.send(JSON.stringify({ type: "stop", reason: "not_allowed" }));
  await t.waitFor(() => {
    const stopped = commands.find(({ parameters }) => parameters.reply_to === "ask-on-stop");
    assert.equal(stopped?.installation, secondOwner);
    assert.match(stopped.parameters.markdown, /No stage picture/);
  }, { timeout: 2000 });
  assert.equal(modelRequests.length, 4);
  assert.equal(uploads.length, 1);
  const trace = await readFile(join(dir, "tts-trace"), "utf8").catch((error) => { if (error.code === "ENOENT") return ""; throw error; });
  assert.equal(trace, "", "a legacy text-to-speech key must not trigger spoken answers");
});

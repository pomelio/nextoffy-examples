import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { WebSocket } from "ws";
import { SettingsStore } from "../settings-store.mjs";
import { SettingsStore as PhoneSettings } from "../../phone-assistant/settings-store.mjs";
import { encodeAudio } from "../../phone-assistant/lib.mjs";
import { frame } from "../../phone-assistant/test/helpers.mjs";

for (const kind of ["haiku", "haiku-legacy", "phone"]) test(`${kind}: personal video call hears the owner and looks only when asked`, { timeout: 20_000, skip: spawnSync("ffmpeg", ["-version"]).status !== 0 }, async (t) => {
  const app = "test-app", secret = "test-secret", installation = randomUUID(), meeting = randomUUID();
  const isHaiku = kind.startsWith("haiku");
  const dir = await mkdtemp(join(tmpdir(), "nextoffy-personal-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const key = Buffer.alloc(32, 7);
  if (isHaiku) await new SettingsStore({ dir, key }).update(installation, { stt_key: "test-stt", ...(kind === "haiku-legacy" ? { tts_key: "legacy-tts" } : {}) });
  else await new PhoneSettings({ dir, key }).update(installation, { anthropic_key: "test", elevenlabs_key: "test-speech" });
  const commands = [], requests = [], uploads = [];
  let origin;
  const mock = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const bytes = Buffer.concat(chunks);
    const send = (body) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (req.url === "/upload") { uploads.push(bytes); return res.writeHead(200).end(); }
    const body = JSON.parse(bytes);
    if (req.url === "/v1/messages") {
      requests.push(body);
      const initial = typeof body.messages.at(-1).content === "string";
      return send({ id: "msg", type: "message", role: "assistant", model: body.model,
        content: initial ? [{ type: "tool_use", id: "look", name: "view_stage", input: {} }] : [{ type: "text", text: "# Sydney Opera House\nIt is the Sydney Opera House." }],
        stop_reason: initial ? "tool_use" : "end_turn", usage: { input_tokens: 1, output_tokens: 1 } });
    }
    if (body.query.includes("exchangeBotToken")) return send({ data: { exchangeBotToken: { accessToken: installation, expiresAt: "2100-01-01T00:00:00Z" } } });
    commands.push({ name: body.variables.command, params: body.variables.parameters });
    return send({ data: { botCommand: body.variables.command === "files.upload" ? { upload_url: `${origin}/upload`, file: "image" } : {} } });
  });
  mock.listen(0, "127.0.0.1"); await once(mock, "listening");
  t.after(() => { mock.closeAllConnections(); mock.close(); });
  origin = `http://127.0.0.1:${mock.address().port}`;
  const botPath = isHaiku ? new URL("../bot.mjs", import.meta.url) : new URL("../../phone-assistant/bot.mjs", import.meta.url);
  const bot = spawn(process.execPath, [botPath.pathname], { env: {
    PATH: process.env.PATH, BOT_PORT: "0", BOT_APP_ID: app, BOT_SECRET: secret, ANTHROPIC_API_KEY: "test",
    ANTHROPIC_BASE_URL: origin, NEXTOFFY_URL: origin, SETTINGS_DIR: dir, SETTINGS_KEY: key.toString("base64"),
    FAKE_SPEECH_TRACE: join(dir, "tts-trace"),
    NODE_OPTIONS: `--import=${new URL("./fake-eleven.mjs", import.meta.url).pathname}`,
  }, stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => bot.kill());
  const logs = createInterface({ input: bot.stdout }); t.after(() => logs.close());
  let port; for await (const line of logs) { const m = /(?:Haiku assistant|Phone Assistant) on http:\/\/127\.0\.0\.1:(\d+)/.exec(line); if (m) { port = Number(m[1]); break; } }
  assert.ok(port); bot.stdout.resume();
  const session = randomUUID(), seconds = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", secret).update(`${seconds}.${installation}.${session}`).digest("hex");
  const ws = new WebSocket(`ws://127.0.0.1:${port}/media`, "nextoffy.media.2", { headers: {
    "x-nextoffy-app": app, "x-nextoffy-session": session, "x-nextoffy-installations": installation,
    "x-nextoffy-signature": `t=${seconds},v1=${sig}`,
  } });
  t.after(() => ws.terminate()); await once(ws, "open");
  let outgoing = 0, keyframes = 0;
  ws.on("message", (data, binary) => { if (binary && data[0] === 4) outgoing++; else if (!binary && JSON.parse(String(data)).type === "keyframe") keyframes++; });
  ws.send(JSON.stringify({ type: "start", personal_call: true, meeting, installation, owner: { name: "Owner" },
    video: { receive: true }, streams: [{ id: 1, kind: "audio", direction: "from_meeting" }, { id: 4, kind: "audio", direction: "to_meeting" }] }));
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(requests.length, 0);
  for (let n = 0; n < 60; n++) ws.send(encodeAudio(n, frame(n < 20 ? 6000 : 20), 1));
  await t.waitFor(() => assert.equal(keyframes, 1), { timeout: 6000 });
  const video = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=red:size=160x120", "-frames:v", "1", "-c:v", "libx264", "-f", "h264", "pipe:1"]);
  assert.equal(video.status, 0);
  const header = Buffer.alloc(10); header[0] = 3; header[1] = 1;
  ws.send(Buffer.concat([header, video.stdout]));
  await t.waitFor(() => assert.ok(commands.some(({ name }) => name === "assist.card") && (isHaiku || outgoing > 0)), { timeout: 6000 });
  if (isHaiku) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(outgoing, 0, "Haiku must not send any audio frames");
    const trace = await readFile(join(dir, "tts-trace"), "utf8").catch((error) => { if (error.code === "ENOENT") return ""; throw error; });
    assert.equal(trace, "", "Haiku must not call text-to-speech even with a legacy key");
  }
  assert.equal(requests.length, 2);
  assert.ok(requests[0].tools.some((tool) => tool.name === "view_stage"));
  assert.equal(uploads.length, 1);
  assert.deepEqual(commands.map(({ name }) => name), ["files.upload", "files.complete", "assist.card"]);
  assert.match(commands[2].params.markdown, /Sydney Opera House[\s\S]+!\[Meeting stage\]\(attachment:image\)/);
  ws.close(); await once(ws, "close");
});

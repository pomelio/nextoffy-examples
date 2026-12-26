// Phone Assistant: a NextOffy bot that answers your calls while you are
// away, and talks with the caller (delegated calls, docs: /docs/delegation).
//
// 1. Someone calls you. With Calls delegation on, NextOffy sends this bot
//    `call.ringing` and waits 5 seconds before ringing your devices.
// 2. If you saved your Claude and ElevenLabs keys on the settings page,
//    the bot answers (`calls.answer`). NextOffy then opens a WebSocket to
//    `media_url` (subprotocol `nextoffy.media.2`): the caller's voice comes
//    in, the bot's voice goes out (call.mjs).
// 3. When the call ends, the bot sends you a note (`owner.notify`): who
//    called, why, and how urgent it is. It stays in the bot's history.
//
// Without the keys your devices ring as usual, and the bot tells you in
// NextOffy which key is missing (problems.mjs).
//
//   cp .env.example .env    # BOT_APP_ID, BOT_SECRET, SETTINGS_KEY, NEXTOFFY_URL
//   npm install && npm start

import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

import Anthropic from "@anthropic-ai/sdk";
import { WebSocketServer } from "ws";

import { botClient } from "../bot-graphql/client.mjs";
import { webhookHandler } from "../bot-graphql/webhook.mjs";
import { CallLog } from "./call-log.mjs";
import { PhoneCall } from "./call.mjs";
import { MODEL, greeting, speechOptions, verifySignature } from "./lib.mjs";
import { phoneTurn } from "./phone-agent.mjs";
import { Notices, missedText, missingKeys, missingText, refusedText, serviceText } from "./problems.mjs";
import { settingsHandler } from "./settings.mjs";
import { SettingsStore, settingsKey } from "./settings-store.mjs";
import { SpeechCache, transcribe } from "./speech.mjs";
import { cardMarkdown, runAgent } from "../haiku-assistant/agent.mjs";
import { StageSnapshots } from "../haiku-assistant/stage.mjs";
import { parseVideoFrame } from "../haiku-assistant/video.mjs";

const PORT = Number(process.env.BOT_PORT ?? 53730);
const SECRET = process.env.BOT_SECRET;
const APP_ID = process.env.BOT_APP_ID;
if (!SECRET || !APP_ID) throw new Error("Set BOT_APP_ID and BOT_SECRET (developer.nextoffy.com → Your bots)");
if (!process.env.SETTINGS_KEY) throw new Error("Set SETTINGS_KEY (openssl rand -base64 32): owners' keys are sealed with it");
const NEXTOFFY_URL = process.env.NEXTOFFY_URL ?? "http://localhost:53173";
const MEDIA_PROTOCOL = "nextoffy.media.2";

const log = (...parts) => console.log(new Date().toISOString().slice(11, 19), ...parts);

/** Each owner's own keys and choices (settings.mjs, settings-store.mjs). */
const settings = new SettingsStore({ dir: process.env.SETTINGS_DIR ?? "./data", key: settingsKey(process.env.SETTINGS_KEY) });

/** Spoken audio kept per owner, so repeated text needs no text-to-speech request. */
const voices = new SpeechCache({ dir: process.env.SETTINGS_DIR ?? "./data" });
// Phrases not played for 30 days are deleted: at start, then once a day.
const sweepVoices = () =>
  voices.sweep().then(
    (gone) => gone && log(`speech cache: deleted ${gone} phrases not played for 30 days`),
    (error) => log(`speech cache: ${error.message}`),
  );
sweepVoices();
setInterval(sweepVoices, 86_400_000).unref();

/** What was said in calls: callers are told it is kept for up to 30 days. */
const callLog = new CallLog({ dir: process.env.SETTINGS_DIR ?? "./data" });
const sweepCalls = () =>
  callLog.sweep().then(
    (gone) => gone && log(`call log: deleted ${gone} days`),
    (error) => log(`call log: ${error.message}`),
  );
sweepCalls();
setInterval(sweepCalls, 86_400_000).unref();

async function ownSettings(installation) {
  try {
    return await settings.get(installation);
  } catch (error) {
    log(`settings for ${installation} could not be read: ${error.message}`);
    return {};
  }
}

const ready = (own) => missingKeys(own).length === 0;

/** Claude clients for owners' keys, by key. */
const claudes = new Map();
function claude(key) {
  if (!claudes.has(key)) claudes.set(key, new Anthropic({ apiKey: key }));
  return claudes.get(key);
}

const privateKeyPath = process.env.BOT_PRIVATE_KEY_FILE;
const { command } = botClient({
  appId: APP_ID,
  secret: SECRET,
  privateKey: privateKeyPath ? readFileSync(privateKeyPath) : undefined,
  origin: NEXTOFFY_URL,
});
/** A NextOffy command. Each needs its own `request_id` (NextOffy runs it once). */
const call = (name, params) => command(name, { request_id: randomUUID(), ...params });

/** Cards that tell the owner what keeps the bot from answering. */
const notices = new Notices({ send: (installation, text) => call("owner.notify", { installation, text }), log });

/** Calls the bot answered and is waiting to hear about on the media socket, by call id. */
const answering = new Map();
const ANSWER_WAIT_MS = 30_000;

async function onEvent(event) {
  const data = event.data ?? {};
  if (event.type === "call.ringing") {
    const own = await ownSettings(event.installation);
    if (!ready(own)) {
      log(`a call rings, but no ${missingKeys(own).join(" or ")} key is saved: letting it ring`);
      await notices.tell(event.installation, "missed", missedText(own.language, missingKeys(own), data.caller?.name));
      return;
    }
    if (data.video) log("a video call: answering with voice only");
    answering.set(data.call, { caller: data.caller?.name ?? "", at: Date.now() });
    setTimeout(() => answering.delete(data.call), ANSWER_WAIT_MS).unref();
    try {
      await call("calls.answer", { installation: event.installation, call: data.call });
      log("answering a call");
    } catch (error) {
      answering.delete(data.call);
      log(`calls.answer failed: ${error.message}`);
      await notices.tell(event.installation, "refused", refusedText(own.language, data.caller?.name));
    }
  } else if (event.type === "call.answered") {
    // `by`: this_bot, owner (they picked up first), other_bot or nobody.
    log(`call ${data.state} by ${data.by}`);
  } else if (event.type === "installation.changed") {
    log(`installation changed: ${data.state ?? ""} delegation ${JSON.stringify(data.delegation ?? [])}`);
    if (data.state === "uninstalled") {
      // The privacy policy promises this: their keys do not outlive the bot.
      await settings.remove(event.installation);
      await voices.remove(event.installation);
      log("uninstalled: the owner's settings and audio are deleted");
    } else if (data.state === "active" && data.delegation?.includes("calls")) {
      const own = await ownSettings(event.installation);
      if (!ready(own)) await notices.tell(event.installation, "missing", missingText(own.language, missingKeys(own)));
    } else notices.forget(event.installation, "missing");
  } else {
    log(`event ${event.type}`);
  }
}

/** A media socket NextOffy opened after `calls.answer`. */
async function onMedia(ws) {
  const start = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 10_000);
    ws.once("message", (data, isBinary) => {
      clearTimeout(timer);
      try {
        resolve(isBinary ? null : JSON.parse(String(data)));
      } catch {
        resolve(null);
      }
    });
  });
  if (start?.type !== "start" || !start.installation || !start.meeting) {
    ws.close(1008);
    return;
  }
  const own = await ownSettings(start.installation);
  if (!ready(own)) {
    log("media socket opened, but the keys are gone: hanging up");
    if (!start.personal_call) await call("calls.leave", { installation: start.installation, call: start.meeting }).catch(() => {});
    ws.close(1000);
    return;
  }
  const waiting = answering.get(start.meeting);
  answering.delete(start.meeting);
  const client = claude(own.anthropic_key);
  const model = own.model || MODEL;
  const snapshots = start.personal_call ? new StageSnapshots(() => ws.send(JSON.stringify({ type: "keyframe" }))) : null;
  if (snapshots) {
    ws.on("message", (data, binary) => {
      const video = binary && parseVideoFrame(data);
      if (video && start.video?.receive) snapshots.offer(video.accessUnit);
    });
    ws.on("close", () => snapshots.close());
  }
  const phone = new PhoneCall({
    ws,
    start,
    callerName: waiting?.caller,
    own,
    log: (...parts) => log(`[${start.meeting.slice(-6)}]`, ...parts),
    said: (line) => void callLog.write(`[${start.meeting.slice(-6)}] ${line}`).catch((error) => log(`call log: ${error.message}`)),
    command: call,
    transcribe: (pcm, signal, language) => transcribe({ key: own.elevenlabs_key, pcm, language, signal }),
    speak: (text, signal) => voices.speak({ installation: start.installation, key: own.elevenlabs_key, voice: own.voice, text, signal }),
    greet: (text, signal) => voices.speak({ installation: start.installation, key: own.elevenlabs_key, voice: own.voice, text, signal, kind: "greeting" }),
    async *think({ system, messages }, signal) {
      if (start.personal_call) {
        const read = (name, params = {}) => call(name, { installation: start.installation, ...params });
        const result = await runAgent({ client, model, question: messages.at(-1)?.content ?? "", context: "a private call with the owner", handlers: {
          async view_stage() {
            if (!start.video?.receive) throw new Error("Video is not shared in this call.");
            const image = await snapshots.capture();
            if (!image || signal.aborted) throw new Error("No fresh stage image is available.");
            const ticket = await read("files.upload", { name: "meeting-stage.jpg", content_type: "image/jpeg", size: image.length });
            const put = await fetch(ticket.upload_url, { method: "PUT", body: image, headers: { "content-type": "image/jpeg" }, signal });
            if (!put.ok) throw new Error(`Upload answered ${put.status}`);
            await read("files.complete", { file: ticket.file, sha256: createHash("sha256").update(image).digest("hex") });
            return { image, attachment: `![Meeting stage](attachment:${ticket.file})` };
          },
        } });
        if (signal.aborted) return;
        await read("assist.card", { meeting: start.meeting, markdown: cardMarkdown(result.answer, result.attachments) });
        yield result.answer.replace(/^#+\s*/gm, "");
        return;
      }
      yield* phoneTurn({ client, model, options: speechOptions(model), system, messages, signal });
    },
    async write(prompt) {
      const reply = await client.messages.create({ model, max_tokens: 1024, messages: [{ role: "user", content: prompt }] });
      const text = reply.content.filter((block) => block.type === "text").map((block) => block.text).join("");
      if (!text.trim()) log(`the note came back empty (stop_reason ${reply.stop_reason}, blocks ${reply.content.map((block) => block.type).join(",") || "none"})`);
      return text;
    },
  });
  if (waiting) log(`media ready ${Date.now() - waiting.at} ms after ringing`);
  await phone.begin();
}

const receiveEvent = webhookHandler({
  appId: APP_ID,
  verify: (signature, body) => verifySignature(SECRET, signature, body),
  onEvent: (event) => onEvent(event).catch((error) => log(`event ${event.type} failed: ${error.message}`)),
  onError: () => log("webhook event intake failed"),
});
const settingsRoutes = settingsHandler({
  store: settings,
  appId: APP_ID,
  secret: SECRET,
  nextoffyUrl: NEXTOFFY_URL,
  log,
  // Make the greeting's audio now, so the next call plays it at once.
  saved(installation, own, ownerName) {
    notices.forget(installation, "missing");
    notices.forget(installation, "missed");
    if (!ready(own)) return;
    const text = greeting({ ownerName, custom: own.greeting, language: own.language });
    voices.prepare({ installation, key: own.elevenlabs_key, voice: own.voice, text, kind: "greeting" }).then(
      () => log(`greeting audio ready for installation ${installation}`),
      (error) => {
        log(`greeting audio for installation ${installation}: ${error.message}`);
        return notices.tell(installation, "key", serviceText(own.language, { service: "ElevenLabs", status: error.status }));
      },
    );
  },
});
const ICON = readFileSync(new URL("./icon.png", import.meta.url));
// The privacy policy the manifest links to (`privacy_url`).
const PRIVACY = readFileSync(new URL("./privacy.html", import.meta.url));

const server = createServer(async (request, response) => {
  if (await receiveEvent(request, response)) return;
  if (await settingsRoutes(request, response)) return;
  if (request.url === "/healthz") {
    response.writeHead(200, { "cache-control": "no-store" }).end("ready\n");
    return;
  }
  if (request.url === "/privacy") {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=3600" }).end(PRIVACY);
    return;
  }
  if (request.url === "/icon.png") {
    response.writeHead(200, { "content-type": "image/png", "cache-control": "public, max-age=86400" }).end(ICON);
    return;
  }
  response.writeHead(404).end("Not found\n");
});

const mediaSockets = new WebSocketServer({
  noServer: true,
  handleProtocols: (protocols) => (protocols.has(MEDIA_PROTOCOL) ? MEDIA_PROTOCOL : false),
});

server.on("upgrade", (request, socket, head) => {
  if (request.url !== "/media") {
    socket.end("HTTP/1.1 404 Not Found\r\n\r\n");
    return;
  }
  // The signature covers the installation and the media session.
  const installation = String(request.headers["x-nextoffy-installations"] ?? "");
  const session = String(request.headers["x-nextoffy-session"] ?? "");
  if (request.headers["x-nextoffy-app"] !== APP_ID ||
      !request.headers["sec-websocket-protocol"]?.split(",").some((p) => p.trim() === MEDIA_PROTOCOL) ||
      !verifySignature(SECRET, request.headers["x-nextoffy-signature"], `${installation}.${session}`)) {
    socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
    log("refused a media connection with a bad signature");
    return;
  }
  mediaSockets.handleUpgrade(request, socket, head, (ws) => onMedia(ws).catch((error) => {
    log(`call failed: ${error.message}`);
    ws.close(1011);
  }));
});

server.listen(PORT, "127.0.0.1", () => {
  log(`Phone Assistant on http://127.0.0.1:${server.address().port} (/events, /media, /settings)`);
});

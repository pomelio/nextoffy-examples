#!/usr/bin/env node
// A NextOffy bot that drafts chat replies with Claude Haiku 5.5.
//
// NextOffy sends signed HTTP events to this bot. For each `message.posted`
// the bot reads the
// recent conversation, asks Claude Haiku for a reply, and sends it with
// `suggestions.create`. NextOffy returns a draft for the owner to review.
//
// Copilot: when it is its owner's copilot, NextOffy brings it into the
// meetings they join (with its audio channel on), and the owner asks it
// questions from the bot ball (`copilot.asked`). In a meeting it asks its
// media channel for a fresh keyframe and shows Claude Haiku
// the picture with the question ("What building is this?"); in a chat it
// reads the conversation. The answer is a card only the owner sees, linked
// to the question (`reply_to`), with the picture it looked at: the bot
// uploads it to NextOffy (`files.upload`, a PUT to the presigned URL,
// `files.complete`) so only the owner can open it.
//
// Claude chooses tools for current context, stage snapshots and clips, and
// authorized NextOffy reads. Answers and attachments appear on private cards.
//
//   cp .env.example .env    # ANTHROPIC_API_KEY, BOT_SECRET
//   npm install && npm start

import { createHash } from "node:crypto";
import { botClient } from "../bot-graphql/client.mjs";
import { webhookHandler } from "../bot-graphql/webhook.mjs";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { setTimeout as pause } from "node:timers/promises";

import Anthropic from "@anthropic-ai/sdk";
import { WebSocketServer } from "ws";

import {
  MODEL,
  rateLimiter,
  verifySignature,
} from "./lib.mjs";
import { StageRecorder, clipToMp4, parseAudioFrame } from "./clip.mjs";
import { settingsHandler } from "./settings.mjs";
import { speechErrorCard, transcribe } from "./speech.mjs";
import { SettingsStore, settingsKey } from "./settings-store.mjs";
import { StageSnapshots } from "./stage.mjs";
import { cardMarkdown, runAgent, runDraftAgent } from "./agent.mjs";
import { parseVideoFrame } from "./video.mjs";
import { PhoneCall } from "../phone-assistant/call.mjs";
import { transcribe as transcribePcm } from "../phone-assistant/speech.mjs";

const PORT = Number(process.env.BOT_PORT ?? 53710);
const SECRET = process.env.BOT_SECRET;
if (!SECRET) throw new Error("Set BOT_SECRET to the app signing secret");
if (process.env.BOT_WEBHOOK_DB && !process.env.BOT_PRIVATE_KEY_FILE) {
  throw new Error("The production webhook worker requires an Ed25519 key");
}
// Reads ANTHROPIC_API_KEY (or an `ant auth login` profile).
const anthropic = new Anthropic();
/** Each owner's own settings (keys, model) from the settings page, when
 * SETTINGS_KEY is set (settings.mjs, settings-store.mjs). */
const settings = process.env.SETTINGS_KEY
  ? new SettingsStore({ dir: process.env.SETTINGS_DIR ?? "./data", key: settingsKey(process.env.SETTINGS_KEY) })
  : null;
/** Anthropic clients for owners' own keys, by key. */
const ownClients = new Map();

/** The installation's settings (empty without a store or for none). */
async function settingsOf(installation) {
  if (!settings || !installation) return {};
  try {
    return await settings.get(installation);
  } catch (error) {
    console.log(`settings for ${installation} could not be read: ${error.message}`);
    return {};
  }
}

/** The Claude client and model to use for an installation: its owner's own
 * key and model when set, otherwise the server's. */
async function claudeFor(installation) {
  const own = await settingsOf(installation);
  let client = anthropic;
  if (own.anthropic_key) {
    client = ownClients.get(own.anthropic_key);
    if (!client) {
      client = new Anthropic({ apiKey: own.anthropic_key });
      ownClients.set(own.anthropic_key, client);
    }
  }
  return { client, model: own.model || MODEL, own: Boolean(own.anthropic_key) };
}
const allowReply = rateLimiter(15_000);
/** Media belongs to an installation, including when two owners share a room. */
const rooms = new Map();
// Personal calls use media.2 and may coexist with a Bot Ball media.1 session.
const personalRooms = new Map();
const roomKey = (installation, meeting) => `${installation}:${meeting}`;

async function waitForStage(key) {
  const deadline = Date.now() + 3000;
  do {
    const room = [rooms.get(key), personalRooms.get(key)].find((candidate) => candidate?.seesVideo);
    if (room?.seesVideo) return room;
    await pause(100);
  } while (Date.now() < deadline);
  return null;
}
// NextOffy takes PNG, JPEG, WebP or GIF icons (icon.svg is the source;
// icon.png is it rendered at 256 × 256).
const ICON = readFileSync(new URL("./icon.png", import.meta.url));
// The privacy policy the manifest links to (`privacy_url`).
const PRIVACY = readFileSync(new URL("./privacy.html", import.meta.url));
const log = (...parts) => console.log(new Date().toISOString().slice(11, 19), ...parts);

/** One media channel for owner-requested stage captures. */
function mediaSession(socket, signedInstallation) {
  let meeting = null;
  let installation = null;
  let ownerName = "you";
  let title = "";
  let incomingVideoFrames = 0;
  let incomingVideoWindow = Date.now();
  let room = null;
  const recorder = new StageRecorder();
  const requestKeyframe = () => socket.send(JSON.stringify({ type: "keyframe" }));
  const snapshots = new StageSnapshots(requestKeyframe);

  function stop() {
    snapshots.close();
    recorder.close();
    const key = roomKey(installation, meeting);
    if (room && rooms.get(key) === room) rooms.delete(key);
    room = null;
  }

  socket.on("message", (data, isBinary) => {
    if (isBinary) {
      const video = parseVideoFrame(data);
      if (video) {
        if (!room?.seesVideo) return;
        recorder.video(video);
        snapshots.offer(video.accessUnit);
        incomingVideoFrames += 1;
        const now = Date.now();
        if (now - incomingVideoWindow >= 1_000) {
          log(`received ${incomingVideoFrames} live stage video frames`);
          incomingVideoFrames = 0;
          incomingVideoWindow = now;
        }
        return;
      }
      const sound = parseAudioFrame(data);
      if (sound) {
        recorder.audio(sound);
        return;
      }
      return;
    }
    let message;
    try {
      message = JSON.parse(String(data));
    } catch {
      return;
    }
    if (message.type === "start") {
      if (installation || !message.meeting || message.installation !== signedInstallation) {
        socket.close(1008);
        return;
      }
      meeting = message.meeting;
      installation = message.installation;
      ownerName = message.owner?.name || "you";
      title = message.title ?? "";
      room = {
        ownerName,
        seesVideo: Boolean(message.video?.receive),
        freshPicture: () => snapshots.capture(),
        // Records from the stage stream (null when the bot gets no video).
        recordClip: (seconds) => {
          if (!room?.seesVideo) return Promise.resolve(null);
          // No keyframe to start from yet: ask for one (NextOffy rate-limits it).
          if (!recorder.ready) requestKeyframe();
          return recorder.record(seconds);
        },
      };
      rooms.set(roomKey(installation, meeting), room);
      log(`beside ${ownerName} in "${title}"; stage video: ${message.video?.receive ? "yes" : "no"}`);
    } else if (message.type === "stop") {
      stop();
      log(`left the meeting (${message.reason ?? ""})`);
    }
  });
  socket.on("close", stop);
}

function eventHandler(call) {
  async function onMessagePosted(event, markDraftRequested) {
    const { conversation, message, author, text } = event.data;
    if (!text?.trim() || !allowReply(`${event.installation}:${conversation}`)) return;
    log("message.posted received", event.id);
    try {
      const { client, model } = await claudeFor(event.installation);
      await runDraftAgent({
        client, model, text, author: author.name,
        read: () => call("conversations.read", {
          installation: event.installation, conversation, limit: 15,
        }),
        draft: async (reply) => {
          markDraftRequested();
          const result = await call("suggestions.create", {
            kind: "message", installation: event.installation,
            conversation, reply_to: message, text: reply,
          });
          if (!result.suggestion?.id) throw new Error("Expected a draft");
          log("GraphQL suggestion created", event.id);
        },
      });
    } catch (error) {
      log(`draft preparation failed: ${error.message}`);
    }
  }

  /** Upload a picture or clip for a card; its file id, or `null` when it fails. */
  async function uploadFile(installation, bytes, name = "picture.jpg", contentType = "image/jpeg") {
    try {
      const ticket = await call("files.upload", { installation, name, content_type: contentType, size: bytes.length });
      const put = await fetch(ticket.upload_url, { method: "PUT", body: bytes, headers: { "content-type": contentType } });
      if (!put.ok) throw new Error(`upload answered ${put.status}`);
      await call("files.complete", { installation, file: ticket.file, sha256: createHash("sha256").update(bytes).digest("hex") });
      return ticket.file;
    } catch (error) {
      log(`the ${name} was not uploaded: ${error.message}`);
      return null;
    }
  }

  /** The owner asked their copilot something from the bot ball. */
  async function onAsked(event) {
    const { ask, context, meeting, conversation, picture, audio } = event.data;
    const where = { reply_to: ask, ...(meeting ? { meeting } : {}), ...(conversation ? { conversation } : {}) };
    const own = await settingsOf(event.installation);
    let text = String(event.data.text ?? "").trim();
    // A voice question: the owner's own speech-to-text key turns it into text.
    if (audio?.file) {
      if (!own.stt_key) {
        await call("assist.card", {
          installation: event.installation,
          markdown: "# Voice questions need a key\n\nOpen Provider settings and add an ElevenLabs speech-to-text key, or type your question.",
          ...where,
        }).catch((error) => log(`the card was not shown: ${error.message}`));
        return;
      }
      try {
        const { url } = await call("files.download", { installation: event.installation, file: audio.file });
        const recording = await fetch(url);
        if (!recording.ok) throw new Error(`download answered ${recording.status}`);
        const heard = await transcribe({ key: own.stt_key, bytes: Buffer.from(await recording.arrayBuffer()), contentType: audio.content_type });
        await call("copilot.transcript", { installation: event.installation, ask, text: heard || "…" });
        text = [text, heard].filter(Boolean).join("\n");
      } catch (error) {
        log(`speech to text failed: ${error.message}`);
        await call("assist.card", { installation: event.installation, markdown: speechErrorCard(error), ...where }).catch(() => undefined);
        return;
      }
    }
    if (!text) return;
    log(`question (${context})`);
    const installation = event.installation;
    const key = roomKey(installation, meeting);
    const currentRoom = async () => {
      if (!meeting || !picture) throw new Error("The meeting stage is unavailable. Turn on Audio and Video in the Bot Ball.");
      const room = await waitForStage(key);
      if (!room?.seesVideo) throw new Error("The meeting stage is unavailable. Turn on Audio and Video in the Bot Ball.");
      return room;
    };
    const read = (command, parameters = {}) => call(command, { ...parameters, installation });
    let answer;
    try {
      const { client, model } = await claudeFor(installation);
      answer = await runAgent({
        client, model, question: text, context,
        handlers: {
          async view_stage() {
            const room = await currentRoom();
            const image = await room.freshPicture();
            if (!image) throw new Error("No fresh stage image is available.");
            const file = await uploadFile(installation, image, "meeting-stage.jpg");
            if (!file) throw new Error("The screenshot could not be uploaded.");
            return { image, attachment: `![Meeting stage](attachment:${file})` };
          },
          async record_stage({ seconds }) {
            if (!Number.isInteger(seconds) || seconds < 1 || seconds > 30) throw new Error("The duration must be 1 to 30 seconds.");
            const room = await currentRoom();
            const clip = await room.recordClip(seconds);
            const bytes = clip && await clipToMp4(clip);
            if (!bytes) throw new Error("No stage video is available.");
            const file = await uploadFile(installation, bytes, "meeting-clip.mp4", "video/mp4");
            if (!file) throw new Error("The video could not be uploaded.");
            return { data: { recorded: true, seconds }, attachment: `![Meeting clip](attachment:${file})` };
          },
          async read_current_conversation() {
            if (!conversation) throw new Error("There is no current conversation.");
            return { data: await read("conversations.read", { conversation, limit: 15 }) };
          },
          async list_calendar({ from, until, search }) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(until)) {
              throw new Error("Calendar dates must use YYYY-MM-DD.");
            }
            return { data: await read("calendar.list", { from, until, ...(typeof search === "string" ? { search } : {}) }) };
          },
          async list_tasks({ workspace }) {
            if (typeof workspace !== "string" || !workspace) throw new Error("A workspace ID is required.");
            return { data: await read("tasks.list", { workspace }) };
          },
          async list_workspaces() { return { data: await read("workspaces.list") }; },
          async list_meetings({ workspace }) {
            return { data: await read("meetings.list", typeof workspace === "string" ? { workspace } : {}) };
          },
        },
      });
    } catch (error) {
      log(`question failed: ${error.message}`);
      answer = { answer: "# Unable to answer\n\nPlease try again.", attachments: [] };
    }
    const markdown = cardMarkdown(answer.answer, answer.attachments);
    try {
      await call("assist.card", {
        installation: event.installation,
        markdown,
        ...where,
      });
      log("answered a question");
    } catch (error) {
      log(`the answer was not shown: ${error.message}`);
    }
  }

  return async (event, markDraftRequested = () => {}) => {
    if (event.type === "message.posted") await onMessagePosted(event, markDraftRequested);
    else if (event.type === "copilot.asked") {
      await onAsked(event).catch((error) => log(`question failed: ${error.message}`));
    } else if (event.type === "copilot.seated" || event.type === "copilot.ended") {
      log(event.type === "copilot.seated" ? "now its owner's copilot" : "no longer the copilot: standing by");
    } else if (event.type === "meeting.owner_joined") {
      // As the copilot (audio channel on), NextOffy brings the bot in.
      log("owner joined a meeting");
    } else log(`event ${event.type}`);
  };
}

/** The settings page (manifest `settings_url`), when SETTINGS_KEY is set. */
const settingsRoutes = settings
  ? settingsHandler({
      store: settings,
      appId: process.env.BOT_APP_ID ?? "",
      secret: SECRET,
      nextoffyUrl: process.env.NEXTOFFY_URL ?? "http://localhost:53173",
      log,
    })
  : null;

const appId = process.env.BOT_APP_ID;
const privateKeyPath = process.env.BOT_PRIVATE_KEY_FILE;
const privateKey = privateKeyPath ? readFileSync(privateKeyPath) : undefined;
const { command: call } = botClient({
  appId, secret: SECRET, privateKey, origin: process.env.NEXTOFFY_URL ?? "http://localhost:53173",
});

/** An explicit owner-initiated call: process pictures only on a tool request. */
async function personalMediaSession(socket, signedInstallation) {
  const start = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 10_000);
    socket.once("message", (data, binary) => {
      clearTimeout(timer);
      try { resolve(binary ? null : JSON.parse(String(data))); } catch { resolve(null); }
    });
    socket.once("close", () => { clearTimeout(timer); resolve(null); });
  });
  if (start?.type !== "start" || !start.personal_call || start.installation !== signedInstallation || !start.meeting) {
    socket.close(1008); return;
  }
  const own = await settingsOf(start.installation);
  if (!own.stt_key) {
    await call("assist.card", { installation: start.installation, meeting: start.meeting,
      markdown: "# Speech-to-text key needed\n\nAdd an ElevenLabs speech-to-text key in provider settings to use personal calls." }).catch(() => {});
    socket.close(1000); return;
  }
  const snapshots = new StageSnapshots(() => socket.send(JSON.stringify({ type: "keyframe" })));
  const key = roomKey(start.installation, start.meeting);
  const room = {
    seesVideo: Boolean(start.video?.receive),
    freshPicture: () => snapshots.capture(),
    recordClip: async () => null,
  };
  personalRooms.set(key, room);
  const stop = () => {
    snapshots.close();
    if (personalRooms.get(key) === room) personalRooms.delete(key);
  };
  socket.on("message", (data, binary) => {
    if (!binary) {
      try { if (JSON.parse(String(data)).type === "stop") stop(); } catch { /* Ignore malformed control frames. */ }
      return;
    }
    const video = parseVideoFrame(data);
    if (video && start.video?.receive) snapshots.offer(video.accessUnit);
  });
  socket.on("close", stop);
  const { client, model } = await claudeFor(start.installation);
  const read = (name, params = {}) => call(name, { installation: start.installation, ...params });
  const phone = new PhoneCall({
    ws: socket, start, own: {}, log, cardOnly: true,
    command: read,
    transcribe: (pcm, signal, language) => transcribePcm({ key: own.stt_key, pcm, language, signal }),
    async *think({ messages }, signal) {
      const question = messages.at(-1)?.content ?? "";
      const result = await runAgent({ client, model, question, context: "a private call with the owner", handlers: {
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
        async list_calendar({ from, until, search }) { return { data: await read("calendar.list", { from, until, ...(search ? { search } : {}) }) }; },
        async list_tasks({ workspace }) { return { data: await read("tasks.list", { workspace }) }; },
        async list_workspaces() { return { data: await read("workspaces.list") }; },
        async list_meetings({ workspace }) { return { data: await read("meetings.list", workspace ? { workspace } : {}) }; },
      } });
      if (signal.aborted) return;
      await read("assist.card", { meeting: start.meeting, markdown: cardMarkdown(result.answer, result.attachments) });
      yield result.answer;
    },
    write: async () => "",
  });
  await phone.begin();
}
const handleEvent = eventHandler(call);
const inbox = process.env.BOT_WEBHOOK_DB
  ? (await import("./webhook-inbox.mjs")).webhookInbox({ file: process.env.BOT_WEBHOOK_DB, secret: SECRET, handleEvent,
      onError: () => log("webhook inbox operation failed") })
  : null;
const receiveEvent = webhookHandler({
  appId,
  verify: (signature, body) => verifySignature(SECRET, signature, body),
  onEvent: handleEvent,
  accept: inbox?.accept,
  onError: () => log("webhook event intake failed"),
});

const server = createServer(async (request, response) => {
  if (await receiveEvent(request, response)) return;
  if (settingsRoutes && (await settingsRoutes(request, response))) return;
  if (request.url === "/healthz") {
    response.writeHead(200, { "cache-control": "no-store" }).end("ready\n");
    return;
  }
  // The picture on the bot ball (manifest `icon_url`).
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
  handleProtocols: (protocols) => protocols.has("nextoffy.media.2") ? "nextoffy.media.2" : protocols.has("nextoffy.media.1") ? "nextoffy.media.1" : false,
});

server.on("upgrade", (request, socket, head) => {
  const installation = String(request.headers["x-nextoffy-installations"] ?? "");
  if (request.url === "/media") {
    // The media signature also covers the session.
    const session = String(request.headers["x-nextoffy-session"] ?? "");
    const protocols = request.headers["sec-websocket-protocol"]?.split(",").map((p) => p.trim()) ?? [];
    if (request.headers["x-nextoffy-app"] !== appId ||
        !protocols.some((p) => p === "nextoffy.media.1" || p === "nextoffy.media.2") ||
        !verifySignature(SECRET, request.headers["x-nextoffy-signature"], `${installation}.${session}`)) {
      socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
      log("refused a media connection with a bad signature");
      return;
    }
    mediaSockets.handleUpgrade(request, socket, head, (ws) => {
      if (ws.protocol === "nextoffy.media.2") personalMediaSession(ws, installation).catch((error) => { log(`personal call failed: ${error.message}`); ws.close(1011); });
      else mediaSession(ws, installation);
    });
    return;
  }
  socket.end("HTTP/1.1 404 Not Found\r\n\r\n");
});

server.listen(PORT, "127.0.0.1", () => {
  const port = server.address().port;
  log(`Haiku assistant on http://127.0.0.1:${port}/events (model ${MODEL})`);
  if (settings) log(`settings page on http://127.0.0.1:${port}/settings`);
  else log("SETTINGS_KEY is not set: no settings page; everyone uses the server's key and model");
});

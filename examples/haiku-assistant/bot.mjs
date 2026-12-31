#!/usr/bin/env node
// A passive NextOffy bot (`"mode": "passive"`) with Claude Haiku 5.5: it does
// what its owner asks from the bot ball, and answers with a card.
//
// NextOffy sends signed HTTP events to this bot. It gets no chat messages of
// its own accord: asked in a chat, it reads the recent conversation, and when
// the owner wants a reply it also leaves a draft (`suggestions.create` with
// the question as `ask`) for them to send, edit or discard.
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
// The bot has no Anthropic key of its own: each owner saves theirs on the
// settings page. Without one, the bot says so on a card (errors.mjs).
//
//   cp .env.example .env    # BOT_APP_ID, BOT_SECRET, SETTINGS_KEY
//   npm install && npm start

import { createHash } from "node:crypto";
import { botClient } from "../bot-graphql/client.mjs";
import { webhookHandler } from "../bot-graphql/webhook.mjs";
import { inZone, nowThere, validZone } from "./clock.mjs";
import { DayLog } from "./day-log.mjs";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { setTimeout as pause } from "node:timers/promises";

import Anthropic from "@anthropic-ai/sdk";
import { WebSocketServer } from "ws";

import { OPENAI, PROVIDERS, TALK, api, completionsClient, hasAccess, pick, responsesClient, talkProvider } from "../bot-ai/chat.mjs";
import { balanceReader } from "../bot-ai/setup.mjs";
import { verifySignature } from "./lib.mjs";
import { MissingKey, errorCard, errorKind, languageOf } from "./errors.mjs";
import { StageRecorder, clipToMp4, parseAudioFrame } from "./clip.mjs";
import { settingsHandler } from "./settings.mjs";
import { SettingsStore, settingsKey } from "./settings-store.mjs";
import { StageSnapshots } from "./stage.mjs";
import { cardMarkdown, replyDrafter, runAgent } from "./agent.mjs";
import {
  MissingPermission, Proposals, carryOut, expiredCard, permissionCard, proposalCard, reminderTools, skippedCard,
} from "./reminders.mjs";
import { parseVideoFrame } from "./video.mjs";

const PORT = Number(process.env.BOT_PORT ?? 53710);
const SECRET = process.env.BOT_SECRET;
if (!SECRET) throw new Error("Set BOT_SECRET to the app signing secret");
if (process.env.BOT_WEBHOOK_DB && !process.env.BOT_PRIVATE_KEY_FILE) {
  throw new Error("The production webhook worker requires an Ed25519 key");
}
if (!process.env.SETTINGS_KEY) throw new Error("Set SETTINGS_KEY (openssl rand -base64 32): owners' keys are sealed with it");
/** Each owner's own settings (key, model) from the settings page
 * (settings.mjs, settings-store.mjs). */
const settings = new SettingsStore({ dir: process.env.SETTINGS_DIR ?? "./data", key: settingsKey(process.env.SETTINGS_KEY) });
/** Reminders waiting for the owner's confirmation (reminders.mjs). */
const proposals = new Proposals({ dir: process.env.SETTINGS_DIR ?? "./data", key: settingsKey(process.env.SETTINGS_KEY) });
/** Anthropic clients for owners' own keys, by key. */
const ownClients = new Map();

/** The installation's settings (throws when they cannot be read). */
async function settingsOf(installation) {
  return installation ? settings.get(installation) : {};
}

/** The client and model an installation's owner chose, with their own key
 * or NextOffy's balance; throws `MissingKey` when they saved none. */
async function modelFor(installation) {
  const own = await settingsOf(installation);
  const provider = talkProvider(own);
  const { name, field } = PROVIDERS[provider];
  if (!hasAccess(own, provider)) throw new MissingKey(name);
  const model = pick(TALK[provider], own);
  // Their reasoning counts as part of the answer.
  const maxTokens = 4000;
  if (provider === "nextoffy") {
    const service = api({ service: name, url: process.env.NEXTOFFY_AI_URL.replace(/\/$/, ""), key: own[field], pass: (fresh) => aiPass(installation, fresh) });
    return { client: completionsClient(service, { effort: "low" }), model, maxTokens, images: false };
  }
  if (provider === "openai") return { client: responsesClient(api({ service: name, url: OPENAI, key: own[field] }), { effort: "low" }), model, maxTokens };
  let client = ownClients.get(own.anthropic_key);
  if (!client) {
    client = new Anthropic({ apiKey: own.anthropic_key });
    ownClients.set(own.anthropic_key, client);
  }
  return { client, model };
}
/** Media belongs to an installation, including when two owners share a room. */
const rooms = new Map();
const roomKey = (installation, meeting) => `${installation}:${meeting}`;

async function waitForStage(key) {
  const deadline = Date.now() + 3000;
  do {
    const room = rooms.get(key);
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
/** For the process log: starting, and trouble with the log files. */
const say = (...parts) => console.log(new Date().toISOString().slice(11, 19), ...parts);
// What the bot did, without names: files deleted within 30 days (day-log.mjs).
const dayLog = new DayLog({ dir: process.env.SETTINGS_DIR ?? "./data" });
const log = (...parts) => void dayLog.write(parts.join(" ")).catch((error) => say(`log: ${error.code ?? error.name}`));
const sweepLog = () => dayLog.sweep().catch((error) => say(`old logs were not deleted: ${error.code ?? error.name}`));
sweepLog();
setInterval(sweepLog, 86_400_000).unref();
const sweepProposals = () => proposals.sweep().catch((error) => say(`old proposals were not deleted: ${error.code ?? error.name}`));
sweepProposals();
setInterval(sweepProposals, 3_600_000).unref();

/** One media channel for owner-requested stage captures. */
function mediaSession(socket, signedInstallation) {
  let meeting = null;
  let installation = null;
  let ownerName = "you";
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
      log(`in a meeting beside its owner; stage video: ${message.video?.receive ? "yes" : "no"}`);
    } else if (message.type === "stop") {
      stop();
      log(`left the meeting (${message.reason ?? ""})`);
    }
  });
  socket.on("close", stop);
}

function eventHandler(call, query) {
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
    const text = String(event.data.text ?? "").trim();
    // Haiku Assistant understands typed questions only: it keeps no
    // speech-to-text key, so a recording is never downloaded.
    if (audio?.file && !text) {
      await call("assist.card", {
        installation: event.installation,
        markdown: "# Please type your question\n\nHaiku Assistant understands typed questions only.",
        ...where,
      }).catch((error) => log(`the card was not shown: ${error.message}`));
      return;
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
    const language = languageOf(text);
    // Counted from when they asked, not from when the bot got to it.
    const asked = Date.parse(event.at) || Date.now();
    // Read each time: they travel, and change it in their profile.
    const profile = await query(installation, "{ botInstallation { profile { displayName timeZone } } }")
      .then((data) => data.botInstallation.profile)
      .catch((error) => {
        log(`the owner's profile was not read: ${error.message}`);
        return { refused: error.message === "scope_missing" };
      });
    const zone = validZone(profile?.timeZone);
    const reminders = reminderTools({
      command: read,
      zone,
      allowed: async () => (await query(installation, "{ botInstallation { scopes } }")).botInstallation.scopes.includes("calendar.write"),
      asked,
    });
    let answer;
    try {
      const talk = await modelFor(installation);
      answer = await runAgent({
        ...talk, question: text, context, owner: { name: profile?.displayName, now: zone ? nowThere(asked, zone) : profile?.refused ? "no permission to know it" : null },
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
          prepare_reply: conversation ? replyDrafter({ command: read, conversation, ask }) : undefined,
          async list_calendar({ from, until, search }) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(until)) {
              throw new Error("Calendar dates must use YYYY-MM-DD.");
            }
            return { data: inZone(await read("calendar.list", { from, until, ...(typeof search === "string" ? { search } : {}) }), zone) };
          },
          async list_tasks({ workspace }) {
            if (typeof workspace !== "string" || !workspace) throw new Error("A workspace ID is required.");
            return { data: await read("tasks.list", { workspace }) };
          },
          async list_workspaces() { return { data: await read("workspaces.list") }; },
          async list_meetings({ workspace }) {
            return { data: await read("meetings.list", typeof workspace === "string" ? { workspace } : {}) };
          },
          ...reminders.handlers,
        },
      });
    } catch (error) {
      log(`question failed: ${error.message}`);
      reminders.proposed.length = 0;
      answer = { answer: error instanceof MissingPermission ? permissionCard(language) : errorCard(error, language), attachments: [] };
    }
    const proposing = reminders.proposed.length > 0;
    const said = answer.answer === null ? null : cardMarkdown(answer.answer, answer.attachments);
    const markdown = proposing ? proposalCard(reminders.proposed, language, said) : said;
    try {
      const shown = await call("assist.card", {
        installation: event.installation,
        markdown,
        ...where,
      });
      if (proposing) await proposals.put(installation, shown.card, { changes: reminders.proposed, language });
      log(proposing ? "proposed reminders" : "answered a question");
    } catch (error) {
      log(`the answer was not shown: ${error.message}`);
    }
  }

  /** The owner answered a card: only reminders ask anything. */
  async function onSubmitted({ installation, data }) {
    const proposal = await proposals.take(installation, data.card);
    const confirmed = proposal && data.action === "confirm";
    const language = proposal?.language ?? "en";
    const markdown = !proposal ? expiredCard(language)
      : !confirmed ? skippedCard(language)
      : await carryOut({ ...proposal, cardId: data.card, log, command: (name, parameters) => call(name, { ...parameters, installation }) });
    await call("assist.card_update", { installation, card: data.card, markdown });
    log(confirmed ? "saved what the owner confirmed" : "a proposal was not confirmed");
  }

  return async (event) => {
    if (event.type === "card.submitted") {
      await onSubmitted(event).catch((error) => log(`an answer to a card failed: ${error.message}`));
    } else if (event.type === "copilot.asked") {
      await onAsked(event).catch((error) => log(`question failed: ${error.message}`));
    } else if (event.type === "copilot.seated" || event.type === "copilot.ended") {
      log(event.type === "copilot.seated" ? "now its owner's copilot" : "no longer the copilot: standing by");
    } else if (event.type === "installation.changed" && event.data?.state === "uninstalled") {
      // The privacy policy promises this: their keys do not outlive the bot.
      await settings.remove(event.installation);
      await proposals.remove(event.installation);
      log("uninstalled: the owner's settings are deleted");
    } else if (event.type === "meeting.owner_joined") {
      // As the copilot (audio channel on), NextOffy brings the bot in.
      log("owner joined a meeting");
    } else log(`event ${event.type}`);
  };
}

/** The settings page (manifest `settings_url`). */
const settingsRoutes = settingsHandler({
      store: settings,
      appId: process.env.BOT_APP_ID ?? "",
      secret: SECRET,
      nextoffyUrl: process.env.NEXTOFFY_URL ?? "http://localhost:53173",
      log,
      balance: (installation) => balance(installation, { fresh: true }),
    });

const appId = process.env.BOT_APP_ID;
const privateKeyPath = process.env.BOT_PRIVATE_KEY_FILE;
const privateKey = privateKeyPath ? readFileSync(privateKeyPath) : undefined;
const { command: call, query, aiPass } = botClient({
  appId, secret: SECRET, privateKey, origin: process.env.NEXTOFFY_URL ?? "http://localhost:53173",
});

/** Whether an owner's NextOffy balance can be used. */
const balance = balanceReader({ pass: aiPass, log });

const handleEvent = eventHandler(call, query);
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
  if (await settingsRoutes(request, response)) return;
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
  handleProtocols: (protocols) => protocols.has("nextoffy.media.1") ? "nextoffy.media.1" : false,
});

server.on("upgrade", (request, socket, head) => {
  const installation = String(request.headers["x-nextoffy-installations"] ?? "");
  if (request.url === "/media") {
    // The media signature also covers the session.
    const session = String(request.headers["x-nextoffy-session"] ?? "");
    const protocols = request.headers["sec-websocket-protocol"]?.split(",").map((p) => p.trim()) ?? [];
    if (request.headers["x-nextoffy-app"] !== appId ||
        !protocols.includes("nextoffy.media.1") ||
        !verifySignature(SECRET, request.headers["x-nextoffy-signature"], `${installation}.${session}`)) {
      socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
      log("refused a media connection with a bad signature");
      return;
    }
    mediaSockets.handleUpgrade(request, socket, head, (ws) => mediaSession(ws, installation));
    return;
  }
  socket.end("HTTP/1.1 404 Not Found\r\n\r\n");
});

server.listen(PORT, "127.0.0.1", () => {
  const port = server.address().port;
  say(`Haiku assistant on http://127.0.0.1:${port}/events`);
  say(`settings page on http://127.0.0.1:${port}/settings`);
});

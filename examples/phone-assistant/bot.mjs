// My Secretary: a NextOffy bot that answers your calls while you are away,
// sits in on meetings you haven't joined, and captions the meetings you are
// in. It is an active bot (`"mode": "active"`, docs: /docs/active-mode): it
// works while it is in your bot ball.
//
// 1. Someone calls you. NextOffy sends this bot `call.ringing` and waits
//    5 seconds before ringing your devices.
// 2. If you chose who talks, hears and speaks and saved the keys on the
//    settings page (engines.mjs), the bot answers (`calls.answer`). NextOffy then opens a WebSocket to
//    `media_url` (subprotocol `nextoffy.media.2`): the caller's voice comes
//    in, the bot's voice goes out (call.mjs).
// 3. When the call ends, the bot sends you a note (`owner.notify`): who
//    called, why, and how urgent it is. It stays in the bot's history.
//
// 4. A meeting starts without you (`meeting.starting`, meeting-plan.mjs): a
//    minute later the bot joins in your place (`meetings.join`), over the
//    same kind of socket (`MeetingSeat` in meeting.mjs).
// 5. You are in a meeting: NextOffy connects the bot beside you, listening
//    only (`nextoffy.media.1`, `MeetingEars`). It writes captions when the
//    room wants them (captions.mjs, realtime.mjs).
// 6. There you hold the bot ball and say "make cards" (`copilot.asked`): the
//    bot makes cards from what you just said, or about the topic you name
//    (cards.mjs, sources.mjs). Only you see them until you show one.
//
// Without the keys your devices ring as usual, and the bot tells you in
// NextOffy which key is missing (problems.mjs).
//
//   cp .env.example .env    # BOT_APP_ID, BOT_SECRET, SETTINGS_KEY, NEXTOFFY_URL, NEXTOFFY_AI_URL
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
import { Captions, translate } from "./captions.mjs";
import { CardDesk, posterText } from "./cards.mjs";
import { balanceReader } from "../bot-ai/setup.mjs";
import { balanceUsed, engines, missingKey } from "./engines.mjs";
import { greeting, verifySignature } from "./lib.mjs";
import { MeetingEars, MeetingSeat } from "./meeting.mjs";
import { MeetingPlan } from "./meeting-plan.mjs";
import { meetingTurn, phoneTurn } from "./phone-agent.mjs";
import { Notices, haltText, meetingProblem, missedText, missingKeys, refusedText, serviceText } from "./problems.mjs";
import { settingsHandler } from "./settings.mjs";
import { SettingsStore, settingsKey } from "./settings-store.mjs";
import * as sources from "./sources.mjs";
import { SpeechCache } from "./speech.mjs";

const PORT = Number(process.env.BOT_PORT ?? 53730);
const SECRET = process.env.BOT_SECRET;
const APP_ID = process.env.BOT_APP_ID;
if (!SECRET || !APP_ID) throw new Error("Set BOT_APP_ID and BOT_SECRET (developer.nextoffy.com → Your bots)");
if (!process.env.SETTINGS_KEY) throw new Error("Set SETTINGS_KEY (openssl rand -base64 32): owners' keys are sealed with it");
const NEXTOFFY_URL = process.env.NEXTOFFY_URL ?? "http://localhost:53173";
/** In a call or meeting in the owner's place, and beside the owner (listening only). */
const TAKES_PART = "nextoffy.media.2";
const BESIDE = "nextoffy.media.1";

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

/** What keeps the bot from working for an owner: `{missing}` keys, or the `{state}` of their NextOffy balance; null when nothing does, undefined when that cannot be told. */
async function halted(installation, own) {
  const missing = missingKeys(own);
  if (missing.length) return { missing };
  const state = balanceUsed(own) ? await balance(installation) : "ready";
  if (!state) return undefined;
  return state === "ready" ? null : { state };
}
const why = ({ missing, state }) => (missing ? `no ${missing.join(" or ")} key is saved` : `NextOffy AI is ${state}`);

/** Claude clients for owners' keys, by key. */
const claudes = new Map();
function claude(key) {
  if (!claudes.has(key)) claudes.set(key, new Anthropic({ apiKey: key }));
  return claudes.get(key);
}

const privateKeyPath = process.env.BOT_PRIVATE_KEY_FILE;
const { command, query, aiPass } = botClient({
  appId: APP_ID,
  secret: SECRET,
  privateKey: privateKeyPath ? readFileSync(privateKeyPath) : undefined,
  origin: NEXTOFFY_URL,
});
/** Whether an owner's NextOffy balance can be used. */
const balance = balanceReader({ pass: aiPass, log });
/** Who talks, hears and speaks for each owner. */
const ai = engines({ anthropic: claude, pass: aiPass });

/** A NextOffy command. Each needs its own `request_id` (NextOffy runs it once). */
const call = (name, params) => command(name, { request_id: randomUUID(), ...params });

/** Cards that tell the owner what keeps the bot from answering. */
const notices = new Notices({ dir: process.env.SETTINGS_DIR ?? "./data", send: (installation, text) => call("owner.notify", { installation, text }), log });

/** Cards the owner asks for in a meeting (cards.mjs), over NextOffy's typed GraphQL. */
const desk = new CardDesk({
  log,
  sources,
  talk: ai.talk,
  async create(installation, input) {
    const { createBotCard } = await query(installation, "mutation CreateBotCard($input: CreateBotCardInput!) { createBotCard(input: $input) { id } }", { input: { requestId: randomUUID(), ...input } });
    return createBotCard;
  },
  update: (installation, id, markdown) =>
    query(installation, "mutation UpdateBotCard($id: ID!, $markdown: String!, $requestId: ID) { updateBotCard(id: $id, markdown: $markdown, requestId: $requestId) { id } }", { id, markdown, requestId: randomUUID() }),
  async upload(installation, bytes, name, type) {
    const ticket = await call("files.upload", { installation, name, content_type: type, size: bytes.length });
    const put = await fetch(ticket.upload_url, { method: "PUT", body: bytes, headers: { "content-type": type }, signal: AbortSignal.timeout(30_000) });
    if (!put.ok) throw new Error(`the upload answered ${put.status}`);
    await call("files.complete", { installation, file: ticket.file, sha256: createHash("sha256").update(bytes).digest("hex") });
    return ticket.file;
  },
  async listen({ installation, data }, own) {
    if (!data.audio?.file) return "";
    const file = await call("files.download", { installation, file: data.audio.file });
    const response = await fetch(file.url, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`the recording answered ${response.status}`);
    const text = await ai.hear(installation, own).transcribeFile({ bytes: Buffer.from(await response.arrayBuffer()), type: data.audio.content_type ?? "audio/webm", signal: AbortSignal.timeout(30_000) });
    if (text) await call("copilot.transcript", { installation, ask: data.ask, text: text.slice(0, 4_000) }).catch((error) => log(`copilot.transcript: ${error.message}`));
    return text;
  },
  agenda: async (installation, meeting) => (await call("meetings.get", { installation, meeting })).text ?? "",
  noPoster: (installation, own, error) => void notices.tell(installation, "poster", posterText(own.language, error)),
});

/** Calls the bot answered and is waiting to hear about on the media socket, by call id. */
const answering = new Map();
const ANSWER_WAIT_MS = 30_000;

/** Meetings being joined, or sat in on, for their owners: `installation:meeting`. */
const seats = new Set();

/** A minute after a meeting started: join it unless the owner is there. */
async function sitIn({ installation, meeting }) {
  const own = await ownSettings(installation);
  if (own.meetings === "off") return;
  const halt = await halted(installation, own);
  if (halt) {
    await notices.tell(installation, "missing", haltText(own.language, halt));
    return;
  }
  const key = MeetingPlan.key(installation, meeting);
  if (seats.has(key)) return;
  seats.add(key);
  try {
    await call("meetings.join", { installation, meeting });
    log("sitting in on a meeting for its owner");
  } catch (error) {
    seats.delete(key);
    if (/owner_present/.test(error.message)) await plan.remove(installation, meeting);
    // The owner is there, turned the bot off in this meeting, or took it out of the bot ball.
    log(`meetings.join: ${error.message}`);
  }
}

const plan = new MeetingPlan({ dir: process.env.SETTINGS_DIR ?? "./data", go: sitIn, log });

/** Working for its owner without the keys or a balance: say what to do, once. NextOffy also sends these events when nothing changed for the owner. */
async function checkKeys({ installation, data }) {
  if (data?.state !== "active" || !data.active_mode?.length) return notices.forget(installation, "missing");
  const own = await ownSettings(installation);
  const halt = await halted(installation, own);
  if (halt) await notices.remind(installation, "missing", halt.state ?? halt.missing.join(), haltText(own.language, halt));
  else if (halt === null) await notices.forget(installation, "missing");
}

async function onEvent(event) {
  const data = event.data ?? {};
  if (event.type === "call.ringing") {
    const own = await ownSettings(event.installation);
    const halt = await halted(event.installation, own);
    if (halt) {
      log(`a call rings, but ${why(halt)}: letting it ring`);
      await notices.tell(event.installation, "missed", missedText(own.language, halt, data.caller?.name));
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
  } else if (event.type === "meeting.starting") {
    log(`a meeting starts at ${data.starts_at}`);
    await plan.add({ installation: event.installation, ...data });
  } else if (event.type === "meeting.owner_joined") {
    // They are there: it does not take their place again.
    await plan.remove(event.installation, data.meeting);
  } else if (event.type === "copilot.asked") {
    // Only in a meeting: elsewhere an active bot is not asked.
    if (!data.meeting) return;
    log("the owner asked for a card");
    await desk.asked(event, await ownSettings(event.installation));
  } else if (event.type === "copilot.seated") {
    log(`in the bot ball, active for ${JSON.stringify(data.active_mode ?? [])}`);
    await checkKeys(event);
  } else if (event.type === "copilot.ended") {
    log("out of the bot ball: not working");
    desk.forget(event.installation);
    notices.forget(event.installation, "missing");
  } else if (event.type === "installation.changed") {
    log(`installation changed: ${data.state ?? ""} active for ${JSON.stringify(data.active_mode ?? [])}`);
    if (data.state === "uninstalled") {
      // The privacy policy promises this: their keys do not outlive the bot.
      await settings.remove(event.installation);
      await voices.remove(event.installation);
      await plan.forget(event.installation);
      desk.forget(event.installation);
      await notices.forget(event.installation, "missing");
      log("uninstalled: the owner's settings and audio are deleted");
    } else await checkKeys(event);
  } else {
    log(`event ${event.type}`);
  }
}

/** What a meeting's captions need, whichever way the bot is in it. */
function captionsFor({ installation, own, me, always, tag, failed }) {
  const hear = ai.hear(installation, own);
  const missing = missingKey(own, "talk");
  const talk = missing ? null : ai.talk(installation, own);
  return (send, heard) => new Captions({
    send,
    heard,
    transcriber: hear.live,
    services: { hear: hear.service, talk: talk?.service },
    always,
    own: me,
    log: tag,
    failed,
    translate: talk
      ? (request) => translate({ client: talk.client, model: talk.quick ?? talk.model, options: talk.quickOptions ?? talk.options, ...request })
      : async () => {
        await notices.tell(installation, "translation", meetingProblem(own.language, "translation", { missing: [missing] }));
        return {};
      },
  });
}

/** Beside the owner in a meeting. */
function listen(ws, start, own) {
  const tag = (...parts) => log(`[${start.meeting.slice(-6)}]`, ...parts);
  const { installation } = start;
  const tell = (what, problem) => notices.tell(installation, what, meetingProblem(own.language ?? start.owner?.language, what, problem));
  const room = { installation, meeting: start.meeting };
  desk.enter({ ...room, title: start.title, ownerName: start.owner?.name });
  new MeetingEars({
    ws,
    start,
    log: tag,
    heard: (line) => desk.heard(room, line),
    hears: (on) => desk.hears(room, on),
    captions: captionsFor({
      installation,
      own,
      always: false,
      tag,
      failed: (service, error, job) => {
        tag(`${service}: ${error.message}`);
        void tell(job === "hear" ? "captions" : "translation", { service, status: error.status, code: error.code });
      },
    }),
    prepare() {
      const missing = missingKey(own, "hear");
      if (!missing) return true;
      void tell("captions", { missing: [missing] });
      return false;
    },
  });
}

/** In a meeting in the owner's place. */
function takeSeat(ws, start, own) {
  const tag = (...parts) => log(`[${start.meeting.slice(-6)}]`, ...parts);
  const { installation, meeting } = start;
  const talk = ai.talk(installation, own);
  const voice = ai.speak(installation, own);
  const tell = (service, error) => notices.tell(installation, "meeting", meetingProblem(own.language ?? start.owner?.language, "meeting", { service, status: /credit balance/i.test(error.message) ? 402 : error.status, code: error.code }));
  const make = captionsFor({ installation, own, me: start.participant, always: true, tag });
  new MeetingSeat({
    ws,
    start,
    own,
    services: { talk: talk.service, hear: ai.hear(installation, own).service, speak: voice.service },
    log: tag,
    said: (line) => void callLog.write(`[${meeting.slice(-6)}] ${line}`).catch((error) => log(`call log: ${error.message}`)),
    command: call,
    failed: (service, error) => {
      tag(`${service}: ${error.message}`);
      void tell(service, error);
    },
    captions(send, heard, fault) {
      const captions = make(send, heard);
      // Without a translation it goes on; without its ears it doesn't.
      captions.failed = (service, error, job) => (job === "hear" ? fault(service, error) : notices.tell(installation, "translation", meetingProblem(own.language, "translation", { service, status: error.status, code: error.code })));
      return captions;
    },
    speak: (text, signal) => voices.speak({ installation, engine: voice, voice: own.voice, text, signal }),
    think: ({ system, messages }, signal) => meetingTurn({ ...talk, system, messages, signal }),
    write: (prompt) => writeNote(talk, prompt),
  });
  ws.on("close", () => seats.delete(MeetingPlan.key(installation, meeting)));
}

/** One short text from the owner's model. */
async function writeNote({ client, model }, prompt) {
  const reply = await client.messages.create({ model, max_tokens: 2048, messages: [{ role: "user", content: prompt }] });
  const text = reply.content.filter((block) => block.type === "text").map((block) => block.text).join("");
  if (!text.trim()) log(`the note came back empty (stop_reason ${reply.stop_reason}, blocks ${reply.content.map((block) => block.type).join(",") || "none"})`);
  return text;
}

/** A media socket NextOffy opened: a call, a meeting, or beside the owner. */
async function onMedia(ws) {
  // What comes while the settings are read is handed on afterwards.
  const early = [];
  const keep = (data, isBinary) => early.push([data, isBinary]);
  const start = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 10_000);
    ws.once("message", (data, isBinary) => {
      clearTimeout(timer);
      ws.on("message", keep);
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
  const halt = ws.protocol === BESIDE ? null : await halted(start.installation, own);
  ws.off("message", keep);
  const handOn = () => early.splice(0).forEach(([data, isBinary]) => ws.emit("message", data, isBinary));
  if (ws.protocol === BESIDE) {
    listen(ws, start, own);
    return handOn();
  }
  const seat = seats.has(MeetingPlan.key(start.installation, start.meeting));
  if (seat && !halt) {
    takeSeat(ws, start, own);
    return handOn();
  }
  if (halt) {
    log(`media socket opened, but ${why(halt)}: hanging up`);
    await (seat ? call("meetings.leave", { installation: start.installation, meeting: start.meeting }) : call("calls.leave", { installation: start.installation, call: start.meeting })).catch(() => {});
    ws.close(1000);
    return;
  }
  const waiting = answering.get(start.meeting);
  answering.delete(start.meeting);
  const { installation } = start;
  const talk = ai.talk(installation, own);
  const hear = ai.hear(installation, own);
  const voice = ai.speak(installation, own);
  const phone = new PhoneCall({
    ws,
    start,
    callerName: waiting?.caller,
    own,
    services: { talk: talk.service, hear: hear.service, speak: voice.service },
    log: (...parts) => log(`[${start.meeting.slice(-6)}]`, ...parts),
    said: (line) => void callLog.write(`[${start.meeting.slice(-6)}] ${line}`).catch((error) => log(`call log: ${error.message}`)),
    command: call,
    transcribe: (pcm, signal, language) => hear.transcribe({ pcm, language, signal }),
    speak: (text, signal) => voices.speak({ installation, engine: voice, voice: own.voice, text, signal }),
    greet: (text, signal) => voices.speak({ installation, engine: voice, voice: own.voice, text, signal, kind: "greeting" }),
    async *think({ system, messages }, signal) {
      yield* phoneTurn({ ...talk, system, messages, signal });
    },
    write: (prompt) => writeNote(talk, prompt),
  });
  if (waiting) log(`media ready ${Date.now() - waiting.at} ms after ringing`);
  handOn();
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
  balance: (installation) => balance(installation, { fresh: true }),
  // Make the greeting's audio now, so the next call plays it at once.
  async saved(installation, own, ownerName) {
    notices.forget(installation, "missing");
    notices.forget(installation, "missed");
    if (await halted(installation, own)) return;
    const text = greeting({ ownerName, custom: own.greeting, language: own.language });
    const voice = ai.speak(installation, own);
    voices.prepare({ installation, engine: voice, voice: own.voice, text, kind: "greeting" }).then(
      () => log(`greeting audio ready for installation ${installation}`),
      (error) => {
        log(`greeting audio for installation ${installation}: ${error.message}`);
        return notices.tell(installation, "key", serviceText(own.language, { service: voice.service, status: error.status, code: error.code }));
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
  handleProtocols: (protocols) => [TAKES_PART, BESIDE].find((protocol) => protocols.has(protocol)) ?? false,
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
      !request.headers["sec-websocket-protocol"]?.split(",").some((p) => [TAKES_PART, BESIDE].includes(p.trim())) ||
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

await plan.load();
server.listen(PORT, "127.0.0.1", () => {
  log(`My Secretary on http://127.0.0.1:${server.address().port} (/events, /media, /settings)`);
});

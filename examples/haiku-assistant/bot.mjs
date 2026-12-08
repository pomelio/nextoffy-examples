#!/usr/bin/env node
// A NextOffy bot that drafts chat replies with Claude Haiku 5.5.
//
// NextOffy connects to this bot's control channel (`nextoffy.bot/1`,
// JSON-RPC over WebSocket). For each `message.posted` the bot reads the
// recent conversation, asks Claude Haiku for a reply, and sends it with
// `messages.send`. NextOffy returns a draft for the owner to review.
//
// Meeting coach (feature "Coach me in meetings", scope `meetings.video`):
// when its owner joins a meeting it joins beside them as a silent coach.
// NextOffy's media node sends the live H.264 stage plus optional sampled JPEG
// pictures over `nextoffy.media/1`. The bot shows Claude Haiku the JPEG; for
// a shared screen, slide or document it gets a short note and shows it to its
// owner only (`assist.card`). Plain camera views are skipped. The bot keeps
// nothing.
//
// Copilot: when it is its owner's copilot, NextOffy brings it into the
// meetings they join (with its audio channel on), and the owner asks it
// questions from the bot ball (`copilot.asked`). In a meeting it asks its
// media channel for a fresh picture (`picture_now`) and shows Claude Haiku
// the picture with the question ("What building is this?"); in a chat it
// reads the conversation. The answer is a card only the owner sees, linked
// to the question (`reply_to`), with the picture it looked at: the bot
// uploads it to NextOffy (`files.upload`, a PUT to the presigned URL,
// `files.complete`) so only the owner can open it.
//
// Photos and clips: "take a picture" / "拍一张照片" or "record a 3 second
// video" / "请录制三秒视频" in a meeting. Awake beside its owner, the bot
// already gets the stage's live H.264 and the room's sound on its media
// channel, so it takes the photo (`picture_now`) or records the clip itself
// (clip.mjs: the stage's H.264 copied into an MP4 with the room's sound, by
// ffmpeg), uploads it (`files.upload`) and answers with a card showing the
// photo or playing the clip, described by Claude Haiku (a clip from one
// frame). Without stage video it asks NextOffy instead (`owner.capture`):
// the owner's app takes it and NextOffy sends `owner.captured` with the file.
// The bot keeps nothing.
//
//   cp .env.example .env    # ANTHROPIC_API_KEY, BOT_SECRET
//   npm install && npm start

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

import Anthropic from "@anthropic-ai/sdk";
import { WebSocketServer } from "ws";

import {
  COACH_PROMPT,
  COPILOT_PROMPT,
  MODEL,
  buildAskPrompt,
  SYSTEM_PROMPT,
  captureCard,
  captureIntent,
  captureProblem,
  isChinese,
  buildCoachPrompt,
  buildPrompt,
  cleanReply,
  parseNote,
  parsePicture,
  rateLimiter,
  verifySignature,
} from "./lib.mjs";
import { StageRecorder, clipToMp4, parseAudioFrame } from "./clip.mjs";
import { settingsHandler } from "./settings.mjs";
import { speak, spokenText, transcribe } from "./speech.mjs";
import { SettingsStore, settingsKey } from "./settings-store.mjs";
import { stillOf } from "./still.mjs";
import { parseVideoFrame } from "./video.mjs";

const PORT = Number(process.env.BOT_PORT ?? 53710);
const SECRET = process.env.BOT_SECRET;
if (!SECRET) throw new Error("Set BOT_SECRET to the app signing secret");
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
/** Seconds between stage pictures (NextOffy allows 0.2–10). */
const PICTURE_INTERVAL_S = Math.min(10, Math.max(0.2, Number(process.env.PICTURE_INTERVAL_S ?? 10)));
/** Look at a picture of the same speaker at most this often (a new speaker: at once). */
const COACH_GAP_MS = Number(process.env.COACH_GAP_MS ?? 20_000);
/** Control-channel request functions, by installation: media sessions send cards through them. */
const controls = new Map();
/** Meetings the bot is in, by meeting id: a fresh picture on request. */
const rooms = new Map();
/** How long to wait for a fresh picture after asking for one. */
const PICTURE_WAIT_MS = 3_000;
const ICON = readFileSync(new URL("./icon.svg", import.meta.url));
/** How long the owner's app has to take a photo (a clip: plus its length and the upload). */
const CAPTURE_WAIT_MS = 25_000;
/** Photo and clip requests waiting for `owner.captured`, by request id. */
const captures = new Map();

const log = (...parts) => console.log(new Date().toISOString().slice(11, 19), ...parts);

/** Ask Claude Haiku for a reply (`null`: no reply needed or not possible). */
async function draftReply({ authorName, text, transcript, installation }) {
  const { client, model } = await claudeFor(installation);
  try {
    const response = await client.messages.create({
      model,
      max_tokens: 2048,
      // Chat replies need little thinking: low effort is fast and cheap.
      output_config: { effort: "low" },
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: buildPrompt({ authorName, text, transcript }) }],
    });
    if (response.stop_reason === "refusal") {
      log("claude declined to reply", response.stop_details?.category ?? "");
      return null;
    }
    const reply = response.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("");
    log(`claude: ${response.usage.input_tokens} in / ${response.usage.output_tokens} out tokens`);
    return cleanReply(reply);
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) {
      log("claude: the API key was refused (check ANTHROPIC_API_KEY)");
    } else if (error instanceof Anthropic.RateLimitError) {
      log("claude: rate limited, skipping this message");
    } else if (error instanceof Anthropic.APIError) {
      log(`claude: API error ${error.status}: ${error.message}`);
    } else if (error instanceof Anthropic.APIConnectionError) {
      log("claude: cannot reach the API");
    } else {
      throw error;
    }
    return null;
  }
}

/** Ask Claude Haiku about a stage picture: `{title, body}` for a note, or `null`. */
async function noteFor(jpeg, context) {
  const { client, model } = await claudeFor(context.installation);
  try {
    const response = await client.messages.create({
      model,
      max_tokens: 1024,
      output_config: { effort: "low" },
      system: COACH_PROMPT,
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpeg.toString("base64") } },
            { type: "text", text: buildCoachPrompt(context) },
          ],
        },
      ],
    });
    if (response.stop_reason === "refusal") return null;
    const text = response.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("");
    log(`claude (picture): ${response.usage.input_tokens} in / ${response.usage.output_tokens} out tokens`);
    return parseNote(text);
  } catch (error) {
    if (error instanceof Anthropic.APIError || error instanceof Anthropic.APIConnectionError) {
      log(`claude (picture): ${error.message}`);
      return null;
    }
    throw error;
  }
}

/** Ask Claude Haiku the owner's question (with a picture, if any): `{title, body}` or `null`. */
async function answerQuestion({ question, jpeg, context, transcript, ownerName, installation }) {
  const { client, model } = await claudeFor(installation);
  const content = [];
  if (jpeg) content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpeg.toString("base64") } });
  content.push({ type: "text", text: buildAskPrompt({ ownerName, question, context, transcript, hasPicture: Boolean(jpeg) }) });
  try {
    const response = await client.messages.create({
      model,
      max_tokens: 1024,
      output_config: { effort: "low" },
      system: COPILOT_PROMPT,
      messages: [{ role: "user", content }],
    });
    if (response.stop_reason === "refusal") return { title: "I can't help with that", body: "" };
    const text = response.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("");
    log(`claude (question${jpeg ? " + picture" : ""}, ${model}): ${response.usage.input_tokens} in / ${response.usage.output_tokens} out tokens`);
    return parseNote(text);
  } catch (error) {
    if (error instanceof Anthropic.APIError || error instanceof Anthropic.APIConnectionError) {
      log(`claude (question): ${error.message}`);
      return null;
    }
    throw error;
  }
}

/** One media channel: a meeting the bot coaches in. */
function coach(socket) {
  let meeting = null;
  let installation = null;
  let ownerName = "you";
  let title = "";
  let described = null;
  let busy = false;
  let lastSource = null;
  let lastLook = 0;
  let previousNote = null;
  let incomingVideoFrames = 0;
  let incomingVideoWindow = Date.now();
  let latest = null;
  let waiting = [];
  let seesVideo = false;
  const recorder = new StageRecorder();

  /** A picture taken now (or the latest from the last 15 s), or `null`. */
  function freshPicture() {
    if (!seesVideo) return Promise.resolve(null);
    socket.send(JSON.stringify({ type: "picture_now" }));
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        waiting = waiting.filter((entry) => entry !== done);
        resolve(latest && Date.now() - latest.at < 15_000 ? latest.jpeg : null);
      }, PICTURE_WAIT_MS);
      const done = (jpeg) => {
        clearTimeout(timer);
        resolve(jpeg);
      };
      waiting.push(done);
    });
  }

  async function look(picture, info) {
    const now = Date.now();
    const newSpeaker = info.source !== lastSource;
    if (busy || (!newSpeaker && now - lastLook < COACH_GAP_MS)) return;
    busy = true;
    lastSource = info.source;
    lastLook = now;
    try {
      const note = await noteFor(picture.jpeg, { ownerName, title, sourceIsOwner: info.owner, previousNote, installation });
      if (!note) {
        log(`picture ${picture.width}×${picture.height} from ${info.source}: nothing to note`);
        return;
      }
      const call = controls.get(installation);
      if (!call) return log("no control channel: the note was not shown");
      await call("assist.card", { installation, meeting, markdown: `# ${note.title}\n\n${note.body}` });
      previousNote = `${note.title}\n${note.body}`;
      log(`note for ${ownerName}: ${note.title}`);
    } catch (error) {
      log(`the note was not shown: ${error.message}`);
    } finally {
      busy = false;
    }
  }

  socket.on("message", (data, isBinary) => {
    if (isBinary) {
      const video = parseVideoFrame(data);
      if (video) {
        recorder.video(video);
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
      const picture = parsePicture(data);
      if (picture) {
        latest = { jpeg: picture.jpeg, at: Date.now() };
        const ready = waiting;
        waiting = [];
        for (const done of ready) done(picture.jpeg);
      }
      if (picture && described?.seq === picture.seq) void look(picture, described);
      return;
    }
    let message;
    try {
      message = JSON.parse(String(data));
    } catch {
      return;
    }
    if (message.type === "start") {
      meeting = message.meeting;
      installation = message.installation;
      ownerName = message.owner?.name || "you";
      title = message.title ?? "";
      seesVideo = Boolean(message.video?.receive);
      rooms.set(meeting, {
        ownerName,
        freshPicture,
        // Records from the stage stream (null when the bot gets no video).
        recordClip: (seconds) => {
          if (!seesVideo) return Promise.resolve(null);
          // No keyframe to start from yet: ask for one (NextOffy rate-limits it).
          if (!recorder.ready) socket.send(JSON.stringify({ type: "keyframe" }));
          return recorder.record(seconds);
        },
        get seesVideo() {
          return seesVideo;
        },
      });
      log(`beside ${ownerName} in "${title}"; stage video: ${message.video?.receive ? "yes" : "no"}`);
      if (message.video?.receive) {
        socket.send(JSON.stringify({ type: "pictures", fps: 1 / PICTURE_INTERVAL_S, max_width: 1280 }));
      }
    } else if (message.type === "picture") {
      described = message;
    } else if (message.type === "stop") {
      recorder.close();
      if (rooms.get(meeting)?.freshPicture === freshPicture) rooms.delete(meeting);
      log(`left the meeting (${message.reason ?? ""})`);
    }
  });
  socket.on("close", () => {
    recorder.close();
    if (meeting && rooms.get(meeting)?.freshPicture === freshPicture) rooms.delete(meeting);
  });
}

/** One control channel from NextOffy. */
function serve(socket) {
  let nextId = 1;
  const pending = new Map();
  const send = (message) => socket.send(JSON.stringify(message));
  /** A JSON-RPC request to NextOffy, answered by `id`. */
  const call = (method, params) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      send({ jsonrpc: "2.0", id, method, params });
      setTimeout(() => {
        if (pending.delete(id)) reject(new Error(`${method} timed out`));
      }, 15_000);
    });

  async function onMessagePosted(event) {
    const { conversation, message, author, text } = event.data;
    if (!text?.trim() || !allowReply(`${event.installation}:${conversation}`)) return;
    log(`message from ${author.name}: ${text.slice(0, 80)}`);
    let transcript = "";
    try {
      const read = await call("conversations.read", {
        installation: event.installation,
        conversation,
        limit: 15,
      });
      transcript = read.text ?? "";
    } catch (error) {
      log(`reading the conversation failed: ${error.message}`);
    }
    const reply = await draftReply({ authorName: author.name, text, transcript, installation: event.installation });
    if (!reply) {
      log("no reply");
      return;
    }
    try {
      const result = await call("messages.send", {
        installation: event.installation,
        conversation,
        reply_to: message,
        text: reply,
      });
      log(result.suggestion ? `suggested: ${reply}` : `sent: ${reply}`);
    } catch (error) {
      log(`sending was refused: ${error.message}`);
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

  /** A file of the owner's history with the bot (a photo or clip it asked for). */
  async function download(installation, file) {
    const { url } = await call("files.download", { installation, file });
    const response = await fetch(url);
    if (!response.ok) throw new Error(`download answered ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  }

  /** Ask NextOffy for a photo or clip of the stage, then answer with it. */
  async function captureAndAnswer(event, shot) {
    const installation = event.installation;
    const { ask, context, meeting, text } = event.data;
    const chinese = isChinese(text);
    const where = { reply_to: ask, ...(meeting ? { meeting } : {}) };
    const problem = (reason) =>
      call("assist.card", { installation, markdown: captureProblem(reason, shot.kind, chinese), ...where }).catch((error) =>
        log(`the card was not shown: ${error.message}`),
      );
    const video = shot.kind === "video";
    const room = meeting ? rooms.get(meeting) : null;
    if (room?.seesVideo) {
      // From the stage stream the bot already gets.
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      let media = null;
      if (video) {
        log(`recording ${shot.seconds} s of the stage`);
        const clip = await room.recordClip(shot.seconds);
        const mp4 = clip ? await clipToMp4(clip) : null;
        if (mp4) media = { bytes: mp4, name: `clip-${stamp}.mp4`, type: "video/mp4", still: () => stillOf(mp4, Math.min(1, shot.seconds / 2)) };
      } else {
        const jpeg = await room.freshPicture();
        if (jpeg) media = { bytes: jpeg, name: `photo-${stamp}.jpg`, type: "image/jpeg", still: async () => jpeg };
      }
      if (!media) {
        log(`no ${shot.kind} from the stage stream`);
        return problem("no_picture");
      }
      const file = await uploadFile(installation, media.bytes, media.name, media.type);
      if (!file) return problem("no_picture");
      return showCapture({ installation, where, context, meeting, text, chinese, kind: shot.kind, file, seconds: shot.seconds, still: media.still });
    }
    let request;
    try {
      ({ request } = await call("owner.capture", { installation, ...shot }));
    } catch (error) {
      log(`${shot.kind} refused: ${error.message}`);
      return problem(error.message);
    }
    const captured = await new Promise((resolve) => {
      captures.set(request, resolve);
      setTimeout(
        () => {
          if (captures.delete(request)) resolve({ error: "timeout" });
        },
        CAPTURE_WAIT_MS + (video ? shot.seconds * 1000 + 15_000 : 0),
      );
    });
    if (!captured.file) {
      log(`no ${shot.kind}: ${captured.error}`);
      return problem(captured.error === "timeout" ? "timeout" : "no_picture");
    }
    const seconds = captured.seconds ?? shot.seconds;
    const still = async () => {
      const bytes = await download(installation, captured.file);
      return video ? stillOf(bytes, Math.min(1, seconds / 2)) : bytes;
    };
    return showCapture({ installation, where, context, meeting, text, chinese, kind: shot.kind, file: captured.file, seconds, still });
  }

  /** Describe a photo or clip with Claude Haiku and show it on a card. */
  async function showCapture({ installation, where, context, meeting, text, chinese, kind, file, seconds, still }) {
    const video = kind === "video";
    let answer = null;
    try {
      const jpeg = await still();
      // Not the request itself ("take a picture"): the picture is taken.
      const describe = chinese
        ? `你已经按我的要求（「${text}」）${video ? "录好了一段会议视频，这是其中一帧" : "拍好了这张会议照片"}。用一句标题和一两句话说说画面里有什么。`
        : `You already did what I asked ("${text}"): this is ${video ? "a frame of the clip of the meeting you just recorded" : "the photo of the meeting you just took"}. Give a short title and one or two sentences on what it shows.`;
      if (jpeg) answer = await answerQuestion({ question: describe, jpeg, context, transcript: "", ownerName: rooms.get(meeting)?.ownerName ?? "you", installation });
    } catch (error) {
      log(`could not look at the ${kind}: ${error.message}`);
    }
    const markdown = captureCard({ kind, file, seconds, title: answer?.title, body: answer?.body, chinese });
    try {
      await call("assist.card", { installation, markdown, ...where });
      log(`${kind} shown${video ? ` (${seconds} s)` : ""}`);
    } catch (error) {
      log(`the ${kind} card was not shown: ${error.message}`);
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
      const chinese = isChinese(text) || /^zh/.test(String(event.data.locale ?? ""));
      if (!own.stt_key) {
        await call("assist.card", {
          installation: event.installation,
          markdown: chinese
            ? "# 需要语音转文字 key\n\n要听懂语音提问，请在 NextOffy 里打开这个 bot 的「服务商设置」，填入你的 ElevenLabs 语音转文字 key。也可以直接打字提问。"
            : "# Voice questions need a key\n\nTo understand voice questions, open this bot's Provider settings in NextOffy and add your ElevenLabs speech-to-text key. You can also type your question.",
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
        await call("assist.card", { installation: event.installation, markdown: "# Sorry\n\nI could not understand the recording. Please try again or type it.", ...where }).catch(() => undefined);
        return;
      }
    }
    if (!text) return;
    log(`question (${context}): ${text.slice(0, 80)}`);
    const shot = captureIntent(text);
    if (shot) return captureAndAnswer({ ...event, data: { ...event.data, text } }, shot);
    const room = meeting ? rooms.get(meeting) : null;
    const jpeg = picture && room ? await room.freshPicture() : null;
    let transcript = "";
    if (conversation) {
      try {
        transcript = (await call("conversations.read", { installation: event.installation, conversation, limit: 15 })).text ?? "";
      } catch (error) {
        log(`reading the conversation failed: ${error.message}`);
      }
    }
    const answer = (await answerQuestion({ question: text, jpeg, context, transcript, ownerName: room?.ownerName ?? "you", installation: event.installation })) ?? {
      title: "No answer right now",
      body: "I could not answer that just now. Please ask again in a moment.",
    };
    const shown = jpeg ? await uploadFile(event.installation, jpeg) : null;
    // The card is one Markdown document: the answer, then the picture.
    const lines = [`# ${answer.title}`, "", answer.body, ...(shown ? ["", `![What I looked at](attachment:${shown})`] : [])];
    // With the owner's own text-to-speech key: the answer, spoken, on the card.
    if (own.tts_key) {
      try {
        const mp3 = await speak({ key: own.tts_key, voice: own.tts_voice, text: spokenText(`${answer.title}\n${answer.body}`) });
        const spoken = await uploadFile(event.installation, mp3, "answer.mp3", "audio/mpeg");
        if (spoken) lines.push("", `![${isChinese(text) ? "语音回答" : "Spoken answer"}](attachment:${spoken})`);
      } catch (error) {
        log(`text to speech failed: ${error.message}`);
      }
    }
    const markdown = lines.join("\n");
    try {
      await call("assist.card", {
        installation: event.installation,
        markdown,
        ...where,
      });
      log(`answered${jpeg ? " (with a picture)" : ""}: ${answer.title}`);
    } catch (error) {
      log(`the answer was not shown: ${error.message}`);
    }
  }

  socket.on("message", (data) => {
    let message;
    try {
      message = JSON.parse(String(data));
    } catch {
      return;
    }
    if (message.method === "event") {
      const event = message.params;
      // Acknowledge every event, as the protocol asks.
      send({ jsonrpc: "2.0", method: "ack", params: { installation: event.installation, seq: event.seq } });
      // An installation added after `welcome` (a new install) is served here too.
      controls.set(event.installation, call);
      if (event.type === "message.posted") void onMessagePosted(event);
      else if (event.type === "copilot.asked") {
        void onAsked(event).catch((error) => log(`question failed: ${error.message}`));
      } else if (event.type === "owner.captured") {
        const resolve = captures.get(event.data.request);
        if (resolve) {
          captures.delete(event.data.request);
          resolve(event.data);
        }
      } else if (event.type === "copilot.seated" || event.type === "copilot.ended") {
        log(event.type === "copilot.seated" ? "now its owner's copilot" : "no longer the copilot: standing by");
      } else if (event.type === "meeting.owner_joined") {
        // As the copilot (audio channel on), NextOffy brings the bot in.
        log("owner joined a meeting");
      } else log(`event ${event.type}`);
    } else if (message.method === "welcome") {
      log(`welcome: ${message.params.installations.length} installation(s)`);
      // Media sessions of these installations send their cards through here.
      for (const { id } of message.params.installations) controls.set(id, call);
    } else if (message.method === "goodbye") {
      log(`goodbye: ${message.params?.reason ?? ""}`);
    } else if (message.id !== undefined && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    }
  });
}

/** The settings page (manifest `settings_url`), when SETTINGS_KEY is set. */
const settingsRoutes = settings
  ? settingsHandler({
      store: settings,
      appId: process.env.BOT_APP_ID ?? "",
      secret: SECRET,
      nextoffyUrl: process.env.NEXTOFFY_URL ?? "http://localhost:53080",
      log,
    })
  : null;

const server = createServer(async (request, response) => {
  if (settingsRoutes && (await settingsRoutes(request, response))) return;
  // The picture on the bot ball (manifest `icon_url`).
  if (request.url === "/icon.svg") {
    response.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "public, max-age=86400" }).end(ICON);
    return;
  }
  response.writeHead(426).end("WebSocket only\n");
});
const sockets = new WebSocketServer({
  noServer: true,
  handleProtocols: (protocols) => (protocols.has("nextoffy.bot.1") ? "nextoffy.bot.1" : false),
});
const mediaSockets = new WebSocketServer({
  noServer: true,
  handleProtocols: (protocols) => (protocols.has("nextoffy.media.1") ? "nextoffy.media.1" : false),
});

server.on("upgrade", (request, socket, head) => {
  const installations = String(request.headers["x-nextoffy-installations"] ?? "");
  if ((request.url ?? "").startsWith("/media")) {
    // The media signature also covers the session.
    const session = String(request.headers["x-nextoffy-session"] ?? "");
    if (!verifySignature(SECRET, request.headers["x-nextoffy-signature"], `${installations}.${session}`)) {
      socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
      log("refused a media connection with a bad signature");
      return;
    }
    mediaSockets.handleUpgrade(request, socket, head, (ws) => coach(ws));
    return;
  }
  if (!verifySignature(SECRET, request.headers["x-nextoffy-signature"], installations)) {
    socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
    log("refused a connection with a bad signature");
    return;
  }
  sockets.handleUpgrade(request, socket, head, (ws) => {
    const ids = installations.split(",").filter(Boolean);
    log(`NextOffy connected (${ids.length} installation(s))`);
    ws.send(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "hello",
        params: { protocol: "nextoffy.bot/1", installations: ids.map((id) => ({ id })) },
      }),
    );
    serve(ws);
  });
});

server.listen(PORT, "127.0.0.1", () => {
  log(`Haiku assistant on ws://127.0.0.1:${PORT}/nextoffy (model ${MODEL})`);
  if (settings) log(`settings page on http://127.0.0.1:${PORT}/settings`);
  else log("SETTINGS_KEY is not set: no settings page; everyone uses the server's key and model");
});

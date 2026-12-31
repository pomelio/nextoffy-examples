// My Secretary's settings page at its provider (NextOffy's
// "Provider settings"), copied from the Haiku Assistant example. The owner
// opens it from NextOffy with a one-time code:
//
//   GET /settings?nextoffy_code=…&installation=…
//
// This server redeems the code with NextOffy (`redeemBotSettings`, with the
// app id and secret), learns the installation and who came, keeps a signed
// session cookie (30 minutes) and sends the browser on to /settings, so the
// code leaves the address bar. The owner sets their own Claude and
// ElevenLabs keys, the voice, a greeting and instructions; the keys are
// sealed on disk (settings-store.mjs) and never go back to the browser,
// only `••••last4`. Every form carries a CSRF token; every response forbids
// framing, caching and referrers.

import { appAuthorization, graphql } from "../bot-graphql/client.mjs";
import { createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";

import { PROVIDERS, TALK, offeredOf, pick } from "../bot-ai/chat.mjs";
import { AI_STYLE, donePart, firstPage, jobPart, keyField, keysFrom, modelPart, nameOf, optionOf, pricesPart, selectField, welcomePart } from "../bot-ai/page.mjs";
import { priceReader, priced, stillListed } from "../bot-ai/prices.mjs";
import { firstTime, newcomer, stateText } from "../bot-ai/setup.mjs";
import { HEAR, SPEAK, balanceUsed, chosen, missingKeys } from "./engines.mjs";
import { FIELDS } from "./settings-store.mjs";
import { greeting as defaultGreeting, language } from "./lib.mjs";
import { savedText } from "./problems.mjs";
import { VOICES, voiceById } from "./voices.mjs";

export const PATH = "/settings";
/** The whole form, for owners with keys of their own. */
const OWN_PATH = `${PATH}?own=1`;
const BOT = "My Secretary";
const OWN_START = { talk_provider: "openai", hear_provider: "openai", speak_provider: "openai" };
const COOKIE = "phone_settings";
const SESSION_SECONDS = 30 * 60;
const MAX_FORM_BYTES = 16 * 1024;
const MAX_GREETING = 300;
const MAX_INSTRUCTIONS = 2000;
/** The boxes about cards, on until they are unticked, and their texts. */
const CARD_BOXES = [["cards", "cards"], ["cards_web", "cardsWeb"], ["cards_posters", "cardsPosters"]];

/** Headers every settings response carries. */
export const SECURITY_HEADERS = {
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
};

/** The key that signs sessions and CSRF tokens (derived from the app secret). */
export function sessionKey(secret) {
  return createHmac("sha256", String(secret)).update("phone-assistant settings session").digest();
}

const sign = (key, text) => createHmac("sha256", key).update(text).digest("base64url");

function same(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && timingSafeEqual(left, right);
}

/** A session cookie value for who came (`exp` in seconds). */
export function signSession(key, { installation, user, name, language }, nowSeconds) {
  const body = Buffer.from(JSON.stringify({ i: installation, u: user, n: name, l: language, e: nowSeconds + SESSION_SECONDS })).toString("base64url");
  return `${body}.${sign(key, body)}`;
}

/** The session a cookie value holds, or null (bad signature, expired). */
export function readSession(key, value, nowSeconds) {
  const [body, tag, extra] = String(value ?? "").split(".");
  if (!body || !tag || extra !== undefined || !same(tag, sign(key, body))) return null;
  try {
    const session = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (typeof session.e !== "number" || session.e <= nowSeconds) return null;
    return { installation: session.i, user: session.u, name: session.n, language: session.l, expires: session.e, value };
  } catch {
    return null;
  }
}

/** The CSRF token for a session (tied to its cookie value). */
export function csrfToken(key, session) {
  return sign(key, `csrf:${session.value}`);
}

/** A cookie's value from a Cookie header. */
export function cookieValue(header, name = COOKIE) {
  for (const part of String(header ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

/** Ask NextOffy who opened the page: `{installation, app, user: {id, name}}`. */
export async function redeemCode({ code, nextoffyUrl, appId, secret, fetch = globalThis.fetch }) {
  const result = await graphql(
    new URL("/graphql", nextoffyUrl).href,
    appAuthorization(appId, secret),
    `mutation RedeemBotSettings($code: String!) {
      redeemBotSettings(code: $code) { installation app userId name language }
    }`,
    { code },
    fetch,
  );
  const visitor = result?.redeemBotSettings;
  if (visitor?.app !== appId || !visitor.installation || !visitor.userId) throw new Error("unexpected answer");
  return { installation: visitor.installation, app: visitor.app, user: { id: visitor.userId, name: visitor.name, language: visitor.language } };
}

const TEXT = {
  en: {
    title: "My Secretary settings",
    intro: (name) => `Signed in from NextOffy as ${name}. These settings are kept by My Secretary's provider, encrypted, for this installation only. NextOffy never sees them.`,
    how: "Once NextOffy AI is set up or your own keys are saved, your secretary answers your calls and sits in on meetings you haven't joined, for as long as it is in your bot ball. When you are in a meeting it can show live captions there. Until then your phone rings as usual.",
    anthropicHint: "Create it at platform.claude.com. You pay Anthropic directly.",
    model: "Model",
    elevenlabsHint: "Create it at elevenlabs.io. You pay ElevenLabs directly.",
    talk: "LLM",
    talkHint: "The model that holds the conversation, translates captions, makes cards and writes you a note after each call and meeting.",
    hear: "Speech to text",
    hearHint: "Understands callers and meetings, and writes captions.",
    speak: "Text to speech",
    speakHint: "The voice callers hear. Each one speaks the caller's language.",
    provider: "Provider",
    openaiVoiceHint: "OpenAI does not describe its voices; it recommends Marin and Cedar. Its model reads the text itself and may change a word now and then.",
    openaiHint: "Create it at platform.openai.com. You pay OpenAI directly.",
    key: "API key",
    sameKey: "Uses the {provider} key above.",
    nextoffyVoiceHint: "The first group costs the least. Prices: {link}.",
    posterKeyHint: "AI posters are drawn by ElevenLabs, so they need its key.",
    voice: "Voice",
    voiceHint: "ElevenLabs' default voices, which every plan may use. Each speaks the caller's language.",
    voiceDefault: "Default: Sarah (female, young, American: mature, reassuring, confident)",
    voicePrevious: "Previously selected voice",
    voicesAbout: "Voice descriptions (gender, age and accent)",
    genders: { female: "Female", male: "Male", neutral: "Neutral" },
    ages: { young: "young", middle_aged: "middle-aged", old: "older" },
    accents: { American: "American", British: "British", Australian: "Australian" },
    greeting: "Greeting (optional)",
    greetingHint: "What it says when it picks up, in any language. When empty, the default follows your profile language.",
    instructions: "Instructions (optional)",
    instructionsHint: "What the assistant should know about you and may tell callers. It already asks why they're calling and knows how to handle work, friends, family, deliveries, sales and urgent calls; where your instructions differ, they win.",
    meetings: "Sit in on meetings I haven't joined",
    meetingsHint: "One minute after a scheduled meeting starts without you, it joins in your place. It says that it is your AI assistant and that the meeting is transcribed, answers only when it is called, and sends you a summary. It leaves its seat as soon as you join. The whole meeting is transcribed and charged to the provider chosen under Speech to text.",
    cards: "Make cards when I hold the ball",
    cardsHint: "In a meeting, hold the ball and say “make cards”: it makes them from what you just said (while captions are on) or about the topic you name. Only you see them first. While you hold the ball, the room can't hear you.",
    cardsWeb: "Look up facts and pictures on the web",
    cardsWebHint: "Pictures come from Wikimedia Commons. Facts come from Claude's or OpenAI's web search (US$10 per 1,000 searches, up to 3 a set); with a NextOffy model, from Wikipedia, so without news. Only the topic is searched for.",
    cardsPosters: "Draw posters with AI",
    cardsPostersHint: "For stories and films. Needs ElevenLabs' Pro plan or above and a key that may use images; each picture uses ElevenLabs credits.",
    template: "Start from the template",
    templated: "The templates are in the greeting and instructions boxes (a greeting you already had stays). Fill them in, then Save.",
    keep: "Leave empty to keep the current key",
    none: "Not set",
    save: "Save",
    remove: "Remove",
    saved: "Saved.",
    expired: "This page was not opened from NextOffy, or it has expired. Open Provider settings from the bot in NextOffy again.",
    failed: "NextOffy did not confirm who opened this page (the link works once, for a minute). Open Provider settings from the bot in NextOffy again.",
    methodNotAllowed: "Method not allowed.",
    error: "Something went wrong. Please try again.",
  },
  zh: {
    title: "My Secretary 设置",
    intro: (name) => `已从 NextOffy 以 ${name} 的身份进入。这些设置由 My Secretary 的服务商加密保存，只用于这个安装。NextOffy 看不到。`,
    how: "开通 NextOffy AI 或保存自己的 key 后，只要秘书在 bot 球里，就会替你接电话，并在你没到时替你参加会议。你在会议里时，它可以显示实时字幕。在那之前，电话照常打给你。",
    anthropicHint: "在 platform.claude.com 创建，费用直接付给 Anthropic。",
    model: "模型",
    elevenlabsHint: "在 elevenlabs.io 创建，费用直接付给 ElevenLabs。",
    talk: "LLM（大模型）",
    talkHint: "用来对话、翻译字幕、做卡片，并在每通电话和会议后给你写一条记录。",
    hear: "语音转文字",
    hearHint: "听懂来电者和会议，生成字幕。",
    speak: "文字转语音",
    speakHint: "来电者听到的声音。每个声音都会用来电者的语言说话。",
    provider: "服务商",
    openaiVoiceHint: "OpenAI 没有说明各声音的特色，推荐 Marin 和 Cedar。它的模型是自己把文字读出来，偶尔会改动个别字词。",
    openaiHint: "在 platform.openai.com 创建，费用直接付给 OpenAI。",
    key: "API key",
    sameKey: "使用上面的 {provider} key。",
    nextoffyVoiceHint: "第一组最便宜。价格见 {link}。",
    posterKeyHint: "AI 海报由 ElevenLabs 绘制，所以需要它的 key。",
    voice: "声音",
    voiceHint: "ElevenLabs 的默认声音，所有套餐都能用。每个声音都会用来电者的语言说话。",
    voiceDefault: "默认：Sarah（女声，年轻，美式：成熟、让人安心、自信）",
    voicePrevious: "之前选择的声音",
    voicesAbout: "声音介绍（性别、年龄和口音）",
    genders: { female: "女声", male: "男声", neutral: "中性" },
    ages: { young: "年轻", middle_aged: "中年", old: "年长" },
    accents: { American: "美式", British: "英式", Australian: "澳式" },
    greeting: "开场白（可选）",
    greetingHint: "接起电话时说的话，可以用任何语言。留空时使用账户语言的默认开场白。",
    instructions: "指示（可选）",
    instructionsHint: "助理需要知道的、可以告诉来电者的关于你的事。它本来就会先问对方为什么打来，也知道怎么处理工作、朋友、家里、快递预约、推销和急事；你的指示和它不同时，以你的为准。",
    meetings: "我没到时替我参会",
    meetingsHint: "预定的会议开始 1 分钟后你还没到，它就替你进会：先说明自己是你的 AI 助理、会议会转成文字，之后只在被叫到时回答，会后给你发纪要。你一进会，它就让出位置。整场会议都会转写，费用算在「语音转文字」选的服务商那里。",
    cards: "按住球做卡片",
    cardsHint: "在会议里按住球说“准备卡片”，它就按你刚才说的内容（需要打开字幕）或你说的主题做卡片。先只有你看得到。按住时会场听不到你。",
    cardsWeb: "上网找资料和图片",
    cardsWebHint: "图片来自 Wikimedia Commons。资料来自 Claude 或 OpenAI 的网页搜索（每 1,000 次 10 美元，一组卡片最多 3 次）；使用 NextOffy 的模型时来自维基百科，所以查不到新闻。只搜索主题。",
    cardsPosters: "用 AI 画海报",
    cardsPostersHint: "用于故事和电影。需要 ElevenLabs Pro 或以上套餐，以及有图像权限的 key；每张图消耗 ElevenLabs 额度。",
    template: "用模板开始",
    templated: "模板已经放进「开场白」和「指示」里了（已有的开场白不变）。填好后点保存。",
    keep: "留空就保留现在的 key",
    none: "未设置",
    save: "保存",
    remove: "删除",
    saved: "已保存。",
    expired: "这个页面不是从 NextOffy 打开的，或已过期。请在 NextOffy 里重新打开 bot 的「服务商设置」。",
    failed: "NextOffy 没有确认是谁打开了这个页面（链接只能用一次，一分钟内有效）。请在 NextOffy 里重新打开「服务商设置」。",
    methodNotAllowed: "不支持此操作。",
    error: "出了点问题，请重试。",
  },
};
const extraLocales = JSON.parse(readFileSync(new URL("./settings-locales.json", import.meta.url), "utf8"));
/** NextOffy's voices, as Vultr's voice list describes them (December 2026). */
const modelVoices = JSON.parse(readFileSync(new URL("./model-voice-locales.json", import.meta.url), "utf8"));
const voiceLocales = JSON.parse(readFileSync(new URL("./voice-locales.json", import.meta.url), "utf8"));
for (const [locale, messages] of Object.entries(extraLocales)) {
  TEXT[locale] = { ...messages, intro: (name) => messages.intro.replace("{name}", name) };
}

/** A starting point for the owner's instructions. */
export const TEMPLATE = {
  en: `About me: I'm usually … (what callers may be told, e.g. "in meetings until 6 pm on weekdays").
Urgent means: … (e.g. a family emergency, a production outage).
For urgent calls, tell them: … (e.g. "Jay will see this within the hour").
Important people: … (names to treat as urgent, or to help a little more).
Never tell callers: … (things to keep private).`,
  zh: `关于我：我通常……（可以告诉来电者的，例如「工作日 6 点前都在开会」）。
什么算急事：……（例如家人急事、线上故障）。
急事时告诉对方：……（例如「他一小时内会看到」）。
重要的人：……（名字；他们的来电按急事处理，或多帮一点）。
不要告诉来电者：……（需要保密的事）。`,
};

/** A greeting to start from, in the page's language, with the owner's name. */
export function greetingTemplate(lang, name) {
  return defaultGreeting({ ownerName: name, language: lang });
}

const escape = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

const STYLE = `body{font:16px/1.5 -apple-system,system-ui,sans-serif;max-width:560px;margin:0 auto;padding:24px 16px;color:#1d1d1f}
h1{font-size:22px}label{display:block;font-weight:600;margin-top:18px}small{display:block;color:#6e6e73}
input,select,textarea{width:100%;box-sizing:border-box;font:inherit;padding:10px;border:1px solid #c7c7cc;border-radius:10px;margin-top:6px}
.row{display:flex;gap:8px;align-items:center}.row input{flex:1}.current{color:#6e6e73;font-size:14px}
button{font:inherit;padding:10px 16px;border-radius:10px;border:0;background:#5b5bd6;color:#fff;margin-top:20px}
button.link{background:none;color:#d70015;padding:4px;margin:0}.note{background:#eef6ee;padding:10px;border-radius:10px}.warning{background:#fff4e5}
.check{display:flex;gap:10px;align-items:center}.check input{width:auto;margin:0}.sub{margin-left:28px}
button.plain{background:#e8e8ed;color:#1d1d1f;margin-top:8px}details{margin-top:8px;font-size:14px}table{border-collapse:collapse}td{padding:4px 6px;vertical-align:top;border-top:1px solid #e5e5ea}
${AI_STYLE}`;

/** The voice picker: ElevenLabs' default voices by gender. */
function voiceField(t, current, lang) {
  const listed = current ? voiceById(current) : null;
  const previous = current && !listed;
  const character = (voice) => voiceLocales[voice.name]?.[lang] ?? voice.title;
  const describe = (voice) => `${voice.name} — ${t.genders[voice.gender]}, ${t.ages[voice.age]}, ${t.accents[voice.accent] ?? voice.accent}: ${character(voice)}`;
  // Voices made for conversation first.
  const order = (voice) => (voice.use === "conversational" ? 0 : 1);
  const groups = ["female", "male", "neutral"].map((gender) => {
    const voices = VOICES.filter((voice) => voice.gender === gender).sort((a, b) => order(a) - order(b));
    return `<optgroup label="${escape(t.genders[gender])}">${voices
      .map((voice) => `<option value="${voice.id}"${voice.id === current ? " selected" : ""}>${escape(describe(voice))}</option>`)
      .join("")}</optgroup>`;
  });
  const about = VOICES.map(
    (voice) => `<tr><td><b>${escape(voice.name)}</b></td><td>${escape(`${t.genders[voice.gender]}, ${t.ages[voice.age]}, ${t.accents[voice.accent] ?? voice.accent}`)}</td><td>${escape(voiceLocales[voice.name]?.[lang] ?? voice.description)}</td></tr>`,
  ).join("");
  return `<label for="voice">${escape(t.voice)}</label><small>${escape(t.voiceHint)}</small>
<select id="voice" name="voice"><option value=""${current ? "" : " selected"}>${escape(t.voiceDefault)}</option>${groups.join("")}${previous ? `<option value="previous" selected>${escape(t.voicePrevious)}</option>` : ""}</select>
<details><summary>${escape(t.voicesAbout)}</summary><table>${about}</table></details>`;
}

/** Talk, hear and speak: a provider for each, then its models. The page has
 * no scripts: CSS shows the part of the provider that is ticked. */
function jobs(t, values, lang, listed, state) {
  const ai = { lang, bot: BOT, state };
  const cost = { lang, listed };
  const now = chosen(values);
  const voices = (provider) => {
    if (provider === "elevenlabs") return voiceField(t, values.voice, lang);
    const { field, groups } = SPEAK[provider];
    const current = pick(SPEAK[provider], values);
    const hint = t[`${provider}VoiceHint`];
    if (provider === "openai") return selectField(field, t.voice, SPEAK.openai.models.map((id) => optionOf(id, nameOf(id.split("/")[1]), current)).join(""), hint);
    return selectField(field, t.voice, stillListed(Object.keys(groups), current.split("/")[0], listed).map((model) => `<optgroup label="${escape(priced(nameOf(model), model, lang, listed))}">${groups[model]
      .map((voice) => optionOf(`${model}/${voice}`, `${nameOf(voice)} — ${modelVoices[`${model}/${voice}`][lang]}`, current)).join("")}</optgroup>`).join(""), hint);
  };
  return [
    jobPart(t, { ai, job: "talk", list: TALK, current: now.talk, values, part: (provider) => modelPart(t, TALK[provider], values, cost), prices: pricesPart(TALK, (provider) => TALK[provider].models, cost) }),
    jobPart(t, { ai, job: "hear", list: HEAR, current: now.hear, values, above: ["talk"], prices: pricesPart(HEAR, (provider) => [HEAR[provider].model], cost) }),
    jobPart(t, { ai, job: "speak", list: SPEAK, current: now.speak, values, above: ["talk", "hear"], part: voices, prices: pricesPart(SPEAK, (provider) => Object.keys(SPEAK[provider].groups), cost) }),
  ].join("\n");
}

/** The settings page (or a message page when `message` alone is given). `done`: saved, and where NextOffy is. */
export function renderPage({ lang = "en", session, csrf, values = {}, listed, state, first, welcome, done, notice, warning, message }) {
  const t = TEXT[lang];
  const head = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(t.title)}</title><style>${STYLE}</style></head><body><h1>${escape(t.title)}</h1>`;
  if (message) return `${head}<p>${escape(message)}</p></body></html>`;
  if (first) return `${head}${firstPage({ lang, bot: BOT, ownPath: OWN_PATH })}</body></html>`;
  const text = (field, label, hint, max, { rows = 3, placeholder = "" } = {}) => `<label for="${field}">${escape(label)}</label><small>${escape(hint)}</small>
<textarea id="${field}" name="${field}" rows="${rows}" maxlength="${max}" placeholder="${escape(placeholder).replace(/\n/g, "&#10;")}">${escape(values[field] ?? "")}</textarea>`;
  return `${head}<p>${escape(t.intro(session.name))}</p><p>${escape(t.how)}</p>${welcome ? welcomePart({ lang, bot: BOT }) : ""}${done ? donePart({ lang, bot: BOT, saved: t.saved, nextoffyUrl: done }) : ""}${notice ? `<p class="note">${escape(notice)}</p>` : ""}${warning ? `<p class="note warning">${escape(warning)}</p>` : ""}
<form method="post" action="${PATH}"><input type="hidden" name="csrf" value="${escape(csrf)}">
${jobs(t, values, lang, listed, state)}
${text("greeting", t.greeting, t.greetingHint, MAX_GREETING, { placeholder: greetingTemplate(lang, session.name) })}
${text("instructions", t.instructions, t.instructionsHint, MAX_INSTRUCTIONS, { rows: 7, placeholder: TEMPLATE[lang] ?? t.templateText })}
<input type="hidden" name="meetings_shown" value="1"><label class="check"><input type="checkbox" name="meetings" value="on"${values.meetings === "off" ? "" : " checked"}>${escape(t.meetings)}</label><small>${escape(t.meetingsHint)}</small>
${CARD_BOXES.map(([field, name]) => `<label class="check${field === "cards" ? "" : " sub"}"><input type="checkbox" name="${field}" value="on"${values[field] === "off" ? "" : " checked"}>${escape(t[name])}</label><small${field === "cards" ? "" : ' class="sub"'}>${escape(t[`${name}Hint`])}</small>`).join("\n")}
<div class="no-elevenlabs sub">${keyField(t, { name: "elevenlabs_key", field: "elevenlabs_key", label: `ElevenLabs ${t.key}`, hint: `${t.posterKeyHint} ${t.elevenlabsHint}`, saved: values.elevenlabs_key })}</div>
<button class="plain" name="template" value="1" type="submit">${escape(t.template)}</button>
<button name="save" value="1" type="submit">${escape(t.save)}</button></form></body></html>`;
}

/** What a submitted form changes: new keys, the model and voice, a removal. */
export function changesFrom(form) {
  const changes = {};
  const removal = form.get("remove");
  if (removal && FIELDS[removal]?.secret) {
    changes[removal] = null;
    return changes;
  }
  Object.assign(changes, keysFrom(form, ["talk", "hear", "speak"]));
  for (const [field, list] of [["talk_provider", TALK], ["hear_provider", HEAR], ["speak_provider", SPEAK]]) {
    const provider = form.get(field);
    if (offeredOf(list).includes(provider)) changes[field] = provider;
    for (const { field: choice, models } of Object.values(list)) if (choice !== "voice" && models?.includes(form.get(choice))) changes[choice] = form.get(choice);
  }
  if (form.has("voice")) {
    // An older unlisted voice remains unchanged until the owner chooses a voice.
    const choice = form.get("voice");
    if (choice === "") changes.voice = null;
    else if (voiceById(choice)) changes.voice = choice;
  }
  // An unticked box is not sent: `meetings_shown` says it was there.
  if (form.has("meetings_shown")) {
    for (const field of ["meetings", ...CARD_BOXES.map(([name]) => name)]) changes[field] = form.get(field) ? null : "off";
  }
  for (const [field, max] of [["greeting", MAX_GREETING], ["instructions", MAX_INSTRUCTIONS]]) {
    if (form.has(field)) changes[field] = form.get(field).trim().slice(0, max) || null;
  }
  return changes;
}

async function readForm(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_FORM_BYTES) throw new Error("form too large");
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}

/** The settings routes; returns false for a request that is not one. */
export function settingsHandler({ store, appId, secret, nextoffyUrl, fetch = globalThis.fetch, now = () => Date.now(), log = () => {}, saved, prices = priceReader(), balance = async () => null }) {
  const key = sessionKey(secret);
  /** Whether NextOffy AI works for them; with a key of theirs it is not asked. */
  const stateFor = (session, values) => (values.nextoffy_key ? null : balance(session.installation));
  return async (request, response) => {
    const url = new URL(request.url ?? "/", "http://bot.local");
    if (url.pathname !== PATH) return false;
    let lang = language(request.headers["accept-language"]);
    const send = (status, html, extra = {}) => {
      response.writeHead(status, { ...SECURITY_HEADERS, "content-type": "text/html; charset=utf-8", ...extra });
      response.end(html);
    };
    const nowSeconds = Math.floor(now() / 1000);
    try {
      if (request.method === "GET" && url.searchParams.has("nextoffy_code")) {
        let visitor;
        try {
          visitor = await redeemCode({ code: url.searchParams.get("nextoffy_code"), nextoffyUrl, appId, secret, fetch });
        } catch (error) {
          log(`settings: the code was not redeemed: ${error.message}`);
          send(403, renderPage({ lang, message: TEXT[lang].failed }));
          return true;
        }
        const cookie = signSession(key, { installation: visitor.installation, user: visitor.user.id, name: visitor.user.name, language: visitor.user.language }, nowSeconds);
        log(`settings: opened for installation ${visitor.installation}`);
        // On to the plain page: the code leaves the address bar and history.
        response.writeHead(303, {
          ...SECURITY_HEADERS,
          location: PATH,
          "set-cookie": `${COOKIE}=${cookie}; Path=${PATH}; Max-Age=${SESSION_SECONDS}; HttpOnly; Secure; SameSite=Lax`,
        });
        response.end();
        return true;
      }
      const session = readSession(key, cookieValue(request.headers.cookie), nowSeconds);
      if (!session) {
        send(401, renderPage({ lang, message: TEXT[lang].expired }));
        return true;
      }
      if (session.language) lang = language(session.language);
      if (request.method === "POST") {
        const form = await readForm(request);
        if (!same(form.get("csrf") ?? "", csrfToken(key, session))) {
          send(403, renderPage({ lang, message: TEXT[lang].expired }));
          return true;
        }
        if (form.get("template")) {
          // Show the template in the box without saving anything: the owner
          // fills it in and saves. What they typed elsewhere stays on the page
          // (keys excepted: those are never sent back).
          const typed = Object.fromEntries(Object.entries(changesFrom(form)).filter(([field]) => !FIELDS[field].secret));
          const values = { ...(await store.get(session.installation)), ...typed, instructions: TEMPLATE[lang] ?? extraLocales[lang]?.templateText ?? TEMPLATE.en };
          if (!values.greeting) values.greeting = greetingTemplate(lang, session.name);
          send(200, renderPage({ lang, session, csrf: csrfToken(key, session), listed: await prices(), values, state: await stateFor(session, values), notice: TEXT[lang].templated }));
          return true;
        }
        const values = await store.update(session.installation, { ...changesFrom(form), language: lang });
        log(`settings: saved for installation ${session.installation}`);
        saved?.(session.installation, values, session.name);
        const state = await stateFor(session, values);
        const { saved: done } = TEXT[lang];
        const note = missingKeys(values).length ? { warning: savedText(lang, missingKeys(values)) }
          : balanceUsed(values) && state && state !== "ready" ? { warning: `${done} ${stateText(lang, state, BOT).title}` } : form.get("remove") ? { notice: done } : { done: nextoffyUrl };
        send(200, renderPage({ lang, session, csrf: csrfToken(key, session), listed: await prices(), values, state, ...note }));
        return true;
      }
      if (request.method !== "GET") {
        send(405, renderPage({ lang, message: TEXT[lang].methodNotAllowed }), { allow: "GET, POST" });
        return true;
      }
      const values = await store.get(session.installation);
      const [state, listed] = await Promise.all([stateFor(session, values), prices()]);
      const own = url.searchParams.has("own");
      const first = !own && firstTime(values, state);
      // They came for a key of their own: OpenAI's serves every job.
      const shown = own && firstTime(values, state) ? { ...OWN_START, ...values } : values;
      send(200, renderPage({ lang, session, csrf: csrfToken(key, session), listed, values: shown, state, first, welcome: !own && newcomer(values, state) }));
    } catch (error) {
      log(`settings: ${error.message}`);
      send(500, renderPage({ lang, message: TEXT[lang].error }));
    }
    return true;
  };
}

// The part of a bot's settings page where owners choose their models: an LLM,
// speech to text, text to speech, each with a provider and its key. The pages have no scripts: CSS shows what belongs to the provider
// that is ticked.

import { PROVIDERS, TALK, offeredOf, pick } from "./chat.mjs";
import { FIRST } from "./first.mjs";
import { connectLink, pageText, stateText } from "./setup.mjs";
import { comparison, priced, stillListed, tokensHint } from "./prices.mjs";

const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

/** `••••abcd`: enough to recognise a key, never the key. */
export function mask(value) {
  const text = String(value ?? "");
  if (!text) return "";
  return `••••${text.length > 8 ? text.slice(-4) : ""}`;
}

/** Where owners make a NextOffy key. */
const AI_PAGE = new URL("/ai", process.env.MY_SITE_URL || "https://my.nextoffy.com");
export const AI_LINK = `<a href="${escape(AI_PAGE.href)}" target="_blank" rel="noopener">${escape(AI_PAGE.host)} → AI</a>`;

/** Models' names as their makers write them; others are shown as they are. */
const NAMES = {
  "glm-5.3-flash": "GLM 5.3 Flash", "deepseek-v4.1-flash": "DeepSeek V4.1 Flash",
  "gpt-6.1-terra": "GPT-6.1 Terra", "gpt-6-luna": "GPT-6 Luna", "gpt-6.2-sol": "GPT-6.2 Sol",
  "claude-haiku-5-5": "Claude Haiku 5.5", "claude-sonnet-5-5": "Claude Sonnet 5.5", "claude-opus-5-5": "Claude Opus 5.5",
  "qwen3-asr": "Qwen3-ASR", "nemotron-3.5-asr": "Nemotron 3.5 ASR", "gpt-transcribe": "GPT Transcribe", scribe_v2: "Scribe v2",
  "ming-3-tts": "Ming 3.0 TTS", "qwen3-tts": "Qwen3-TTS", "moss-tts-1.5": "MOSS-TTS 1.5", "gpt-realtime-2.1-mini": "GPT Realtime 2.1 mini",
  eleven_flash_v2_5: "Eleven Flash v2.5",
};
export const nameOf = (id) => NAMES[id] ?? id.split("_").map((word) => word[0].toUpperCase() + word.slice(1)).join(" ");

export const optionOf = (value, name, current) => `<option value="${escape(value)}"${value === current ? " selected" : ""}>${escape(name)}</option>`;
export const selectField = (field, label, options, hint = "") => `<label for="${field}">${escape(label)}</label>${hint ? `<small>${escape(hint).replace("{link}", AI_LINK)}</small>` : ""}<select id="${field}" name="${field}">${options}</select>`;

/** The chat models of a provider to choose from, with their prices. */
export function modelPart(t, one, values, { lang, listed } = {}) {
  const current = pick(one, values);
  const models = one === TALK.nextoffy ? stillListed(one.models, current, listed) : one.models;
  return selectField(one.field, t.model, models.map((id) => optionOf(id, priced(nameOf(id), id, lang, listed), current)).join(""), tokensHint(lang));
}

/** The prices of every provider's models for a job: `modelsOf(provider)` names them. */
export const pricesPart = (list, modelsOf, { lang, listed } = {}) => comparison(
  offeredOf(list).flatMap((provider) => (provider === "nextoffy" ? stillListed(modelsOf(provider), null, listed) : modelsOf(provider)).map((id) => ({ provider: PROVIDERS[provider].name, name: nameOf(id), id }))),
  lang, listed,
);

/** A key: what is saved shows as its last four characters and can be removed. */
export function keyField(t, { name, field, label, hint, saved }) {
  return `<label for="${name}">${escape(label)}</label><small>${escape(hint).replace("{link}", AI_LINK)}</small>
<div class="row"><input id="${name}" name="${name}" type="password" autocomplete="off" placeholder="${escape(saved ? t.keep : t.none)}">
${saved ? `<span class="current">${escape(mask(saved))}</span><button class="link" name="remove" value="${field}" type="submit">${escape(t.remove)}</button>` : ""}</div>`;
}

/** NextOffy AI without a key: whether it is set up, and the way there. */
function nextoffyPart({ lang, bot, state }) {
  const t = pageText(lang, bot);
  const link = (to, label) => `<a href="${escape(to)}">${escape(label)}</a>`;
  if (state === "ready") return `<p class="ai-ready">✓ ${escape(t.ready)} ${link(AI_PAGE.href, t.manage)}</p>`;
  if (!state) return `<p>${escape(t.unknown)} ${link(connectLink(), stateText(lang, "not_connected", bot).label)}</p>`;
  const { title, body, label, link: to } = stateText(lang, state, bot);
  return `<div class="ai-state"><b>${escape(title)}</b><br>${escape(body)}<br><a class="button" href="${escape(to)}">${escape(label)}</a></div>`;
}

/** The whole page the first time: one button, and a way to the form for own keys (`ownPath`). */
export function firstPage({ lang, bot, ownPath }) {
  const t = pageText(lang, bot);
  return `<p>${escape(t.lead)}</p><p><a class="button" href="${escape(connectLink())}">${escape(t.use)}</a></p><small>${escape(t.after)}</small>
<p><a href="${escape(ownPath)}">${escape(t.own)}</a></p>`;
}

/** Above the form right after setting up: what is left to do. */
export const welcomePart = ({ lang, bot }) => `<p class="note">✓ ${escape(pageText(lang, bot).welcome)}</p>`;

/** Saved and working: what to say to it first, and the way back. */
export function donePart({ lang, bot, saved, nextoffyUrl }) {
  const [lead, ...say] = FIRST[bot][lang];
  return `<div class="note"><b>✓ ${escape(saved)}</b><br>${escape(lead)}<ul>${say.map((one) => `<li>“${escape(one)}”</li>`).join("")}</ul><a class="button" href="${escape(nextoffyUrl)}">${escape(pageText(lang, bot).back)}</a></div>`;
}

/**
 * One kind of model (talk, hear, speak): the providers, then for the ticked
 * one its key and what else there is to choose (`part`), and last the prices. A provider has one
 * key for everything, so where a job `above` uses it already, the page says
 * so instead of asking again. NextOffy asks for no key (`ai`: `{lang, bot, state}`),
 * and shows one only to owners who had saved it.
 */
export function jobPart(t, { job, list, current, values, above = [], part = () => "", prices = "", ai = {} }) {
  const offered = offeredOf(list);
  const key = (provider) => {
    const { name, field } = PROVIDERS[provider];
    if (provider === "nextoffy" && !values[field]) return `<div class="key-${job}-${provider}">${nextoffyPart(ai)}</div>`;
    const own = `<div class="key-${job}-${provider}">${keyField(t, { name: `${job}_${field}`, field, label: `${name.replace(" (Claude)", "")} ${t.key}`, hint: provider === "nextoffy" ? pageText(ai.lang, ai.bot).saved : t[`${provider}Hint`], saved: values[field] })}</div>`;
    return above.length ? `${own}<p class="same-${job}-${provider}">${escape(t.sameKey.replace("{provider}", name))}</p>` : own;
  };
  return `<fieldset><legend>${escape(t[job])}</legend><small>${escape(t[`${job}Hint`])}</small>
<label>${escape(t.provider)}</label>
<div class="picks" role="radiogroup" aria-label="${escape(t.provider)}">${offered.map((provider) => `<label><input type="radio" name="${job}_provider" value="${provider}"${provider === current ? " checked" : ""}>${escape(PROVIDERS[provider].name)}</label>`).join("")}</div>
${offered.map((provider) => `<div class="of-${provider}">${job === "talk" ? part(provider) + key(provider) : key(provider) + part(provider)}</div>`).join("\n")}${prices}</fieldset>`;
}

/** The keys typed into a form: each provider's from the first job that uses it. */
export function keysFrom(form, jobs) {
  const keys = {};
  for (const [provider, { field }] of Object.entries(PROVIDERS)) {
    const names = [...jobs.filter((job) => form.get(`${job}_provider`) === provider).map((job) => `${job}_${field}`), field];
    const value = names.map((name) => (form.get(name) ?? "").trim()).find(Boolean);
    if (value) keys[field] = value.slice(0, 500);
  }
  return keys;
}

const ticked = (job, provider) => `form:has([name="${job}_provider"][value="${provider}"]:checked)`;
const twice = Object.keys(PROVIDERS).flatMap((provider) => [["hear", ["talk"]], ["speak", ["talk", "hear"]]].flatMap(([job, above]) => above.map((other) => [ticked(other, provider), `${job}-${provider}`])));

/** Without `:has()` everything shows. `.no-elevenlabs`: only while no job uses ElevenLabs. */
export const AI_STYLE = `fieldset{border:1px solid #d2d2d7;border-radius:14px;padding:4px 14px 16px;margin:20px 0 0;min-width:0}legend{font-weight:700;font-size:18px;padding:0 6px}
.picks{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px}.picks label{display:flex;gap:6px;align-items:center;margin:0;font-weight:400;border:1px solid #c7c7cc;border-radius:10px;padding:8px 12px}
.button{display:inline-block;padding:12px 18px;border-radius:10px;background:#5b5bd6;color:#fff;text-decoration:none;font-weight:600;margin-top:8px}.ai-state{background:#fff4e5;padding:12px;border-radius:10px;margin-top:14px}.ai-ready{color:#1a7f37}
.picks input{width:auto;margin:0}.picks label:has(:checked){border-color:#5b5bd6;background:#f0f0ff}a{color:#5b5bd6}[class^="same-"]{color:#6e6e73;margin:14px 0 0}
.prices{margin-top:14px;font-size:14px}.prices summary{cursor:pointer;color:#5b5bd6}.prices table{border-collapse:collapse;width:100%;margin:6px 0}.prices td{padding:6px 6px 6px 0;vertical-align:top;border-top:1px solid #e5e5ea}.prices td:last-child{text-align:right;white-space:nowrap;padding-right:0}
@supports selector(:has(*)){[class^="of-"],[class^="same-"]{display:none}
${Object.keys(PROVIDERS).map((provider) => `fieldset:has(input[value="${provider}"]:checked) .of-${provider}`).join(",")}{display:block}
${twice.map(([when, what]) => `${when} .key-${what}`).join(",")},form:has(input[value="elevenlabs"]:checked) .no-elevenlabs{display:none}
${twice.map(([when, what]) => `${when} .same-${what}`).join(",")}{display:block}}`;

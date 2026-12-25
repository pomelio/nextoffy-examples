// The bot's settings page at its provider (NextOffy's "Provider settings";
// docs/bot-platform.md in the NextOffy repository). The owner opens it
// from NextOffy with a one-time code:
//
//   GET /settings?nextoffy_code=…&installation=…
//
// This server redeems the code with NextOffy (the GraphQL mutation `redeemBotSettings`,
// the app id and secret) and learns the installation and who came (id and
// name). It then keeps a signed session cookie (30 minutes, this
// installation only) and sends the browser on to /settings, so the code
// leaves the address bar. The page sets the person's own keys and model;
// they are sealed on disk (settings-store.mjs) and never go back to the
// browser, only `••••last4`. Every form carries a CSRF token; every
// response forbids framing, caching and referrers.

import { appAuthorization, graphql } from "../bot-graphql/client.mjs";
import { createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";

import { FIELDS, MODELS, mask } from "./settings-store.mjs";

export const PATH = "/settings";
const COOKIE = "haiku_settings";
const SESSION_SECONDS = 30 * 60;
const MAX_FORM_BYTES = 16 * 1024;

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
  return createHmac("sha256", String(secret)).update("haiku-assistant settings session").digest();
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
    title: "Haiku Assistant settings",
    intro: (name) => `Signed in from NextOffy as ${name}. These settings are kept by Haiku Assistant's provider, encrypted, for this installation only. NextOffy never sees them.`,
    anthropic: "Anthropic API key",
    anthropicHint: "Required: the bot works with your own Claude key and does not answer without one.",
    model: "Model",
    stt: "Previously saved speech-to-text key (ElevenLabs)",
    sttHint: "Haiku understands typed questions only and no longer uses this key. You may remove it.",
    tts: "Previously saved text-to-speech key",
    ttsHint: "Haiku no longer uses this key. You may remove it.",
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

};
for (const [locale, messages] of Object.entries(JSON.parse(readFileSync(new URL("./settings-locales.json", import.meta.url), "utf8")))) {
  TEXT[locale] = { ...messages, intro: (name) => messages.intro.replace("{name}", name) };
}

export function language(acceptLanguage) {
  const requested = String(acceptLanguage ?? "").trim().toLowerCase();
  if (/^zh-(tw|hk|mo|hant)/.test(requested)) return "zh-TW";
  if (requested.startsWith("zh")) return "zh";
  if (requested.startsWith("ja")) return "ja";
  if (requested.startsWith("es")) return "es";
  return "en";
}

const escape = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

const STYLE = `body{font:16px/1.5 -apple-system,system-ui,sans-serif;max-width:560px;margin:0 auto;padding:24px 16px;color:#1d1d1f}
h1{font-size:22px}label{display:block;font-weight:600;margin-top:18px}small{display:block;color:#6e6e73}
input,select{width:100%;box-sizing:border-box;font:inherit;padding:10px;border:1px solid #c7c7cc;border-radius:10px;margin-top:6px}
.row{display:flex;gap:8px;align-items:center}.row input{flex:1}.current{color:#6e6e73;font-size:14px}
button{font:inherit;padding:10px 16px;border-radius:10px;border:0;background:#5b5bd6;color:#fff;margin-top:20px}
button.link{background:none;color:#d70015;padding:4px;margin:0}.note{background:#eef6ee;padding:10px;border-radius:10px}`;

/** The settings page (or a message page when `message` alone is given). */
export function renderPage({ lang = "en", session, csrf, values = {}, notice, message }) {
  const t = TEXT[lang];
  const head = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(t.title)}</title><style>${STYLE}</style></head><body><h1>${escape(t.title)}</h1>`;
  if (message) return `${head}<p>${escape(message)}</p></body></html>`;
  const secretField = (field, label, hint) => {
    const current = values[field];
    return `<label for="${field}">${escape(label)}</label><small>${escape(hint)}</small>
<div class="row"><input id="${field}" name="${field}" type="password" autocomplete="off" placeholder="${escape(current ? t.keep : t.none)}">
${current ? `<span class="current">${escape(mask(current))}</span><button class="link" name="remove" value="${field}" type="submit">${escape(t.remove)}</button>` : ""}</div>`;
  };
  // Keys Haiku no longer uses: shown only so they can be removed.
  const legacyField = (field, label, hint) => values[field]
    ? `<label>${escape(label)}</label><small>${escape(hint)}</small><span class="current">${escape(mask(values[field]))}</span> <button class="link" name="remove" value="${field}" type="submit">${escape(t.remove)}</button>`
    : "";
  const model = values.model && MODELS.includes(values.model) ? values.model : MODELS[0];
  return `${head}<p>${escape(t.intro(session.name))}</p>${notice ? `<p class="note">${escape(notice)}</p>` : ""}
<form method="post" action="${PATH}"><input type="hidden" name="csrf" value="${escape(csrf)}">
${secretField("anthropic_key", t.anthropic, t.anthropicHint)}
<label for="model">${escape(t.model)}</label><select id="model" name="model">${MODELS.map((name) => `<option${name === model ? " selected" : ""}>${escape(name)}</option>`).join("")}</select>
${legacyField("stt_key", t.stt, t.sttHint)}
${legacyField("tts_key", t.tts, t.ttsHint)}
<button name="save" value="1" type="submit">${escape(t.save)}</button></form></body></html>`;
}

/** What a submitted form changes: new keys, the model, or a removal. */
export function changesFrom(form) {
  const changes = {};
  const removal = form.get("remove");
  if (removal && FIELDS[removal]?.secret) {
    changes[removal] = null;
    return changes;
  }
  const value = (form.get("anthropic_key") ?? "").trim();
  if (value) changes.anthropic_key = value.slice(0, 500);
  const model = form.get("model");
  if (MODELS.includes(model)) changes.model = model;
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
export function settingsHandler({ store, appId, secret, nextoffyUrl, fetch = globalThis.fetch, now = () => Date.now(), log = () => {} }) {
  const key = sessionKey(secret);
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
        log(`settings: ${visitor.user.name} opened installation ${visitor.installation}`);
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
        const values = await store.update(session.installation, changesFrom(form));
        log(`settings: saved for installation ${session.installation}`);
        send(200, renderPage({ lang, session, csrf: csrfToken(key, session), values, notice: TEXT[lang].saved }));
        return true;
      }
      if (request.method !== "GET") {
        send(405, renderPage({ lang, message: TEXT[lang].methodNotAllowed }), { allow: "GET, POST" });
        return true;
      }
      const values = await store.get(session.installation);
      send(200, renderPage({ lang, session, csrf: csrfToken(key, session), values }));
    } catch (error) {
      log(`settings: ${error.message}`);
      send(500, renderPage({ lang, message: TEXT[lang].error }));
    }
    return true;
  };
}

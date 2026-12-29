// What the owner is told when the bot cannot do its job: cards beside the
// bot ball (`owner.notify`), in their language. Without them a missing key
// only showed in the provider's log, and calls rang on without a word.

import { readFileSync } from "node:fs";

import { PROVIDERS } from "../bot-ai/chat.mjs";
import { language as textLanguage } from "./lib.mjs";

const TEXT = JSON.parse(readFileSync(new URL("./problem-locales.json", import.meta.url), "utf8"));

const texts = (language) => TEXT[textLanguage(language)];
const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, name) => values[name] ?? "");

export { missingKeys } from "./engines.mjs";

/** NextOffy's own answers: an empty balance is topped up on my.nextoffy.com. */
const topUp = (service, status) => service === PROVIDERS.nextoffy.name && status === 402;

/** "I can't answer yet": it is in the bot ball without the keys. */
export function missingText(language, missing) {
  const t = texts(language);
  return fill(t.missing, { keys: missing.join(t.and) });
}

/** On the settings page, after saving with a key still missing. */
export function savedText(language, missing) {
  const t = texts(language);
  return fill(t.page, { keys: missing.join(t.and) });
}

/** A call came and the bot let it ring, for want of a key. */
export function missedText(language, missing, caller) {
  const t = texts(language);
  return `${fill(t.missed, { caller: caller || t.someone })} ${missingText(language, missing)}`;
}

/** NextOffy did not let the bot pick up. */
export function refusedText(language, caller) {
  const t = texts(language);
  return fill(t.refused, { caller: caller || t.someone });
}

/** A service failed. `status` is its HTTP answer, if it gave one. */
export function serviceText(language, { service, status }) {
  const t = texts(language);
  const why = topUp(service, status) ? t.topUp : status === 404 ? t.model : status === 401 || status === 403 ? t.key : status === 402 || status === 429 ? t.credit : t.other;
  return fill(why, { service, status: status ? ` (${status})` : "" });
}

/** In a meeting: `what` stopped ("captions", "translation" or "meeting"), and why. */
export function meetingProblem(language, what, { service, status, missing }) {
  const t = texts(language);
  const why = missing ? t.whyMissing : topUp(service, status) ? t.whyTopUp : status === 404 ? t.model : status === 401 || status === 403 ? t.whyKey : status === 402 || status === 429 ? t.whyCredit : t.whyOther;
  return `${t[what]} ${fill(why, { service, keys: missing?.join(t.and), status: status ? ` (${status})` : "" })}`;
}

/** Tells the owner, but not the same kind of thing again within ten minutes. */
export class Notices {
  constructor({ send, log = () => {}, now = Date.now, quietMs = 10 * 60_000 }) {
    Object.assign(this, { send, log, now, quietMs });
    this.told = new Map();
  }

  async tell(installation, kind, text) {
    const key = `${installation}:${kind}`;
    const last = this.told.get(key);
    if (last !== undefined && this.now() - last < this.quietMs) return false;
    this.told.set(key, this.now());
    try {
      await this.send(installation, text);
      this.log(`told the owner: ${kind}`);
      return true;
    } catch (error) {
      this.told.delete(key);
      this.log(`could not tell the owner (${kind}): ${error.message}`);
      return false;
    }
  }

  /** Something changed: say it again if it is still so. */
  forget(installation, kind) {
    this.told.delete(`${installation}:${kind}`);
  }
}

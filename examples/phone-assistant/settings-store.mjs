// What each installation's owner set on the bot's settings page (their own
// API keys, model, voice and instructions), kept by the provider, never by
// NextOffy. (Copied from the Haiku Assistant example.)
//
// One JSON file per installation in SETTINGS_DIR. Every value is sealed
// with AES-256-GCM under SETTINGS_KEY (32 bytes, base64) with its own
// random IV and the installation id and field name as additional data, so
// a value cannot be moved to another installation or field.

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** The fields a person may set, and which of them are secret. */
export const FIELDS = {
  // Who talks, hears and speaks: a provider for each (engines.mjs).
  talk_provider: { secret: false },
  hear_provider: { secret: false },
  speak_provider: { secret: false },
  nextoffy_key: { secret: true },
  nextoffy_model: { secret: false },
  nextoffy_voice: { secret: false },
  openai_key: { secret: true },
  openai_model: { secret: false },
  openai_voice: { secret: false },
  // Anthropic's key and model.
  anthropic_key: { secret: true },
  model: { secret: false },
  // ElevenLabs' key and voice.
  elevenlabs_key: { secret: true },
  voice: { secret: false },
  greeting: { secret: false },
  instructions: { secret: false },
  // "off": don't sit in on meetings for the owner.
  meetings: { secret: false },
  // "off": no cards when they hold the ball; nothing looked up; no AI posters.
  cards: { secret: false },
  cards_web: { secret: false },
  cards_posters: { secret: false },
  // The settings page's language when the owner last saved: the greeting's.
  language: { secret: false },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The 32-byte key from SETTINGS_KEY (base64); throws when it is missing or wrong. */
export function settingsKey(value) {
  const key = Buffer.from(String(value ?? ""), "base64");
  if (key.length !== 32) throw new Error("SETTINGS_KEY must be 32 bytes, base64 (openssl rand -base64 32)");
  return key;
}

/** Seal one value for an installation's field. */
export function seal(key, installation, field, value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`${installation}:${field}`));
  const data = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
  return { iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") };
}

/** Open a sealed value (throws when it was tampered with or moved). */
export function open(key, installation, field, sealed) {
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.iv, "base64"));
  decipher.setAAD(Buffer.from(`${installation}:${field}`));
  decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(sealed.data, "base64")), decipher.final()]).toString("utf8");
}

export { mask } from "../bot-ai/page.mjs";

/** The settings of every installation, on disk. */
export class SettingsStore {
  constructor({ dir, key }) {
    this.dir = dir;
    this.key = key;
    /** Opened settings by installation (the files change only through here). */
    this.cache = new Map();
  }

  path(installation) {
    if (!UUID.test(installation)) throw new Error("not an installation id");
    return join(this.dir, `${installation}.json`);
  }

  /** `{field: value}` for an installation (empty when nothing is set). */
  async get(installation) {
    if (this.cache.has(installation)) return this.cache.get(installation);
    let stored = {};
    try {
      stored = JSON.parse(await readFile(this.path(installation), "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    const values = {};
    for (const [field, sealed] of Object.entries(stored)) {
      if (FIELDS[field]) values[field] = open(this.key, installation, field, sealed);
    }
    this.cache.set(installation, values);
    return values;
  }

  /** The owner uninstalled the bot: delete everything they set, keys first. */
  async remove(installation) {
    await rm(this.path(installation), { force: true });
    this.cache.delete(installation);
  }

  /** Change fields: a string sets it, `null` removes it; others are kept. */
  async update(installation, changes) {
    const values = { ...(await this.get(installation)) };
    for (const [field, value] of Object.entries(changes)) {
      if (!FIELDS[field]) continue;
      if (value === null || value === "") delete values[field];
      else values[field] = String(value);
    }
    const path = this.path(installation);
    if (Object.keys(values).length === 0) {
      await rm(path, { force: true });
    } else {
      const sealed = Object.fromEntries(Object.entries(values).map(([field, value]) => [field, seal(this.key, installation, field, value)]));
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      const temporary = `${path}.${process.pid}.tmp`;
      await writeFile(temporary, JSON.stringify(sealed), { mode: 0o600 });
      await rename(temporary, path);
    }
    this.cache.set(installation, values);
    return values;
  }
}

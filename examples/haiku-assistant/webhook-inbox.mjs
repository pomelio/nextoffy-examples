import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

const PENDING_TTL = 30 * 60_000;
const RECEIPT_TTL = 7 * 24 * 60 * 60_000;
const MAX_PENDING = 2_000;
const WORKERS = 8;
const DEFERRED = ["message.posted", "copilot.asked"];

export function webhookInbox({ file, secret, handleEvent, onError }) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const key = hkdfSync("sha256", secret, "", "nextoffy-haiku-webhook-inbox", 32);
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      created INTEGER NOT NULL,
      payload BLOB
    ) STRICT;
  `);
  const remember = db.prepare("INSERT OR IGNORE INTO events VALUES (?, ?, ?)");
  const find = db.prepare("SELECT 1 FROM events WHERE id = ?");
  const queued = db.prepare("SELECT id, payload FROM events WHERE payload IS NOT NULL ORDER BY created");
  const count = db.prepare("SELECT count(*) AS total FROM events WHERE payload IS NOT NULL");
  const finish = db.prepare("UPDATE events SET payload = NULL WHERE id = ?");
  const expire = db.prepare("UPDATE events SET payload = NULL WHERE created < ? AND payload IS NOT NULL");
  const forget = db.prepare("DELETE FROM events WHERE created < ?");
  const running = new Set();
  let scheduled;

  function seal(id, event) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(Buffer.from(id));
    const body = Buffer.concat([cipher.update(JSON.stringify(event)), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), body]);
  }

  function unseal(id, payload) {
    const cipher = createDecipheriv("aes-256-gcm", key, payload.subarray(0, 12));
    cipher.setAAD(Buffer.from(id));
    cipher.setAuthTag(payload.subarray(12, 28));
    return JSON.parse(Buffer.concat([cipher.update(payload.subarray(28)), cipher.final()]));
  }

  function schedule() {
    scheduled ??= setImmediate(() => {
      scheduled = undefined;
      try {
        pump();
      } catch (error) {
        onError(error);
      }
    });
  }

  function pump() {
    expire.run(Date.now() - PENDING_TTL);
    forget.run(Date.now() - RECEIPT_TTL);
    for (const { id, payload } of queued.all()) {
      if (running.size >= WORKERS) break;
      if (running.has(id)) continue;
      running.add(id);
      void Promise.resolve().then(() => {
        const event = unseal(id, payload);
        // After dispatching a write, a lost response is ambiguous. Keep its receipt
        // and never repeat that command. Pure preparation can resume after restart.
        const markWrite = () => finish.run(id);
        if (event.type !== "message.posted") markWrite();
        return handleEvent(event, markWrite);
      }).catch(onError).finally(() => {
        finish.run(id);
        running.delete(id);
        schedule();
      }).catch(onError);
    }
  }

  async function accept(event) {
    const id = `${event.installation}:${event.id}`;
    if (find.get(id)) return;
    if (!DEFERRED.includes(event.type)) {
      // owner.captured must reach an in-flight question even when all workers are busy.
      remember.run(id, Date.now(), null);
      void Promise.resolve().then(() => handleEvent(event, () => {})).catch(onError);
      return;
    }
    if (count.get().total >= MAX_PENDING) throw new Error("webhook inbox is full");
    remember.run(id, Date.now(), seal(id, event));
    schedule();
  }

  schedule();
  const timer = setInterval(schedule, 60_000);
  timer.unref();
  return { accept };
}

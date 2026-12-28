// Which meetings to join for owners who haven't: NextOffy says when one is
// about to start (`meeting.starting`, minutes before), and the bot joins a
// minute after the start. Kept on disk, so a restart forgets nothing.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** The owner may still be on their way. */
export const GRACE_MS = 60_000;

export class MeetingPlan {
  /** `go({installation, meeting, title})` joins. */
  constructor({ dir, go, log = () => {}, graceMs = GRACE_MS }) {
    Object.assign(this, { dir, go, log, graceMs });
    this.file = join(dir, "meetings.json");
    this.items = new Map();
    this.timers = new Map();
    this.writing = Promise.resolve();
  }

  static key(installation, meeting) {
    return `${installation}:${meeting}`;
  }

  /** Read what was planned before a restart. */
  async load() {
    let kept = [];
    try {
      kept = JSON.parse(await readFile(this.file, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") this.log(`meeting plan: ${error.message}`);
    }
    for (const item of kept) {
      this.items.set(MeetingPlan.key(item.installation, item.meeting), item);
      this.arm(item);
    }
  }

  has(installation, meeting) {
    return this.items.has(MeetingPlan.key(installation, meeting));
  }

  /** A meeting starts soon (told again, with another time, when it moved). */
  add({ installation, meeting, title, starts_at, duration_minutes }) {
    const startsAt = Date.parse(starts_at);
    if (!Number.isFinite(startsAt)) return this.writing;
    const item = { installation, meeting, title: String(title ?? ""), startsAt, endsAt: startsAt + Math.max(5, Number(duration_minutes) || 30) * 60_000 };
    this.items.set(MeetingPlan.key(installation, meeting), item);
    this.arm(item);
    return this.save();
  }

  /** The owner came, or it is over. */
  remove(installation, meeting) {
    const key = MeetingPlan.key(installation, meeting);
    clearTimeout(this.timers.get(key));
    this.timers.delete(key);
    return this.items.delete(key) ? this.save() : this.writing;
  }

  /** The bot was uninstalled. */
  async forget(installation) {
    for (const item of [...this.items.values()]) if (item.installation === installation) await this.remove(installation, item.meeting);
  }

  arm(item) {
    const key = MeetingPlan.key(item.installation, item.meeting);
    clearTimeout(this.timers.get(key));
    const wait = item.startsAt + this.graceMs - Date.now();
    const timer = setTimeout(() => {
      this.timers.delete(key);
      if (Date.now() >= item.endsAt) {
        void this.remove(item.installation, item.meeting);
        return;
      }
      // Kept until its end: after a restart in the middle it comes back.
      const over = setTimeout(() => void this.remove(item.installation, item.meeting), item.endsAt - Date.now());
      over.unref();
      this.timers.set(key, over);
      Promise.resolve(this.go(item)).catch((error) => this.log(`joining a meeting failed: ${error.message}`));
    }, Math.min(Math.max(wait, 0), 2 ** 31 - 1));
    timer.unref();
    this.timers.set(key, timer);
  }

  save() {
    this.writing = this.writing.then(async () => {
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      await writeFile(`${this.file}.tmp`, JSON.stringify([...this.items.values()]), { mode: 0o600 });
      await rename(`${this.file}.tmp`, this.file);
    }).catch((error) => this.log(`meeting plan: ${error.message}`));
    return this.writing;
  }
}

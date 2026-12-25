// What was said in calls, to fix problems: one file a day, deleted within 30
// days as the greeting and the privacy policy say. Never in the process log,
// which the host keeps by size, not by age.

import { appendFile, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

const DAY = 86_400_000;
/** A day's file goes once its first line may be this old; with a sweep a day nothing gets older than 30 days. */
const KEEP_DAYS = 29;

export class CallLog {
  constructor({ dir }) {
    this.dir = join(dir, "calls");
    this.writing = Promise.resolve();
  }

  /** Add a line; resolves when it is written. */
  write(line, now = Date.now()) {
    const at = new Date(now).toISOString();
    const next = this.writing.then(async () => {
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      await appendFile(join(this.dir, `${at.slice(0, 10)}.log`), `${at.slice(11, 19)} ${line.replace(/\s+/g, " ")}\n`, { mode: 0o600 });
    });
    this.writing = next.catch(() => {});
    return next;
  }

  /** Delete the days that are due; how many. */
  async sweep(now = Date.now()) {
    const names = await readdir(this.dir).catch((error) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    const due = names.filter((name) => /^\d{4}-\d{2}-\d{2}\.log$/.test(name) && now - Date.parse(name.slice(0, 10)) >= KEEP_DAYS * DAY);
    for (const name of due) await rm(join(this.dir, name), { force: true });
    return due.length;
  }
}

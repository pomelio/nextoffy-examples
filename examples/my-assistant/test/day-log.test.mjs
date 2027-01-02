import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DayLog } from "../day-log.mjs";

const DAY = 86_400_000;

test("the log goes to one private file a day, a line each", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "day-log-")); t.after(() => rm(dir, { recursive: true, force: true }));
  const log = new DayLog({ dir });
  const now = Date.parse("2026-12-25T23:59:58Z");
  await Promise.all([log.write("one\ntwo", now), log.write("three", now + 1000), log.write("next day", now + 3000)]);
  assert.deepEqual((await readdir(log.dir)).sort(), ["2026-12-25.log", "2026-12-26.log"]);
  assert.equal(await readFile(join(log.dir, "2026-12-25.log"), "utf8"), "23:59:58 one two\n23:59:59 three\n");
  assert.equal((await stat(join(log.dir, "2026-12-25.log"))).mode & 0o777, 0o600);
});

test("with a sweep a day, no line gets older than 30 days", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "day-log-")); t.after(() => rm(dir, { recursive: true, force: true }));
  const log = new DayLog({ dir });
  assert.equal(await log.sweep(), 0, "nothing written yet");
  const written = Date.parse("2026-11-01T00:00:00Z");
  await log.write("first line of the day", written);
  await writeFile(join(log.dir, "other.txt"), "not ours");
  // The latest sweep that still keeps the file, then the next one a day later.
  assert.equal(await log.sweep(written + 29 * DAY - 1), 0);
  assert.equal(await log.sweep(written + 30 * DAY - 1), 1);
  assert.deepEqual(await readdir(log.dir), ["other.txt"]);
});

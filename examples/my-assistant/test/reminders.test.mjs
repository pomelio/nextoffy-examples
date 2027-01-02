// Reminders: counted from now, saved only after the owner confirms the card.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runAgent } from "../agent.mjs";
import { PendingCards } from "../cards.mjs";
import { inZone, instant, localTime, nowThere, validZone } from "../clock.mjs";
import {
  MissingPermission, carryOut, duration, offset, permissionCard, proposalCard, reminderTools, skippedCard, utcSecond,
} from "../reminders.mjs";
import { handlersOf, taskOf } from "./helpers.mjs";

const NOW = Date.parse("2026-12-27T04:20:30Z");
const OVEN = "019b5e00-0000-7000-8000-000000000001";
const WATER = "019b5e00-0001-7000-8000-000000000002";
const entry = (id, title, starts, more = {}) => ({ id, title, occurrence: starts.slice(0, 10), starts_local: starts, starts_at: `${starts.length === 16 ? `${starts}:00` : starts}Z`,
  time_zone: "UTC", location: "", notes: "", alerts: [0], repeat: null, completed: false, created_by_you: true, ...more });

/** A calendar that records what is saved. */
function calendar(items = []) {
  const calls = [];
  const command = async (name, params) => {
    if (name === "calendar.list") return { items };
    calls.push({ name, params });
    return {};
  };
  return { calls, command, tools: (allowed = true, zone = null) => {
    const group = reminderTools({ zone, command, allowed: async () => allowed, asked: NOW, now: () => NOW });
    return { ...group, group, handlers: handlersOf(group) };
  } };
}

test("times are counted to the second and never early", () => {
  assert.equal(offset({ hours: 1, minutes: 30 }), 5400);
  assert.equal(offset({ minutes: 1, seconds: 30 }), 90);
  for (const bad of [{}, { seconds: 9 }, { minutes: 0 }, { minutes: -1 }, { minutes: 1.5 }, { minutes: "5" }, { days: 366 }]) assert.throws(() => offset(bad));
  assert.equal(utcSecond(NOW, 30), "2026-12-27T04:21:00");
  assert.equal(utcSecond(NOW + 1, 30), "2026-12-27T04:21:01");
  assert.equal(utcSecond(NOW, 5 * 86_400), "2027-01-01T04:20:30");
});

test("up to 5 minutes run from the confirmation, longer ones from the question", async () => {
  const { calls, command, tools } = calendar();
  const { proposed, handlers } = tools();
  await handlers.propose_reminder({ title: "关闭烤箱", seconds: 30 });
  await handlers.propose_reminder({ title: "Eggs", minutes: 1, seconds: 30 });
  await handlers.propose_reminder({ title: "Tea", minutes: 6 });
  assert.match(proposalCard(proposed.slice(0, 1), "zh"), /30秒钟?后\n\n从你点按钮的那一刻开始计时/);
  assert.match(proposalCard(proposed.slice(1), "en"), /in 1 minute, 30 seconds[^]*in 6 minutes[^]*starts when you press/);
  assert.doesNotMatch(proposalCard(proposed.slice(2), "en"), /starts when you press/);
  // Confirmed 40 seconds after the question.
  assert.match(await carryOut({ changes: proposed, language: "en", command, cardId: "card", now: NOW + 40_000 }), /^# Reminder created/);
  assert.deepEqual(calls.map((call) => call.params.input.starts_local), ["2026-12-27T04:21:40", "2026-12-27T04:22:40", "2026-12-27T04:26:30"]);
});

test("the card names the time from now in the owner's language", () => {
  const oven = { kind: "create", title: "Turn off the *oven*", seconds: 600, starts: "x", repeat: null };
  const en = proposalCard([oven], "en");
  assert.match(en, /^# Create this reminder\?\n\n\*\*Turn off the \\\*oven\\\*\*\* · in 10 minutes\n\nNot saved yet/);
  const form = JSON.parse(/```form\n(.+)\n```/.exec(en)[1]);
  assert.deepEqual(form.actions.map((action) => action.id), ["confirm", "skip"]);
  assert.match(proposalCard([{ ...oven, title: "喝水", seconds: 86_400, repeat: 1 }], "zh"), /1天后 · 每天/);
  assert.match(proposalCard([{ ...oven, seconds: 90_000 }], "en"), /in 1 day, 1 hour/);
  assert.equal(duration(5400, "en"), "1 hour, 30 minutes");
  assert.match(proposalCard([{ ...oven, seconds: 183_600 }], "de"), /in 2 Tagen, 3 Stunden/);
  assert.match(proposalCard([{ ...oven, seconds: 183_600 }], "fr"), /dans 2\sjours, 3\sheures/);
  for (const language of ["en", "zh", "ja", "ko", "es", "fr", "de", "it"]) {
    for (const kind of ["create", "change", "cancel"]) assert.doesNotMatch(proposalCard([{ ...oven, kind }], language), /undefined|\{n\}/);
  }
});

test("the owner's two requests become one card each, without a second model call", async () => {
  for (const [question, input, starts] of [
    ["remind me to turn off the oven in 10 minutes", { title: "Turn off the oven", minutes: 10 }, "2026-12-27T04:30:30"],
    ["remind me my period coming in 5 days", { title: "Period coming", days: 5 }, "2027-01-01T04:20:30"],
  ]) {
    const { calls, command, tools } = calendar();
    const { proposed, group } = tools();
    let requests = 0;
    const client = { messages: { create: async () => {
      requests += 1;
      return { stop_reason: "tool_use", content: [{ type: "tool_use", id: "1", name: "propose_reminder", input }] };
    } } };
    const { answer } = await runAgent({ client, model: "test", task: taskOf(question), abilities: [group] });
    assert.equal(answer, null);
    assert.equal(requests, 1);
    assert.deepEqual(calls, []);
    const done = await carryOut({ changes: proposed, language: "en", command, cardId: "card", now: NOW });
    assert.match(done, /^# Reminder created/);
    assert.deepEqual(calls, [{ name: "calendar.save", params: { reply_to: "card",
      input: { kind: "reminder", title: input.title, starts_local: starts, time_zone: "UTC" } } }]);
  }
});

test("a wrong tool input goes back to the model, and a missing permission stops it", async () => {
  const { tools } = calendar();
  let round = 0;
  const client = { messages: { create: async ({ messages }) => {
    if (round++ === 0) return { stop_reason: "tool_use", content: [{ type: "tool_use", id: "1", name: "propose_reminder", input: { title: "x" } }] };
    assert.equal(messages.at(-1).content[0].is_error, true);
    return { stop_reason: "end_turn", content: [{ type: "text", text: "# How long from now?" }] };
  } } };
  const asked = tools();
  assert.equal((await runAgent({ client, model: "test", task: taskOf("remind me"), abilities: [asked.group] })).answer, "# How long from now?");
  assert.equal(asked.proposed.length, 0);
  const use = { messages: { create: async () => ({ stop_reason: "tool_use",
    content: [{ type: "tool_use", id: "1", name: "propose_reminder", input: { title: "x", minutes: 5 } }] }) } };
  await assert.rejects(runAgent({ client: use, model: "test", task: taskOf("q"), abilities: [tools(false).group] }), MissingPermission);
});

test("only its own coming reminders can be listed, moved and canceled", async () => {
  const items = [
    entry(OVEN, "Oven", "2026-12-27T04:30:00"),
    entry(WATER, "Water", "2026-12-28T04:30:15", { repeat: { frequency: "daily", interval: 1 }, notes: "a glass" }),
    entry(WATER, "Water", "2026-12-29T04:30", { repeat: { frequency: "daily", interval: 1 } }),
    entry(randomUUID(), "The owner's", "2026-12-28T04:30", { created_by_you: false }),
    entry(randomUUID(), "Over", "2026-12-27T04:00"),
    entry(randomUUID(), "Done", "2026-12-28T04:00", { completed: true }),
  ];
  const { calls, command, tools } = calendar(items);
  const { proposed, handlers } = tools();
  const { data } = await handlers.list_reminders();
  assert.deepEqual(data.newest_first.map((item) => item.title), ["Water", "Oven"]);
  await assert.rejects(handlers.propose_reminder_cancel({ id: items[3].id }), /No such reminder/);
  await assert.rejects(handlers.propose_reminder_change({ id: OVEN }), /Nothing to change/);
  await handlers.propose_reminder_change({ id: OVEN, later_by_minutes: 5 });
  await assert.rejects(handlers.propose_reminder_cancel({ id: OVEN }), /already/);
  await handlers.propose_reminder_change({ id: WATER, title: "Tea" });
  assert.match(await carryOut({ changes: proposed, language: "en", command, cardId: "card", now: NOW }), /^# Reminder changed/);
  assert.equal(calls[0].params.input.starts_local, "2026-12-27T04:35:00");
  // Renaming keeps the time, the repeat and what the owner wrote.
  assert.deepEqual(calls[1].params, { id: WATER, occurrence: "2026-12-28", scope: "all", reply_to: "card", input: {
    kind: "reminder", title: "Tea", location: "", notes: "a glass", alerts: [0], starts_local: "2026-12-28T04:30:15", time_zone: "UTC",
    repeat: { frequency: "daily", interval: 1 } } });
  calls.length = 0;
  assert.match(await carryOut({ changes: [{ kind: "cancel", id: OVEN, title: "Oven" }], language: "zh", command, cardId: "card", now: NOW }), /^# 提醒已取消/);
  assert.deepEqual(calls, [{ name: "calendar.cancel", params: { id: OVEN, occurrence: "2026-12-27", scope: "all", reply_to: "card" } }]);
});

test("too late, gone, refused: the card says so and never claims it was saved", async () => {
  const create = { kind: "create", title: "Oven", seconds: 600, starts: "2026-12-27T04:30:30", repeat: null };
  const { calls, command } = calendar();
  const late = await carryOut({ changes: [create], language: "en", command, cardId: "card", now: NOW + 3_600_000 });
  assert.match(late, /^# Not everything was saved[^]*already passed/);
  assert.deepEqual(calls, []);
  assert.match(await carryOut({ changes: [{ kind: "cancel", id: OVEN, title: "Oven" }], language: "en", command, cardId: "card", now: NOW }), /no longer in your calendar/);
  const failing = (message) => async () => { throw new Error(message); };
  assert.match(await carryOut({ changes: [create], language: "en", command: failing("HTTP 500"), cardId: "card", now: NOW }), /could not be saved/);
  assert.equal(await carryOut({ changes: [create], language: "en", command: failing("scope_missing"), cardId: "card", now: NOW }), permissionCard("en"));
  assert.match(skippedCard("zh"), /^# 没有改动/);
});

test("proposals are sealed, answered once, survive a restart and expire", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "nextoffy-reminders-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const key = Buffer.alloc(32, 7), me = randomUUID(), card = randomUUID(), old = randomUUID();
  const store = new PendingCards({ dir, key });
  await store.sweep();
  await store.put(me, card, { changes: [{ title: "Period coming" }], language: "en" });
  const file = join(dir, "cards", me, `${card}.json`);
  assert.doesNotMatch(await readFile(file, "utf8"), /Period/);
  const restarted = new PendingCards({ dir, key });
  assert.equal(await restarted.take(randomUUID(), card), null);
  assert.equal((await restarted.take(me, card)).changes[0].title, "Period coming");
  assert.equal(await restarted.take(me, card), null);
  await store.put(me, card, { changes: [], language: "en" }, Date.now() - 86_400_000);
  assert.equal(await store.take(me, card), null);
  await store.put(me, old, { changes: [], language: "en" });
  await utimes(join(dir, "cards", me, `${old}.json`), new Date(0), new Date(0));
  await store.sweep();
  assert.deepEqual(await readdir(join(dir, "cards", me)), []);
  await assert.rejects(store.take("../x", card));
  await store.remove(me);
  assert.deepEqual(await readdir(join(dir, "cards")), []);
});

test("the owner's clock: summer time, times that come twice and times that do not come", () => {
  const sydney = "Australia/Sydney", newYork = "America/New_York";
  const at = (local, zone) => new Date(instant(local, zone)).toISOString().slice(0, 19);
  assert.equal(at("2027-01-01T08:00:00", sydney), "2026-12-31T21:00:00");
  assert.equal(at("2027-07-01T08:00:00", sydney), "2027-06-30T22:00:00");
  assert.equal(at("2027-03-14T02:30:00", newYork), "2027-03-14T07:30:00", "skipped: an hour later");
  assert.equal(at("2027-11-07T01:30:00", newYork), "2027-11-07T05:30:00", "twice: the first");
  assert.equal(at("2027-04-04T02:30:00", sydney), "2027-04-03T15:30:00", "twice: the first");
  assert.equal(localTime(NOW, sydney), "2026-12-27T15:20:30");
  assert.equal(validZone("Mars/Base"), null);
  assert.equal(validZone(undefined), null);
  assert.match(nowThere(Date.parse("2026-12-31T14:00:00Z"), sydney), /^Friday 2027-01-01, 01:00 \(Australia\/Sydney\)\. Coming days: Sat 2027-01-02,.*Fri 2027-01-08$/);
  const { items } = inZone({ items: [entry(OVEN, "Oven", "2026-12-27T20:00"), { all_day: true, starts_at: "x" }] }, sydney);
  assert.equal(items[0].owner_starts, "2026-12-28T07:00");
  assert.equal(items[1].owner_starts, undefined);
});

test("every day at 8:00 and 20:00: two reminders in the owner's zone", async () => {
  const { calls, command, tools } = calendar();
  const { proposed, handlers } = tools(true, "Australia/Sydney");
  // 15:20 there: 8:00 is over for today.
  await assert.rejects(handlers.propose_reminder({ title: "吃药", at: "2026-12-27T08:00", repeat_every_days: 1 }), /already past.*2026-12-27T15:20:30/);
  await handlers.propose_reminder({ title: "吃药", at: "2026-12-28T08:00", repeat_every_days: 1 });
  await handlers.propose_reminder({ title: "吃药", at: "2026-12-27T20:00", repeat_every_days: 1 });
  const shown = proposalCard(proposed, "zh");
  assert.match(shown, /12月28日周一 0?8:00 \(Sydney\) · 每天 · 到2027年12月27日为止（最多一年）/);
  assert.match(shown, /20:00 \(Sydney\)/);
  assert.doesNotMatch(shown, /计时/);
  // It survives being kept as JSON until the owner answers.
  const kept = JSON.parse(JSON.stringify(proposed));
  assert.match(await carryOut({ changes: kept, language: "zh", command, cardId: "card", now: NOW }), /^# 提醒已创建/);
  assert.deepEqual(calls.map((call) => call.params.input), [["2026-12-28T08:00:00", "2027-12-27"], ["2026-12-27T20:00:00", "2027-12-26"]].map(([starts_local, until]) => ({
    kind: "reminder", title: "吃药", starts_local, time_zone: "Australia/Sydney", repeat: { frequency: "daily", interval: 1, until } })));
});

test("weekdays, months and wrong clock times", async () => {
  const { calls, command, tools } = calendar();
  const { proposed, handlers } = tools(true, "Australia/Sydney");
  // Sunday 27 December: the first weekday is Monday.
  await handlers.propose_reminder({ title: "Stand-up", at: "2026-12-27T19:00", repeat_weekdays: [5, 1, 3, 1] });
  await handlers.propose_reminder({ title: "Rent", at: "2027-01-15T09:00", repeat_every_months: 1 });
  assert.match(proposalCard(proposed, "en"), /Mon, Dec 28[^]*7:00\sPM \(Sydney\) · every Monday, Wednesday, and Friday[^]*every month/);
  for (const language of ["en", "zh", "ja", "ko", "es", "fr", "de", "it"]) assert.doesNotMatch(proposalCard(proposed, language), /undefined|\{n\}/);
  await carryOut({ changes: proposed, language: "en", command, cardId: "card", now: NOW });
  assert.deepEqual(calls.map((call) => [call.params.input.starts_local, call.params.input.repeat]), [
    ["2026-12-28T19:00:00", { frequency: "weekly", interval: 1, weekdays: [1, 3, 5], until: "2027-12-27" }], ["2027-01-15T09:00:00", { frequency: "monthly", interval: 1, until: "2028-01-14" }]]);
  for (const bad of [{ at: "2027-02-30T09:00" }, { at: "8:00" }, { at: "2027-01-02T09:00", minutes: 5 }, { at: "2028-02-01T09:00" }, { minutes: 5, repeat_weekdays: [1] },
    { at: "2027-01-02T09:00", repeat_weekdays: [0] }, { at: "2027-01-02T09:00", repeat_weekdays: [] }, { at: "2027-01-02T09:00", repeat_every_days: 1, repeat_every_months: 1 },
    { at: "2027-01-02T09:00", repeat_every_days: 0 }]) await assert.rejects(handlers.propose_reminder({ title: "x", ...bad }), undefined, JSON.stringify(bad));
  await assert.rejects(tools().handlers.propose_reminder({ title: "x", at: "2027-01-02T09:00" }), /time zone is not known/);
});

test("a repeated reminder keeps its zone when moved", async () => {
  const pills = entry(WATER, "Pills", "2026-12-28T08:00", { starts_at: "2026-12-27T21:00:00Z", time_zone: "Australia/Sydney", repeat: { frequency: "daily", interval: 1 } });
  const { calls, command, tools } = calendar([pills]);
  const later = tools(true, "Australia/Sydney");
  assert.equal((await later.handlers.list_reminders()).data.newest_first[0].at, "2026-12-28T08:00:00");
  await later.handlers.propose_reminder_change({ id: WATER, later_by_minutes: 30 });
  await carryOut({ changes: later.proposed, language: "en", command, cardId: "card", now: NOW });
  const moved = tools(true, "Australia/Sydney");
  await assert.rejects(moved.handlers.propose_reminder_change({ id: WATER, repeat_every_days: 2 }), /needs `at`/);
  await moved.handlers.propose_reminder_change({ id: WATER, at: "2026-12-28T09:15", repeat_weekdays: [1, 2] });
  await carryOut({ changes: moved.proposed, language: "en", command, cardId: "card", now: NOW });
  assert.deepEqual(calls.map(({ params: { input } }) => [input.starts_local, input.time_zone, input.repeat]), [
    ["2026-12-28T08:30:00", "Australia/Sydney", { frequency: "daily", interval: 1 }],
    ["2026-12-28T09:15:00", "Australia/Sydney", { frequency: "weekly", interval: 1, weekdays: [1, 2], until: "2027-12-27" }]]);
});

test("a repeated reminder ends on the day they say, and after a year at most", async () => {
  const pills = entry(WATER, "Pills", "2026-12-28T08:00", { starts_at: "2026-12-27T21:00:00Z", time_zone: "Australia/Sydney", repeat: { frequency: "daily", interval: 1, weekdays: [], until: null } });
  const oven = entry(OVEN, "Oven", "2026-12-29T08:00");
  const { calls, command, tools } = calendar([pills, oven]);
  const until = async (input) => {
    const { proposed, handlers } = tools(true, "Australia/Sydney");
    await handlers.propose_reminder({ title: "x", at: "2026-12-28T20:00", ...input });
    return proposed[0].repeat?.until;
  };
  assert.equal(await until({ repeat_every_days: 1, repeat_until: "2027-01-03" }), "2027-01-03");
  assert.equal(await until({ repeat_every_days: 1, repeat_until: "2030-01-01" }), "2027-12-27");
  assert.equal(await until({ repeat_every_months: 12 }), undefined);
  assert.equal(await until({ repeat_every_months: 12, repeat_until: "2030-01-01" }), "2030-01-01");
  assert.equal(await until({ at: undefined, minutes: 2, repeat_every_days: 1 }), "2027-12-26");
  for (const bad of [{ repeat_every_days: 1, repeat_until: "2026-12-27" }, { repeat_every_days: 1, repeat_until: "2027-02-30" }, { repeat_every_days: 1, repeat_until: "a week" }, { repeat_until: "2027-01-03" }]) await assert.rejects(until(bad), /repeat_until/, JSON.stringify(bad));
  // Only a new end for one that has none.
  const { proposed, handlers } = tools(true, "Australia/Sydney");
  await handlers.propose_reminder_change({ id: WATER, repeat_until: "2027-01-10" });
  await assert.rejects(handlers.propose_reminder_change({ id: OVEN, repeat_until: "2027-01-10" }), /does not repeat/);
  assert.match(proposalCard(proposed, "en"), /time unchanged · every day · until Jan 10, 2027\n/);
  await carryOut({ changes: proposed, language: "en", command, cardId: "card", now: NOW });
  assert.deepEqual([calls[0].params.input.starts_local, calls[0].params.input.repeat.until], ["2026-12-28T08:00", "2027-01-10"]);
});

test("a card proposed by the version before still works", async () => {
  const { calls, command } = calendar();
  const old = { kind: "create", title: "Water", seconds: 86_400, starts: "2026-12-28T04:20:30", repeat: 1 };
  assert.match(await carryOut({ changes: [old], language: "en", command, cardId: "card", now: NOW }), /every day/);
  assert.deepEqual(calls[0].params.input, { kind: "reminder", title: "Water", starts_local: "2026-12-28T04:20:30", time_zone: "UTC", repeat: { frequency: "daily", interval: 1 } });
});

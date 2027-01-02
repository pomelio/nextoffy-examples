// The owner's own clock: NextOffy tells a bot its owner's IANA time zone
// (`botInstallation { profile { timeZone } }`), so "at 8 tomorrow" is a moment.

const DAY = 86_400_000;

/** The zone, or `null` when it is unknown here. */
export function validZone(zone) {
  if (typeof zone !== "string" || !zone) return null;
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return zone;
  } catch {
    return null;
  }
}

/** The wall time there: `YYYY-MM-DDTHH:MM:SS`. */
export function localTime(at, zone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en", {
    timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(at).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}

/** When a wall time is, in milliseconds. As NextOffy's calendar counts: a time
 * that comes twice is the first one, a skipped one moves on by the gap. */
export function instant(local, zone) {
  const wall = Date.parse(`${local}Z`);
  const ahead = (at) => Date.parse(`${localTime(at, zone)}Z`) - at;
  const [before, after] = [wall - ahead(wall - DAY), wall - ahead(wall + DAY)];
  const matching = [before, after].filter((at) => Date.parse(`${localTime(at, zone)}Z`) === wall);
  return matching.length ? Math.min(...matching) : before;
}

/** What the model is told about now: the date, the time and the coming days. */
export function nowThere(at, zone) {
  const local = localTime(at, zone);
  const noon = Date.parse(`${local.slice(0, 10)}T12:00:00Z`);
  const day = (offset, weekday = "short") =>
    `${new Intl.DateTimeFormat("en", { timeZone: "UTC", weekday }).format(noon + offset * DAY)} ${new Date(noon + offset * DAY).toISOString().slice(0, 10)}`;
  return `${day(0, "long")}, ${local.slice(11, 16)} (${zone}). Coming days: ${[1, 2, 3, 4, 5, 6, 7].map((offset) => day(offset)).join(", ")}`;
}

/** Calendar results with the owner's wall times beside the entries' own. */
export function inZone(result, zone) {
  if (!zone || !Array.isArray(result?.items)) return result;
  return { ...result, items: result.items.map((item) => item.all_day || !item.starts_at ? item : {
    ...item, owner_starts: localTime(Date.parse(item.starts_at), zone).slice(0, 16),
    ...(item.ends_at ? { owner_ends: localTime(Date.parse(item.ends_at), zone).slice(0, 16) } : {}),
  }) };
}

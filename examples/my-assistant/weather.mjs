// The weather, from Apple: the Maps Server API finds a place, the WeatherKit
// REST API tells its weather. Both take tokens signed with the developer's
// key; without one (`weatherService` is `null`) the bot has no weather tools.
//
// Apple gets the place and nothing about who asks.

import { createPrivateKey, sign } from "node:crypto";

import { localTime } from "./clock.mjs";
import { tool } from "./tool.mjs";

const WEATHER = "https://weatherkit.apple.com/api/v1/weather";
const MAPS = "https://maps-api.apple.com/v1";
/** Where Apple names its weather sources: every card with weather links there. */
const SOURCES = "https://weatherkit.apple.com/legal-attribution.html";
const MINUTE = 60_000;
const FRESH = 15 * MINUTE;
const KEPT = 500;
const MAX_DAYS = 7;
/** Countries that use Fahrenheit. */
const FAHRENHEIT = new Set(["US", "BS", "BZ", "KY", "PW", "FM", "MH", "LR"]);

/** Apple knows no such place. */
export class UnknownPlace extends Error {
  constructor(place) {
    super(`No place called ${JSON.stringify(place)} was found. Ask the owner which city and country they mean.`);
    this.place = place;
  }
}

/** The time zone at a place: the one of its country nearest by longitude
 * (Apple does not say, and days are counted in it); the owner's when it fits. */
export function zoneAt({ longitude, country }, owner, at = Date.now()) {
  let zones = [];
  try {
    zones = new Intl.Locale("und", { region: country }).getTimeZones?.() ?? [];
  } catch { /* an unknown country */ }
  const hours = (zone) => (Date.parse(`${localTime(at, zone)}Z`) - at) / 3_600_000;
  const away = (zone) => Math.abs(hours(zone) - longitude / 15);
  if (owner && zones.includes(owner) && away(owner) < 1.6) return owner;
  const best = zones.toSorted((a, b) => away(a) - away(b))[0];
  if (best) return best;
  const offset = Math.round(longitude / 15);
  return offset ? `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}` : "UTC";
}

const base64url = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");

/** A token Apple takes, signed with the developer's key. */
export function appleToken(key, header, claims) {
  const body = `${base64url({ alg: "ES256", ...header })}.${base64url(claims)}`;
  return `${body}.${sign("sha256", Buffer.from(body), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}

/** What `get_weather` asks, or `null` without a key. `settings`: the team,
 * the service and the key's id and PEM; Maps may have a key of its own. */
export function weatherService({ team, service, keyId, key, mapsKeyId = keyId, mapsKey = key }, { fetch = globalThis.fetch, now = Date.now } = {}) {
  if (!team || !service || !keyId || !key) return null;
  const weatherKey = createPrivateKey(key);
  const placeKey = createPrivateKey(mapsKey);
  const places = new Map();
  const reports = new Map();
  let maps = { token: null, until: 0 };

  const remember = (map, id, value) => {
    map.set(id, { value, at: now() });
    if (map.size > KEPT) map.delete(map.keys().next().value);
    return value;
  };
  const known = (map, id, age) => {
    const found = map.get(id);
    return found && now() - found.at < age ? found.value : null;
  };
  const claims = () => {
    const at = Math.floor(now() / 1000);
    return { iss: team, iat: at, exp: at + 1800 };
  };
  const read = async (url, token) => {
    const response = await fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000), redirect: "error" })
      .catch(() => { throw new Error("The weather service can't be reached right now."); });
    if (!response.ok) throw new Error(`The weather service can't answer right now (${response.status}).`);
    return response.json();
  };

  const mapsToken = async () => {
    if (now() >= maps.until) {
      const token = appleToken(placeKey, { kid: mapsKeyId, typ: "JWT" }, { ...claims(), scope: "server_api" });
      const answer = await read(`${MAPS}/token`, token);
      maps = { token: answer.accessToken, until: now() + Math.max(0, (answer.expiresInSeconds ?? 0) - 60) * 1000 };
    }
    return maps.token;
  };

  /** Where a place is: `{name, latitude, longitude, country}`. */
  async function find(place) {
    const wanted = place.trim().slice(0, 100);
    const id = wanted.toLowerCase();
    const before = known(places, id, 24 * 60 * MINUTE);
    if (before) return before;
    const { results } = await read(`${MAPS}/geocode?${new URLSearchParams({ q: wanted, lang: "en-US" })}`, await mapsToken());
    const [found] = results ?? [];
    if (!found?.coordinate) throw new UnknownPlace(wanted);
    return remember(places, id, {
      name: [...new Set([found.structuredAddress?.locality ?? found.name, found.structuredAddress?.administrativeArea, found.country])].filter(Boolean).join(", "),
      // A city's weather: about a kilometre is near enough, and shares the cache.
      latitude: Number(found.coordinate.latitude.toFixed(2)), longitude: Number(found.coordinate.longitude.toFixed(2)), country: found.countryCode ?? "",
    });
  }

  /** The weather there, as the model reads it. */
  async function report(place, { days = 1, zone: owner } = {}) {
    const where = await find(place);
    const zone = zoneAt(where, owner, now());
    const id = `${where.latitude},${where.longitude}`;
    const raw = known(reports, id, FRESH) ?? remember(reports, id, await read(`${WEATHER}/en/${where.latitude}/${where.longitude}?${new URLSearchParams({
      dataSets: "currentWeather,forecastDaily,forecastHourly", timezone: zone, ...(where.country ? { countryCode: where.country } : {}),
    })}`, appleToken(weatherKey, { kid: keyId, id: `${team}.${service}` }, { ...claims(), sub: service })));
    return describe(raw, where, zone, Math.min(MAX_DAYS, Math.max(1, Math.trunc(days) || 1)), now());
  }
  return { find, report };
}

/** Apple's answer in few words: local times, the place's units. */
function describe(raw, where, zone, days, now) {
  const fahrenheit = FAHRENHEIT.has(where.country);
  const degrees = (celsius) => typeof celsius === "number" ? `${Math.round(fahrenheit ? celsius * 1.8 + 32 : celsius)}°${fahrenheit ? "F" : "C"}` : undefined;
  const speed = (kmh) => typeof kmh === "number" ? (fahrenheit ? `${Math.round(kmh / 1.609)} mph` : `${Math.round(kmh)} km/h`) : undefined;
  const chance = (part) => typeof part === "number" ? `${Math.round(part * 100)}%` : undefined;
  // "MostlyCloudy" → "mostly cloudy"
  const words = (code) => code?.replace(/(?<=[a-z])(?=[A-Z])/g, " ").toLowerCase();
  const local = (at) => localTime(Date.parse(at), zone);
  const today = localTime(now, zone).slice(0, 10);
  const current = raw.currentWeather;
  const coming = (raw.forecastDaily?.days ?? []).filter((day) => local(day.forecastStart).slice(0, 10) >= today).slice(0, days);
  if (!current && !coming.length) throw new Error("There is no weather for this place right now.");
  return {
    place: where.name,
    local_time: localTime(now, zone).slice(0, 16),
    ...(current ? { now: { sky: words(current.conditionCode), temperature: degrees(current.temperature), feels_like: degrees(current.temperatureApparent), humidity: chance(current.humidity), wind: speed(current.windSpeed) } } : {}),
    next_hours: (raw.forecastHourly?.hours ?? []).filter((hour) => Date.parse(hour.forecastStart) > now).slice(0, 12).filter((_, at) => at % 2 === 0)
      .map((hour) => ({ at: local(hour.forecastStart).slice(11, 16), sky: words(hour.conditionCode), temperature: degrees(hour.temperature), chance_of_rain: chance(hour.precipitationChance) })),
    days: coming.map((day) => ({ date: local(day.forecastStart).slice(0, 10), sky: words(day.conditionCode), high: degrees(day.temperatureMax), low: degrees(day.temperatureMin), chance_of_rain: chance(day.precipitationChance) })),
  };
}

const guide = `For the weather call get_weather, with a place only if they name one. Begin with what they asked (rain? a coat?), then now, the day's high and low, the chance of rain and the next hours, in a short list. Use its units and say which city.
Without a place it is the weather in the owner's own city. When that is not known, ask them for it with ask_owner (the city of their time zone is a likely answer), then save it with save_home_city and get the weather. Save a city too when they say that they live in it, moved there, or want another one for the weather; a place they only ask about is not their city.`;

/** The weather tools; none without a key. `save` keeps the owner's city. */
export function weatherTools({ service, home = null, zone, save }) {
  let city = home;
  return {
    guide,
    tools: service ? [
      tool("get_weather", "The weather now, in the next hours and on the coming days (up to 7). Without place it is the owner's own city.", {
        place: { type: "string", description: "The city, only when the owner names one; with its country when it is not clear." },
        days: { type: "integer", minimum: 1, maximum: 7, description: "How many days, today included: 1 for today, 2 for tomorrow." },
      }, [], async ({ place, days }) => {
        const named = typeof place === "string" && place.trim() ? place : city;
        if (!named) throw new Error("The owner's city is not known. Ask them which city they are in with ask_owner.");
        return { data: await service.report(named, { days, zone }), attachment: `[Apple Weather](${SOURCES})` };
      }),
      tool("save_home_city", "Remember the owner's own city, for the weather from now on. Only a city they named as theirs.", {
        city: { type: "string", description: "The city as they said it, with its country when they gave it." },
      }, ["city"], async (input) => {
        const wanted = typeof input.city === "string" ? input.city.trim().slice(0, 100) : "";
        if (!wanted) throw new Error("A city is required.");
        const { name } = await service.find(wanted);
        await save(wanted);
        city = wanted;
        return { data: { saved: name } };
      }),
    ] : [],
  };
}

import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { test } from "node:test";
import { UnknownPlace, weatherService, weatherTools, zoneAt } from "../weather.mjs";
import { handlersOf } from "./helpers.mjs";

const pem = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" });
const SETTINGS = { team: "TEAM123456", service: "com.example.weather", keyId: "KEY1234567", key: pem };
const NOW = Date.parse("2027-01-02T01:30:00Z");
const place = (latitude, longitude, countryCode, locality, country) => ({ coordinate: { latitude, longitude }, countryCode, country, structuredAddress: { locality } });
const PLACES = { sydney: place(-33.8688, 151.2093, "AU", "Sydney", "Australia"), chicago: place(41.8781, -87.6298, "US", "Chicago", "United States") };
const FORECAST = {
  currentWeather: { conditionCode: "MostlyCloudy", temperature: 21.4, temperatureApparent: 20, humidity: 0.6, windSpeed: 16.09 },
  forecastDaily: { days: ["2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"].map((day, at) => ({ forecastStart: `${day}T13:00:00Z`, conditionCode: "Rain", temperatureMax: 25 + at, temperatureMin: 15, precipitationChance: 0.35 })) },
  forecastHourly: { hours: [1, 2, 3, 4].map((hour) => ({ forecastStart: `2027-01-02T0${hour}:00:00Z`, conditionCode: "Clear", temperature: 22, precipitationChance: 0.1 })) },
};

function apple(status = 200) {
  const requests = [];
  const fetch = async (address, { headers }) => {
    const url = new URL(address);
    requests.push({ url, token: headers.authorization.slice(7) });
    const json = url.pathname === "/v1/token" ? { accessToken: "maps", expiresInSeconds: 1800 }
      : url.pathname === "/v1/geocode" ? { results: [PLACES[url.searchParams.get("q").toLowerCase()]].filter(Boolean) }
      : FORECAST;
    return new Response(JSON.stringify(json), { status });
  };
  return { requests, service: weatherService(SETTINGS, { fetch, now: () => NOW }) };
}

test("no key, no weather tool", () => {
  assert.equal(weatherService({}), null);
  assert.deepEqual(weatherTools({ service: null }).tools, []);
});

test("a city's weather, in its time and units, asked of Apple once in 15 minutes", async () => {
  const { requests, service } = apple();
  const handlers = handlersOf(weatherTools({ service, home: "Sydney", zone: "Australia/Sydney" }));
  const { data, attachment } = await handlers.get_weather({ days: 2 });
  assert.match(attachment, /^\[Apple Weather\]\(https:/);
  assert.equal(data.place, "Sydney, Australia");
  assert.equal(data.local_time, "2027-01-02T12:30");
  assert.deepEqual(data.now, { sky: "mostly cloudy", temperature: "21°C", feels_like: "20°C", humidity: "60%", wind: "16 km/h" });
  assert.deepEqual(data.days.map(({ date, high }) => [date, high]), [["2027-01-02", "26°C"], ["2027-01-03", "27°C"]]);
  assert.deepEqual(data.next_hours.map(({ at }) => at), ["13:00", "15:00"]);
  const chicago = (await handlers.get_weather({ place: "Chicago" })).data;
  assert.equal(chicago.now.temperature, "71°F");
  assert.equal(chicago.now.wind, "10 mph");
  assert.equal(chicago.local_time, "2027-01-01T19:30");
  const before = requests.length;
  await handlers.get_weather({ days: 7 });
  assert.equal(requests.length, before);

  const [signed, , forecast] = requests;
  const parts = signed.token.split(".");
  assert.ok(verify("sha256", Buffer.from(parts.slice(0, 2).join(".")), { key: createPublicKey(pem), dsaEncoding: "ieee-p1363" }, Buffer.from(parts[2], "base64url")));
  const read = (token) => token.split(".").slice(0, 2).map((part) => JSON.parse(Buffer.from(part, "base64url")));
  assert.deepEqual(read(signed.token), [{ alg: "ES256", kid: "KEY1234567", typ: "JWT" }, { iss: "TEAM123456", iat: NOW / 1000, exp: NOW / 1000 + 1800, scope: "server_api" }]);
  assert.deepEqual(read(forecast.token), [{ alg: "ES256", kid: "KEY1234567", id: "TEAM123456.com.example.weather" }, { iss: "TEAM123456", iat: NOW / 1000, exp: NOW / 1000 + 1800, sub: "com.example.weather" }]);
  assert.equal(forecast.url.searchParams.get("timezone"), "Australia/Sydney");
});

test("the owner's own city is asked for, saved and used", async () => {
  const { requests, service } = apple();
  const saved = [];
  const handlers = handlersOf(weatherTools({ service, save: async (city) => saved.push(city) }));
  await assert.rejects(handlers.get_weather({}), /ask_owner/);
  assert.equal(requests.length, 0);
  await assert.rejects(handlers.save_home_city({ city: "Xyz" }), UnknownPlace);
  assert.deepEqual(saved, []);
  assert.deepEqual(await handlers.save_home_city({ city: " Sydney " }), { data: { saved: "Sydney, Australia" } });
  assert.deepEqual(saved, ["Sydney"]);
  assert.equal((await handlers.get_weather({})).data.place, "Sydney, Australia");
});

test("an unknown place, and Apple not answering", async () => {
  await assert.rejects(apple().service.report("Nowhere"), UnknownPlace);
  await assert.rejects(apple(503).service.report("Sydney"), /can't answer right now \(503\)/);
  assert.throws(() => weatherService({ ...SETTINGS, key: "not a key" }));
});

test("the zone at a place", () => {
  const at = (longitude, country, owner) => zoneAt({ longitude, country }, owner, NOW);
  assert.equal(at(139.7, "JP"), "Asia/Tokyo");
  assert.equal(at(116.4, "CN"), "Asia/Shanghai");
  assert.equal(at(151.2, "AU", "Australia/Sydney"), "Australia/Sydney");
  assert.notEqual(at(115.9, "AU", "Australia/Sydney"), "Australia/Sydney");
  assert.equal(at(30, ""), "Etc/GMT-2");
});

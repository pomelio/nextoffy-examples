// Register the Haiku Assistant on local development servers, then write
// its app ID and signing secret to the bot's git-ignored .env file.
// Needs the NextOffy and developer platform dev stacks, Playwright in the
// sibling next-offic checkout, and Chrome.
//
//   node scripts/register-local.mjs [owner e-mail]

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const { chromium } = await import(join(root, "../../../next-offic/web/node_modules/playwright/index.mjs"));

const NO = process.env.NEXTOFFY_WEB ?? "http://localhost:53173";
const DP = process.env.DEVELOPER_WEB ?? "http://localhost:54173";
for (const address of [NO, DP]) {
  if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(address).hostname)) {
    throw new Error("This helper requires local development servers");
  }
}
const OWNER = process.argv[2] ?? "ava@example.com";
const REVIEWER = process.env.REVIEWER ?? "admin@example.com";
const manifest = readFileSync(join(root, "manifest.json"), "utf8");
const name = JSON.parse(manifest).name;
const log = (...parts) => console.log(...parts);

const browser = await chromium.launch({ channel: "chrome" });
async function signedIn(email) {
  const context = await browser.newContext();
  const response = await context.request.post(`${NO}/auth/dev`, { data: { email }, headers: { origin: NO } });
  if (!response.ok()) throw new Error(`signing in ${email} on NextOffy: ${response.status()}`);
  const page = await context.newPage();
  await page.goto(DP);
  await page.getByRole("link", { name: "Sign in with NextOffy" }).click();
  await page.getByRole("link", { name: "Your bots" }).waitFor({ timeout: 15000 });
  return page;
}
const gql = async (page, base, query, variables = {}) => {
  const response = await page.context().request.post(`${base}/graphql`, { data: { query, variables }, headers: { origin: base } });
  const body = await response.json();
  if (body.errors) throw new Error(body.errors[0].message);
  return body.data;
};

// The developer: create (or update) the bot.
const dev = await signedIn(OWNER);
const { myApps } = await gql(dev, DP, "{ myApps { id name state latestState } }");
let app = myApps.find((found) => found.name === name);
if (app) {
  ({ saveApp: app } = await gql(dev, DP, "mutation($id: ID!, $m: String!) { saveApp(id: $id, manifest: $m) { id name state latestState syncError } }", { id: app.id, m: manifest }));
  log(`updated ${name} (${app.id})`);
} else {
  ({ createApp: app } = await gql(dev, DP, "mutation($m: String!) { createApp(manifest: $m) { id name state latestState syncError } }", { m: manifest }));
  log(`created ${name} (${app.id})`);
}
if (app.syncError) throw new Error(`NextOffy did not take it: ${app.syncError}`);
const { app: withSecret } = await gql(dev, DP, "query($id: ID!) { app(id: $id) { secret } }", { id: app.id });
const secret = JSON.parse(withSecret.secret).secret;

// Review: send it and approve it.
if (app.latestState === "draft" || app.latestState === "rejected") {
  await gql(dev, DP, "mutation($id: ID!) { submitApp(id: $id) { id } }", { id: app.id });
  const reviewer = await signedIn(REVIEWER);
  const { app: current } = await gql(reviewer, DP, "query($id: ID!) { app(id: $id) { latestVersion latestState } }", { id: app.id });
  await gql(reviewer, DP, "mutation($id: ID!, $v: Int!) { reviewApp(id: $id, version: $v, approve: true) { state } }", { id: app.id, v: current.latestVersion });
  log(`approved by ${REVIEWER}`);
}

// Install for the owner with the declared scopes.
const { botApps } = await gql(dev, NO, "{ botApps { id scopes } }");
const asked = botApps.find((bot) => bot.id === app.id)?.scopes;
if (!asked) throw new Error("NextOffy did not list the example bot");
const { myBots } = await gql(dev, NO, "{ myBots { id scopes app { id } } }");
const installed = myBots.find((bot) => bot.app.id === app.id);
let botId = installed?.id;
if (installed && !asked.every((scope) => installed.scopes.includes(scope))) {
  await gql(dev, NO, "mutation($b: ID!) { uninstallBot(botId: $b) }", { b: installed.id });
  log("installed again to grant the new scopes");
  botId = undefined;
}
if (!botId) {
  ({ installBot: { id: botId } } = await gql(dev, NO, "mutation($a: ID!) { installBot(appId: $a) { id } }", { a: app.id }));
  log(`installed for ${OWNER}`);
}
await gql(dev, NO, "mutation($b: ID!) { changeBot(botId: $b, paused: false) { id } }", { b: botId });

// Add or replace the credentials without printing them.
const envPath = join(root, ".env");
let env = readFileSync(envPath, "utf8");
for (const [name, value] of Object.entries({ BOT_APP_ID: app.id, BOT_SECRET: secret })) {
  const line = new RegExp(`^${name}=.*$`, "m");
  env = line.test(env) ? env.replace(line, () => `${name}=${value}`) : `${env.trimEnd()}
${name}=${value}
`;
}
writeFileSync(envPath, env);
log("wrote BOT_APP_ID and BOT_SECRET to .env");
await browser.close();

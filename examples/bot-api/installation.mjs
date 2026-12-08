const { BOT_APP_ID, BOT_SECRET, BOT_INSTALLATION_ID } = process.env;
if (!BOT_APP_ID || !BOT_SECRET || !BOT_INSTALLATION_ID) {
  throw new Error("Set BOT_APP_ID, BOT_SECRET, and BOT_INSTALLATION_ID");
}

const basic = Buffer.from(`${BOT_APP_ID}:${BOT_SECRET}`).toString("base64");
const tokenResponse = await fetch("https://nextoffy.com/bots/token", {
  method: "POST",
  headers: {
    Authorization: `Basic ${basic}`,
    "Content-Type": "application/json",
    Accept: "application/json",
  },
  body: JSON.stringify({ installation: BOT_INSTALLATION_ID }),
  redirect: "error",
});
if (!tokenResponse.ok) throw new Error(`Token exchange: HTTP ${tokenResponse.status}`);

const { access_token: token } = await tokenResponse.json();
if (!token) throw new Error("The token response did not include an access token");

const response = await fetch("https://nextoffy.com/bots/v1/installation", {
  headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  redirect: "error",
});
if (!response.ok) throw new Error(`Installation lookup: HTTP ${response.status}`);
console.log(await response.json());

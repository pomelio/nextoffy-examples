import { readFile } from "node:fs/promises";
import { botClient } from "./client.mjs";

const { BOT_APP_ID, BOT_SECRET, BOT_INSTALLATION_ID, BOT_PRIVATE_KEY_FILE, NEXTOFFY_URL } = process.env;
if (!BOT_INSTALLATION_ID) throw new Error("Set BOT_INSTALLATION_ID to an active installation");
const privateKey = BOT_PRIVATE_KEY_FILE ? await readFile(BOT_PRIVATE_KEY_FILE) : undefined;
const client = botClient({ appId: BOT_APP_ID, secret: BOT_SECRET, privateKey, origin: NEXTOFFY_URL });
const { botInstallation } = await client.query(BOT_INSTALLATION_ID, `query Installation {
  botInstallation { id owner appId version scopes state }
}`);
console.log(botInstallation);

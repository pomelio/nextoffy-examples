import { randomUUID } from "node:crypto";
import { initialize, rpc } from "./session.mjs";

const startsLocal = process.argv[2];
if (!startsLocal) throw new Error("Pass a future local date and time, such as 2027-01-04T09:30");

const args = {
  request_id: process.env.NEXTOFFY_REQUEST_ID ?? randomUUID(),
  input: {
    kind: "reminder",
    title: "MCP calendar test",
    starts_local: startsLocal,
    time_zone: process.env.NEXTOFFY_TIME_ZONE ?? "Australia/Sydney",
    alerts: [],
  },
};

// Keep this ID before the request in case its response is lost.
console.log(`request_id: ${args.request_id}`);
await initialize();
const created = await rpc("tools/call", {
  name: "save_calendar_entry",
  arguments: args,
});
if (created.isError) throw new Error(created.content[0]?.text ?? "Could not save");
const { item } = JSON.parse(created.content[0].text);
console.log(item.id, item.occurrence);

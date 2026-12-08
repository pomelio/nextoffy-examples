import { initialize, rpc } from "./session.mjs";

const [from, until] = process.argv.slice(2);
if (!from || !until) throw new Error("Pass the inclusive start and exclusive end dates as YYYY-MM-DD");

await initialize();
const { tools } = await rpc("tools/list");
if (!tools.some((tool) => tool.name === "list_calendar")) {
  throw new Error("Calendar is missing from the account or installation grant");
}
const result = await rpc("tools/call", {
  name: "list_calendar",
  arguments: { from, until, kinds: ["reminder"] },
});
if (result.isError) throw new Error(result.content[0]?.text ?? "Calendar tool failed");
console.log(JSON.parse(result.content[0].text));

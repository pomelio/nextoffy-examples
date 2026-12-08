const token = process.env.NEXTOFFY_MCP_TOKEN;
if (!token) throw new Error("An MCP bearer token is required");

const endpoint = "https://nextoffy.com/mcp";
let version;
let nextId = 0;

export async function rpc(method, params = {}, notification = false) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(version ? { "MCP-Protocol-Version": version } : {}),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      ...(notification ? {} : { id: ++nextId }),
      method,
      params,
    }),
  });
  if (!response.ok) throw new Error(`${method}: HTTP ${response.status}`);
  if (notification) return;
  const body = await response.json();
  if (body.error) throw new Error(body.error.message);
  return body.result;
}

export async function initialize() {
  const handshake = await rpc("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "nextoffy-calendar-example", version: "1.0.0" },
  });
  version = handshake.protocolVersion;
  await rpc("notifications/initialized", {}, true);
}

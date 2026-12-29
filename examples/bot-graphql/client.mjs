import { randomUUID, sign } from "node:crypto";

const EXCHANGE = `
  mutation ExchangeBotToken($installation: ID!) {
    exchangeBotToken(installation: $installation) { accessToken expiresAt }
  }
`;

// A pass for NextOffy's AI models (my.nextoffy.com → AI): ten minutes, for
// this app, installation and owner only.
const AI_PASS = `
  mutation CreateAiPass($installation: ID!) {
    createAiPass(installation: $installation) { pass expiresAt }
  }
`;

const COMMAND = `
  mutation RunBotCommand($command: BotCommandName!, $parameters: JSON!, $requestId: ID) {
    botCommand(command: $command, parameters: $parameters, requestId: $requestId)
  }
`;

export function appAuthorization(appId, secret) {
  return `Basic ${Buffer.from(`${appId}:${secret}`).toString("base64")}`;
}

export function signAssertion({ appId, installation, endpoint, privateKey }) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "EdDSA", typ: "JWT" });
  const payload = encode({
    iss: appId,
    sub: appId,
    aud: endpoint,
    installation,
    iat: now,
    exp: now + 60,
    jti: randomUUID(),
  });
  const input = `${header}.${payload}`;
  return `${input}.${sign(null, Buffer.from(input), privateKey).toString("base64url")}`;
}

export async function graphql(endpoint, authorization, query, variables = {}, fetch = globalThis.fetch) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { Authorization: authorization, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query, variables }),
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`GraphQL request: HTTP ${response.status}`);
  const body = await response.json();
  if (body.errors?.length) throw new Error(body.errors[0].message);
  return body.data;
}

export function botClient({ appId, secret, privateKey, origin = "https://nextoffy.com" }) {
  if (!appId || (!secret && !privateKey)) throw new Error("Set the Bot app ID and credentials");
  const endpoint = new URL("/graphql", origin).href;
  const authorization = (installation) =>
    privateKey
      ? `BotAssertion ${signAssertion({ appId, installation, endpoint, privateKey })}`
      : appAuthorization(appId, secret);

  /** Fetch something short-lived per installation, and again `early` ms before it ends. */
  function renewed(operation, field, value, early) {
    const kept = new Map();
    const asking = new Map();
    return async (installation, fresh = false) => {
      const existing = kept.get(installation);
      if (!fresh && existing && Date.parse(existing.expiresAt) > Date.now() + early) return existing[value];
      if (!asking.has(installation)) {
        const pending = graphql(endpoint, authorization(installation), operation, { installation })
          .then((data) => {
            kept.set(installation, data[field]);
            return data[field][value];
          })
          .finally(() => asking.delete(installation));
        asking.set(installation, pending);
      }
      return asking.get(installation);
    };
  }

  const accessToken = renewed(EXCHANGE, "exchangeBotToken", "accessToken", 30_000);
  const aiPass = renewed(AI_PASS, "createAiPass", "pass", 60_000);

  async function query(installation, operation, variables) {
    const token = await accessToken(installation);
    return graphql(endpoint, `Bearer ${token}`, operation, variables);
  }

  return {
    query,
    accessToken,
    aiPass,
    async command(command, { installation, request_id: requestId, ...parameters }) {
      const data = await query(installation, COMMAND, { command, parameters, requestId });
      return data.botCommand;
    },
  };
}

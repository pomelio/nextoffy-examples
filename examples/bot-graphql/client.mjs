import { randomUUID, sign } from "node:crypto";

const EXCHANGE = `
  mutation ExchangeBotToken($installation: ID!) {
    exchangeBotToken(installation: $installation) { accessToken expiresAt }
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
  const tokens = new Map();
  const exchanges = new Map();

  async function accessToken(installation) {
    const existing = tokens.get(installation);
    if (existing && Date.parse(existing.expiresAt) > Date.now() + 30_000) {
      return existing.accessToken;
    }
    if (!exchanges.has(installation)) {
      const auth = privateKey
        ? `BotAssertion ${signAssertion({ appId, installation, endpoint, privateKey })}`
        : appAuthorization(appId, secret);
      const pending = graphql(endpoint, auth, EXCHANGE, { installation })
        .then(({ exchangeBotToken }) => {
          tokens.set(installation, exchangeBotToken);
          return exchangeBotToken.accessToken;
        })
        .finally(() => exchanges.delete(installation));
      exchanges.set(installation, pending);
    }
    return exchanges.get(installation);
  }

  async function query(installation, operation, variables) {
    const token = await accessToken(installation);
    return graphql(endpoint, `Bearer ${token}`, operation, variables);
  }

  return {
    query,
    accessToken,
    async command(command, { installation, request_id: requestId, ...parameters }) {
      const data = await query(installation, COMMAND, { command, parameters, requestId });
      return data.botCommand;
    },
  };
}

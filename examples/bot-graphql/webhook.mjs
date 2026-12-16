import { createHmac, timingSafeEqual } from "node:crypto";
import { TextDecoder } from "node:util";

const MAX_BODY = 64 * 1024;
const MAX_RECENT_EVENTS = 5_000;

/** Verify the signature for an event body or a media handshake. */
export function verifySignature(secret, header, payload, nowSeconds = Date.now() / 1000, windowSeconds = 300) {
  const signature = /^t=(\d+),v1=([a-f0-9]{64})$/.exec(String(header ?? ""));
  if (!signature || Math.abs(nowSeconds - Number(signature[1])) > windowSeconds) return false;
  const expected = createHmac("sha256", secret).update(`${signature[1]}.${payload}`).digest();
  return timingSafeEqual(Buffer.from(signature[2], "hex"), expected);
}

/** By default dispatch in memory. An accept callback can persist an event before it is acknowledged. */
export function webhookHandler({ appId, verify, onEvent, accept, onError = () => {} }) {
  const seen = new Map();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

  return async (request, response) => {
    if (request.url !== "/events") return false;
    const reply = (status) => response.writeHead(status).end();
    if (request.method !== "POST") {
      reply(405);
      return true;
    }
    if (request.headers["x-nextoffy-app"] !== appId) {
      reply(401);
      return true;
    }
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > MAX_BODY) {
          reply(413);
          return true;
        }
        chunks.push(chunk);
      }
      const body = decoder.decode(Buffer.concat(chunks));
      if (!verify(request.headers["x-nextoffy-signature"], body)) {
        reply(401);
        return true;
      }
      const event = JSON.parse(body);
      if (![event?.id, event?.type, event?.installation].every((value) => typeof value === "string")) {
        reply(400);
        return true;
      }
      // The developer site's review checks the endpoint with a signed `ping`
      // for a made-up installation: acknowledge it and do nothing else.
      if (event.type === "ping") {
        reply(204);
        return true;
      }
      const key = `${event.installation}:${event.id}`;
      if (accept) {
        try {
          await accept(event);
        } catch (error) {
          onError(error);
          reply(503);
          return true;
        }
      } else if (!seen.has(key)) {
        if (seen.size >= MAX_RECENT_EVENTS) seen.delete(seen.keys().next().value);
        seen.set(key, true);
        void Promise.resolve().then(() => onEvent(event)).catch(onError);
      }
      reply(204);
    } catch {
      reply(400);
    }
    return true;
  };
}

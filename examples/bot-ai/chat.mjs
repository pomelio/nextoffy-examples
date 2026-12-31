// One way to talk to every chat provider an owner may choose. The bots are
// written against Anthropic's `client.messages.create` / `.stream`; the
// clients here have the same two calls (only what the bots use of them) and
// speak OpenAI's Responses API, or NextOffy's `/ai/v1/chat/completions`.
//
// NextOffy's models are paid with the balance on my.nextoffy.com. A call
// carries the bot's ten-minute pass (`createAiPass`), which says who the owner
// is; they allowed the bot there with a click (setup.mjs). Owners who saved a
// key of theirs go on with it: it goes along, and works nowhere else.
//
// No packages: the Anthropic SDK stays with the bots that use it.

export const OPENAI = "https://api.openai.com/v1";

/** What a provider refused, with its HTTP status. Never holds the key. */
export async function refusal(service, response) {
  const body = await response.json?.().catch(() => null);
  const { code, message } = body?.error ?? {};
  const why = [code, message].filter((part) => typeof part === "string" && part).join(": ").slice(0, 300);
  return refused(service, response.status, code, why);
}

/** NextOffy's own codes, and OpenAI's for an empty account, as HTTP answers. */
const CODES = {
  invalid_key: 401, invalid_api_key: 401, not_the_owners_key: 403, no_access: 403, bot_not_allowed: 403,
  not_connected: 403, bot_paused: 403,
  balance_empty: 402, key_limit_reached: 402, insufficient_quota: 402, model_not_available: 404,
  too_many_requests: 429, service_budget_reached: 503,
  // The bot's own fault: the owner's key is fine.
  invalid_pass: 500,
};

export function refused(service, status, code, why = "") {
  const error = new Error(`${service} answered ${status ?? "with an error"}${why ? ` (${why})` : ""}`);
  error.status = CODES[code] ?? status;
  error.code = code;
  error.service = service;
  return error;
}

/** The JSON of each `data:` line of a server-sent event stream. */
export async function* sse(body) {
  const decoder = new TextDecoder();
  let rest = "";
  for await (const chunk of body) {
    rest += decoder.decode(chunk, { stream: true });
    const lines = rest.split("\n");
    rest = lines.pop();
    for (const line of lines) {
      const data = line.startsWith("data:") ? line.slice(5).trim() : "";
      if (data && data !== "[DONE]") yield JSON.parse(data);
    }
  }
}

/** Until the caller stops it or `timeout` milliseconds have passed. */
export const within = (signal, timeout) => {
  const all = [signal, timeout && AbortSignal.timeout(timeout)].filter(Boolean);
  return all.length > 1 ? AbortSignal.any(all) : all[0];
};

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A provider's HTTP API with the owner's key; NextOffy's needs none.
 * @param {object} options
 * @param {(fresh: boolean) => Promise<string>} [options.pass] the bot's pass, for NextOffy only
 */
export function api({ service, url, key, pass, fetch = globalThis.fetch }) {
  const headers = async (fresh = false) => ({ ...(key || !pass ? { authorization: `Bearer ${key}` } : {}), ...(pass ? { "x-nextoffy-pass": await pass(fresh) } : {}) });
  /** `body`: an object for JSON, or a form. Tries again `retries` times when the provider is busy. */
  async function post(path, body, { signal, retries = 0 } = {}) {
    const json = !(body instanceof FormData);
    for (let turn = 0, renewed = false; ; turn += 1) {
      let error;
      try {
        const response = await fetch(`${url}${path}`, {
          method: "POST", redirect: "error", signal,
          headers: { ...(await headers(renewed)), ...(json ? { "content-type": "application/json" } : {}) },
          body: json ? JSON.stringify(body) : body,
        });
        if (response.ok) return response;
        error = await refusal(service, response);
      } catch (thrown) {
        error = thrown;
      }
      if (signal?.aborted) throw error;
      if (error.code === "invalid_pass" && !renewed) {
        renewed = true;
        continue;
      }
      if (turn >= retries || (error.status && error.status !== 429 && error.status < 500)) throw error;
      await pause(500 * (turn + 1));
    }
  }
  return { service, url, headers, post };
}

const words = (content) => (typeof content === "string" ? content : (content ?? []).filter((part) => part.type === "text").map((part) => part.text).join("\n"));
const parse = (text) => {
  try {
    return JSON.parse(text || "{}");
  } catch {
    return {};
  }
};

/** Anthropic's streaming events, as far as the bots read them. */
const spoken = (text) => ({ type: "content_block_delta", delta: { type: "text_delta", text } });
const called = (name) => ({ type: "content_block_start", content_block: { type: "tool_use", name } });
const stopped = (reason) => ({ type: "message_delta", delta: { stop_reason: reason } });

// ---- NextOffy: chat completions ---------------------------------------------

function completionMessages(system, messages) {
  const out = system ? [{ role: "system", content: system }] : [];
  for (const { role, content } of messages) {
    if (typeof content === "string") {
      out.push({ role, content });
      continue;
    }
    for (const part of content.filter((one) => one.type === "tool_result")) out.push({ role: "tool", tool_call_id: part.tool_use_id, content: words(part.content) || "done" });
    const uses = content.filter((part) => part.type === "tool_use");
    const text = words(content);
    if (text || uses.length) {
      out.push({
        role, content: text || null,
        ...(uses.length ? { tool_calls: uses.map((use) => ({ id: use.id, type: "function", function: { name: use.name, arguments: JSON.stringify(use.input ?? {}) } })) } : {}),
      });
    }
  }
  return out;
}

const STOPS = { stop: "end_turn", length: "max_tokens", tool_calls: "tool_use", content_filter: "refusal" };

/** NextOffy's open models, for text and tools (no pictures). */
export function completionsClient(service, { effort = "minimal" } = {}) {
  const request = ({ model, max_tokens, system, messages, tools, output_config }, stream) => {
    const format = output_config?.format;
    return {
      model, max_tokens, reasoning: { effort },
      messages: completionMessages(system, messages),
      ...(tools?.length ? { tools: tools.map((tool) => ({ type: "function", function: { name: tool.name, description: tool.description, parameters: tool.input_schema } })) } : {}),
      ...(format ? { response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema: format.schema } } } : {}),
      ...(stream ? { stream: true } : {}),
    };
  };
  return {
    messages: {
      async create(asked, { signal, timeout = 60_000, maxRetries = 1 } = {}) {
        const response = await service.post("/chat/completions", request(asked), { signal: within(signal, timeout), retries: maxRetries });
        const choice = (await response.json()).choices?.[0] ?? {};
        const calls = choice.message?.tool_calls ?? [];
        return {
          stop_reason: calls.length ? "tool_use" : (STOPS[choice.finish_reason] ?? "end_turn"),
          content: [
            ...(choice.message?.content ? [{ type: "text", text: choice.message.content }] : []),
            ...calls.map((call) => ({ type: "tool_use", id: call.id, name: call.function.name, input: parse(call.function.arguments) })),
          ],
        };
      },
      async *stream(asked, { signal, timeout = 60_000 } = {}) {
        const response = await service.post("/chat/completions", request(asked, true), { signal: within(signal, timeout) });
        const named = new Set();
        let reason;
        for await (const piece of sse(response.body)) {
          if (piece.error) throw refused(service.service, undefined, piece.error.code, piece.error.message);
          const choice = piece.choices?.[0];
          if (choice?.delta?.content) yield spoken(choice.delta.content);
          for (const call of choice?.delta?.tool_calls ?? []) {
            if (!call.function?.name || named.has(call.index)) continue;
            named.add(call.index);
            yield called(call.function.name);
          }
          reason = choice?.finish_reason ?? reason;
        }
        yield stopped(named.size ? "tool_use" : (STOPS[reason] ?? "end_turn"));
      },
    },
  };
}

// ---- OpenAI: the Responses API ----------------------------------------------

function responseInput(messages) {
  const picture = (part) => ({ type: "input_image", image_url: `data:${part.source.media_type};base64,${part.source.data}` });
  return messages.flatMap(({ role, content }) => {
    if (typeof content === "string") return [{ role, content }];
    // What the model itself answered goes back as it came, its reasoning too.
    const own = content.find((part) => part.type === "openai_output");
    if (own) return own.items;
    const out = content.filter((part) => part.type === "tool_result").map((part) => ({
      type: "function_call_output", call_id: part.tool_use_id,
      output: typeof part.content === "string" ? part.content : part.content.map((one) => (one.type === "image" ? picture(one) : { type: "input_text", text: one.text })),
    }));
    const said = content.flatMap((part) => (part.type === "image" ? [picture(part)] : part.type === "text" ? [{ type: role === "assistant" ? "output_text" : "input_text", text: part.text }] : []));
    return said.length ? [...out, { role, content: said }] : out;
  });
}

const failedResponse = (service, response) => refused(service, undefined, response?.error?.code, response?.error?.message ?? "the answer failed");
const responseStop = (response) => (response?.status === "incomplete" ? (response.incomplete_details?.reason === "max_output_tokens" ? "max_tokens" : "refusal") : null);

/** OpenAI's models, with the owner's own OpenAI key. */
export function responsesClient(service, { effort = "none" } = {}) {
  const request = ({ model, max_tokens, system, messages, tools, output_config }, more = {}) => {
    const format = output_config?.format;
    return {
      model, max_output_tokens: max_tokens, store: false, reasoning: { effort },
      ...(system ? { instructions: system } : {}),
      input: responseInput(messages),
      ...(tools?.length ? { tools: tools.map((tool) => ({ type: "function", name: tool.name, description: tool.description, parameters: tool.input_schema, strict: false })) } : {}),
      ...(format ? { text: { format: { type: "json_schema", name: "answer", strict: true, schema: format.schema } } } : {}),
      ...more,
    };
  };
  return {
    messages: {
      async create(asked, { signal, timeout = 60_000, maxRetries = 1 } = {}) {
        const answer = await (await service.post("/responses", request(asked), { signal: within(signal, timeout), retries: maxRetries })).json();
        if (answer.status === "failed") throw failedResponse(service.service, answer);
        const output = answer.output ?? [];
        const said = output.filter((item) => item.type === "message").flatMap((item) => item.content ?? []);
        const calls = output.filter((item) => item.type === "function_call");
        return {
          stop_reason: responseStop(answer) ?? (calls.length ? "tool_use" : said.some((part) => part.type === "refusal") ? "refusal" : "end_turn"),
          content: [
            ...said.filter((part) => part.type === "output_text").map((part) => ({ type: "text", text: part.text })),
            ...calls.map((call) => ({ type: "tool_use", id: call.call_id, name: call.name, input: parse(call.arguments) })),
            { type: "openai_output", items: output },
          ],
        };
      },
      async *stream(asked, { signal, timeout = 60_000 } = {}) {
        const response = await service.post("/responses", request(asked, { stream: true }), { signal: within(signal, timeout) });
        let calls = 0;
        for await (const event of sse(response.body)) {
          if (event.type === "response.output_text.delta") yield spoken(event.delta);
          else if (event.type === "response.output_item.added" && event.item?.type === "function_call") {
            calls += 1;
            yield called(event.item.name);
          } else if (event.type === "response.failed") throw failedResponse(service.service, event.response);
          else if (event.type === "error") throw refused(service.service, undefined, event.code, event.message);
          else if (event.type === "response.completed" || event.type === "response.incomplete") yield stopped(responseStop(event.response) ?? (calls ? "tool_use" : "end_turn"));
        }
      },
    },
    /** Look something up on the web: notes, and the pages they name. */
    async search({ model, system, question, most, signal, timeout = 45_000 }) {
      const asked = request({ model, max_tokens: 3_000, system, messages: [{ role: "user", content: question }] }, { tools: [{ type: "web_search" }], max_tool_calls: most });
      const answer = await (await service.post("/responses", asked, { signal: within(signal, timeout), retries: 1 })).json();
      if (answer.status === "failed") throw failedResponse(service.service, answer);
      const said = (answer.output ?? []).filter((item) => item.type === "message").flatMap((item) => item.content ?? []).filter((part) => part.type === "output_text");
      return {
        notes: said.map((part) => part.text).join("\n"),
        pages: said.flatMap((part) => part.annotations ?? []).filter((one) => one.type === "url_citation").map(({ url, title }) => ({ url, title })),
      };
    },
  };
}

// ---- What owners may choose ----------------------------------------------------

/** Every key an owner may save, by provider, with the name people know. */
export const PROVIDERS = {
  nextoffy: { name: "NextOffy", field: "nextoffy_key" },
  openai: { name: "OpenAI", field: "openai_key" },
  anthropic: { name: "Anthropic (Claude)", field: "anthropic_key" },
  elevenlabs: { name: "ElevenLabs", field: "elevenlabs_key" },
};

/** Chat models by provider; the first is the default. Ones that hang up too
 * early or answer too slowly on a call are not here (tried December 2026). */
// The first is the default. A caller waits for every answer, so only models that
// start at once each time: GLM 5.4 was dropped on 2026-12-30 (up to 15 s in a call).
export const TALK = {
  nextoffy: { field: "nextoffy_model", models: ["glm-5.3-flash", "deepseek-v4.1-flash"] },
  openai: { field: "openai_model", models: ["gpt-6.1-terra", "gpt-6-luna", "gpt-6.2-sol"] },
  anthropic: { field: "model", models: ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"] },
};

/** Sol can't answer without reasoning; the others start at once. */
export const openaiEffort = (model) => (model === "gpt-6.2-sol" ? "low" : "none");

/** Whether this bot can reach NextOffy's models. */
export const offersNextoffy = () => Boolean(process.env.NEXTOFFY_AI_URL);

/** The providers of a list that this bot can reach. */
export const offeredOf = (list) => Object.keys(list).filter((provider) => provider !== "nextoffy" || offersNextoffy());

/**
 * The provider for one job. What the owner chose; before that existed, the
 * one whose key they had saved (`usual`); else NextOffy where it is offered.
 */
export function providerFor(own, field, among, usual, offered = offersNextoffy()) {
  const chosen = own[field];
  if (among.includes(chosen) && (chosen !== "nextoffy" || offered)) return chosen;
  return own[PROVIDERS[usual].field] || !offered ? usual : "nextoffy";
}

/** The provider can work for this owner: NextOffy without a key, too. */
export const hasAccess = (own, provider) => provider === "nextoffy" || Boolean(own[PROVIDERS[provider].field]);

export const talkProvider = (own, offered) => providerFor(own, "talk_provider", Object.keys(TALK), "anthropic", offered);

/** The owner's choice of the provider's models, else the first. */
export const pick = ({ field, models }, own) => (models.includes(own[field]) ? own[field] : models[0]);

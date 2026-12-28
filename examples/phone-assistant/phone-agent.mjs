/** Stream a response and let the model explicitly end the call. */
export async function* phoneTurn({ client, model, options, system, messages, signal }) {
  const tools = [{ name: "end_call", description: "End the call after a brief goodbye when the caller has finished or says goodbye.", input_schema: { type: "object", properties: {}, additionalProperties: false } }];
  const stream = client.messages.stream({ model, ...options, system, messages, tools }, { signal });
  let end = false;
  let stopReason;
  for await (const event of stream) {
    if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield event.delta.text;
    if (event.type === "message_delta") stopReason = event.delta.stop_reason;
    if (event.type === "content_block_start" && event.content_block?.type === "tool_use" && event.content_block.name === "end_call") end = true;
  }
  if (end && stopReason === "tool_use" && !signal.aborted) yield " [[END]]";
}

/** Stream what to say in a meeting: words only, no tools. */
export async function* meetingTurn({ client, model, options, system, messages, signal }) {
  const stream = client.messages.stream({ model, ...options, system, messages }, { signal });
  for await (const event of stream) {
    if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield event.delta.text;
  }
}

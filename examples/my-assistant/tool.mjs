// What the bot can do, as tools the model chooses from. A group is one file:
//
//   { guide, tools, waiting }
//
// - `guide`: when and how to use them, for the prompt; only groups that are
//   there are spoken of, so a bot without a weather key never mentions it.
// - `tools`: made with `tool()`. `run(input)` answers `{data}` for the model,
//   and maybe `{attachment}` for the card, `{image}` to look at,
//   `{final: true}` when a card has the last word, or `{beside: true}` when
//   it only goes with another tool. What it throws, the model reads, and may
//   put right.
// - `waiting()`: the card that asks the owner, or `null`: `{kind, pending,
//   markdown(words)}`. The button does exactly what the card shows
//   (`ANSWERS` in bot.mjs); no model reads it again.
//
// A new ability is a new group, added to `abilities` in bot.mjs.

/** One tool. Everything in `properties` is optional but what `required` names. */
export const tool = (name, description, properties, required, run) => ({
  name, description, run,
  input_schema: { type: "object", properties, required, additionalProperties: false },
});

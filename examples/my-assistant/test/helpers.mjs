/** A group's tools by name, to call as the model would. */
export const handlersOf = (group) => Object.fromEntries(group.tools.map(({ name, run }) => [name, run]));

/** What the owner said, and nothing asked back yet. */
export const taskOf = (text, answers = []) => ({ text, answers, shown: [] });

/** A group of stand-ins. */
export const standIns = (runs) => ({ guide: "", tools: Object.entries(runs).map(([name, run]) => ({ name, description: name, input_schema: { type: "object" }, run })) });

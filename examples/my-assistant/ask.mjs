// A question back to the owner, when the model needs to know something. One
// question a card and one answer: a tap on a button, or whatever they say or
// type next. It goes back to the model, which carries on with what they had
// asked for, and asks the next question if it must.

import { withForm } from "./cards.mjs";
import { tool } from "./tool.mjs";

/** The most questions about one request. */
const MOST = 6;
/** A card has four buttons, and one of them is "Never mind". */
const MAX_CHOICES = 3;

const TEXT = {
  en: { hint: "Say your answer.", no: "Never mind", skipped: ["Stopped", "Ask me again whenever you like."] },
  zh: { hint: "直接说出你的回答。", no: "算了", skipped: ["已停止", "需要时再告诉我。"] },
  ja: { hint: "そのまま答えてください。", no: "やめる", skipped: ["中止しました", "必要なときにまた声をかけてください。"] },
  ko: { hint: "그대로 말씀해 주세요.", no: "그만두기", skipped: ["중단했습니다", "필요하면 다시 말씀해 주세요."] },
  es: { hint: "Di tu respuesta.", no: "Déjalo", skipped: ["Detenido", "Pídemelo de nuevo cuando quieras."] },
  fr: { hint: "Dites votre réponse.", no: "Laisser tomber", skipped: ["Arrêté", "Redemandez-moi quand vous voulez."] },
  de: { hint: "Sag einfach deine Antwort.", no: "Egal", skipped: ["Abgebrochen", "Frag mich jederzeit wieder."] },
  it: { hint: "Di’ la tua risposta.", no: "Lascia stare", skipped: ["Interrotto", "Chiedimelo di nuovo quando vuoi."] },
};
const text = (language) => TEXT[language] ?? TEXT.en;
const line = (value, most) => typeof value === "string" ? Array.from(value.replace(/\s+/g, " ").trim()).slice(0, most).join("") : "";

const guide = `When you cannot go on without something only the owner can tell you (to whom, what, when, which one, where), call ask_owner with one short question, and the likely answers as buttons whenever there are some. One question is about one thing: never "who, and what?" but first who, and after their answer what. This is a conversation by voice, not a form: ask as a friendly person would say it aloud, and pick up what they just said ("Sure, who's it for?", "What would you like to tell Bob?", "When should I remind you?"), never "Please provide the recipient" or "Which date and time?". When they have to pick, say the choices in the question ("Bob's or John's?"). They answer in their own words: take everything useful from it ("tell him I'm late, and make it friendly", "after lunch tomorrow"), work out what is meant, and never ask again for what they already said or ask them to repeat it in another form. When what they said last does not answer your question but asks for something else, only call new_request.
An answer never ends with a question or an offer ("shall I …?"): only ask_owner asks. Do not ask for what you can find with another tool, and do not ask whether you may: the cards of the other tools do that.`;

/** `task`: what they asked for, with the `answers` so far. `next`: what they
 * said last as a request of its own, should it be no answer. */
export function askTools({ task: { next, ...task }, language }) {
  let asked = null;
  let turned = false;
  const run = async ({ question, choices }) => {
    const words = line(question, 200);
    if (!words) throw new Error("A question is required.");
    if (asked) throw new Error("One question at a time: ask the other one after their answer.");
    asked = { question: words, choices: Array.isArray(choices) ? [...new Set(choices.map((choice) => line(choice, 80)).filter(Boolean))].slice(0, MAX_CHOICES) : [] };
    return { data: { card: "the owner answers it" }, final: true };
  };
  return {
    guide,
    /** They asked for something else instead of answering. */
    turned: () => turned,
    tools: [...task.answers.length < MOST ? [tool("ask_owner", "Ask the owner the one thing you need to know next to do what they want. A card shows the question; their answer comes back to you.", {
      question: { type: "string", description: "One short question about one thing, as you would say it aloud, in the owner's language." },
      choices: { type: "array", items: { type: "string" }, maxItems: MAX_CHOICES, description: "Up to 3 likely answers, the likeliest first: each is a button they tap. They can always say something else. Never a made-up name, number or address." },
    }, ["question"], run)] : [], ...next ? [tool("new_request", "What the owner said last is no answer to your question but a new request: you get it again on its own, and the old one is dropped.", {}, [], async () => {
      turned = true;
      return { data: { ok: true }, final: true };
    })] : []],
    /** A short answer that is a question after all: theirs to answer. */
    asks: (answer) => {
      const words = line(answer.replace(/^#{1,6}[ \t]+/gm, "").replaceAll("**", ""), 201);
      if (asked || task.answers.length >= MOST || !/[?？]$/.test(words) || Array.from(words).length > 200) return false;
      asked = { question: words, choices: [] };
      return true;
    },
    waiting: () => asked && { kind: "ask", pending: { ...asked, task }, markdown: () => questionCard(asked, language) },
  };
}

/** No button is `primary`: that tells the app this is a question, and what
 * the owner says next its answer. */
export function questionCard({ question, choices }, language) {
  const t = text(language);
  return withForm([`# ${question}`, choices.length ? "" : t.hint], {
    actions: [...choices.map((label, at) => ({ id: `answer-${at + 1}`, label })), { id: "skip", label: t.no, submit: false }],
  });
}

/** The answer behind a button, or `null`. */
export const chosen = ({ choices }, action) => choices[Number(/^answer-(\d)$/.exec(action)?.[1]) - 1] ?? null;

export const questionSkipped = (language) => text(language).skipped.reduce((title, body) => `# ${title}\n\n${body}`);

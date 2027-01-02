// Text messages and e-mails the owner asks for. The bot only writes them: its
// card opens the owner's own Messages or mail app, filled in, and the owner
// sends there. Who it goes to stays as the owner said it ("John", "my son's
// school"); their device finds the number or address, and neither that nor what
// they changed in the text comes back here, only whether it was sent or opened.

import { withForm } from "./cards.mjs";
import { tool } from "./tool.mjs";

const MAX_TO = 200;
const MAX_TEXT = 2000;

const TEXT = {
  en: {
    message: "Text message to {to}", email: "E-mail to {to}", to: "To", subject: "Subject", body: "Message",
    hint: "Nothing is sent yet: check it, and send it in the app that opens.",
    openMessage: "Open Messages", openEmail: "Open mail", no: "No thanks",
    sent: ["Sent to {to}", "You sent it from your own app."],
    opened: ["Opened for {to}", "Press send there, if you have not yet: I can't see whether it was sent."],
    skipped: ["Not sent", "You chose not to send it."],
  },
  zh: {
    message: "给{to}的短信", email: "给{to}的邮件", to: "收件人", subject: "主题", body: "内容",
    hint: "还没有发送。请先检查，再在打开的 App 里点发送。",
    openMessage: "打开短信", openEmail: "打开邮件", no: "不用了",
    sent: ["已发送给{to}", "你已在自己的 App 里发送。"],
    opened: ["已为{to}打开", "如果还没发送，请在那里点发送。我看不到是否已经发出。"],
    skipped: ["没有发送", "你选择了不发送。"],
  },
  ja: {
    message: "{to}へのメッセージ", email: "{to}へのメール", to: "宛先", subject: "件名", body: "本文",
    hint: "まだ送信していません。内容を確認し、開いたアプリで送信してください。",
    openMessage: "メッセージを開く", openEmail: "メールを開く", no: "やめる",
    sent: ["{to}に送信しました", "ご自身のアプリから送信されました。"],
    opened: ["{to}宛てに開きました", "まだの場合は、そのアプリで送信してください。送信されたかどうかはこちらでは分かりません。"],
    skipped: ["送信していません", "送信しないことを選びました。"],
  },
  ko: {
    message: "{to}에게 보낼 문자", email: "{to}에게 보낼 이메일", to: "받는 사람", subject: "제목", body: "내용",
    hint: "아직 보내지 않았습니다. 확인한 뒤 열리는 앱에서 보내세요.",
    openMessage: "메시지 열기", openEmail: "메일 열기", no: "괜찮아요",
    sent: ["{to}에게 보냈습니다", "본인의 앱에서 보냈습니다."],
    opened: ["{to}에게 보낼 내용을 열었습니다", "아직 보내지 않았다면 그 앱에서 보내기를 누르세요. 보냈는지는 제가 알 수 없습니다."],
    skipped: ["보내지 않았습니다", "보내지 않기로 했습니다."],
  },
  es: {
    message: "Mensaje para {to}", email: "Correo para {to}", to: "Para", subject: "Asunto", body: "Mensaje",
    hint: "Aún no se ha enviado: revísalo y envíalo en la app que se abre.",
    openMessage: "Abrir Mensajes", openEmail: "Abrir el correo", no: "No, gracias",
    sent: ["Enviado a {to}", "Lo enviaste desde tu propia app."],
    opened: ["Abierto para {to}", "Pulsa enviar allí, si aún no lo has hecho: no puedo ver si se envió."],
    skipped: ["No se envió", "Elegiste no enviarlo."],
  },
  fr: {
    message: "Message pour {to}", email: "E-mail pour {to}", to: "À", subject: "Objet", body: "Message",
    hint: "Rien n’est encore envoyé : vérifiez, puis envoyez dans l’app qui s’ouvre.",
    openMessage: "Ouvrir Messages", openEmail: "Ouvrir la messagerie", no: "Non merci",
    sent: ["Envoyé à {to}", "Vous l’avez envoyé depuis votre propre app."],
    opened: ["Ouvert pour {to}", "Appuyez sur Envoyer là-bas, si ce n’est pas déjà fait : je ne peux pas voir si c’est parti."],
    skipped: ["Non envoyé", "Vous avez choisi de ne pas l’envoyer."],
  },
  de: {
    message: "Nachricht an {to}", email: "E-Mail an {to}", to: "An", subject: "Betreff", body: "Nachricht",
    hint: "Noch nichts gesendet: Prüf es und sende es in der App, die sich öffnet.",
    openMessage: "Nachrichten öffnen", openEmail: "Mail öffnen", no: "Nein danke",
    sent: ["An {to} gesendet", "Du hast es in deiner eigenen App gesendet."],
    opened: ["Für {to} geöffnet", "Tippe dort auf Senden, falls noch nicht geschehen: Ich kann nicht sehen, ob es gesendet wurde."],
    skipped: ["Nicht gesendet", "Du wolltest es nicht senden."],
  },
  it: {
    message: "Messaggio per {to}", email: "E-mail per {to}", to: "A", subject: "Oggetto", body: "Messaggio",
    hint: "Non è ancora stato inviato nulla: controlla e invia nell’app che si apre.",
    openMessage: "Apri Messaggi", openEmail: "Apri la posta", no: "No, grazie",
    sent: ["Inviato a {to}", "L’hai inviato dalla tua app."],
    opened: ["Aperto per {to}", "Premi Invia lì, se non l’hai ancora fatto: non posso vedere se è partito."],
    skipped: ["Non inviato", "Hai scelto di non inviarlo."],
  },
};

const text = (language) => TEXT[language] ?? TEXT.en;
const plain = (value) => value.replace(/[\s#*_`[\]<>\\]+/g, " ").trim().slice(0, 80);
const fill = (words, to) => words.replace("{to}", plain(to));
const digits = (value) => value.replace(/\D/g, "");

/** Numbers and addresses are the owner's or nobody's: never the model's. */
function invented(to, question) {
  const address = /\S+@\S+/.exec(to)?.[0].toLowerCase();
  if (address) return !question.toLowerCase().includes(address);
  return digits(to).length >= 5 && !digits(question).includes(digits(to));
}

const guide = `When the owner wants to text or e-mail somebody, call prepare_text_message or prepare_email at once: "text", "message" and "tell" somebody mean a text message, unless they say e-mail; a reply in the open chat is prepare_reply. Write it in the owner's own voice, in the language they speak to you unless they ask for another. Say only what they told you: no reasons, illnesses, names, dates, times or promises of your own ("today" stays "today"), and no questions, offers or assurances they did not ask for. One or two sentences are enough when they said no more. Only when the message is no use without something they left out, such as the name of the child for a school or the day they want off, ask for it, one question at a time; never leave a blank or brackets, and do not ask for anything else. Keep \`to\` as they said it, and never make up, look up or ask for a number or an address: their device finds it. When they did not say to whom or what, ask them. Never say it was sent.`;

/** The tools that write one message; what they wrote is in `prepared`. `said`:
 * the owner's own words, where a number or an address must come from. */
export function messageTools({ said, language = "en" }) {
  const prepared = [];
  const prepare = (kind, { to, subject, body }) => {
    const draft = { to, body, ...(kind === "email" ? { subject } : {}) };
    for (const [name, value] of Object.entries(draft)) {
      draft[name] = typeof value === "string" ? value.trim() : "";
      if (!draft[name]) throw new Error(`\`${name}\` is missing. Ask the owner when you do not know it.`);
      if (draft[name].length > (name === "body" ? MAX_TEXT : MAX_TO)) throw new Error(`\`${name}\` is too long.`);
    }
    if (invented(draft.to, said)) throw new Error("The owner did not give this number or address. Put into `to` who they named, in their words: their device finds the number or address.");
    if (prepared.length) throw new Error("One message at a time: this one is ready, tell the owner to ask for the other one next.");
    prepared.push({ what: kind, ...draft });
    return { data: { card: "shown; the owner opens and sends it themself" }, final: true };
  };
  return {
    prepared,
    guide,
    tools: [
      tool("prepare_text_message", "Write one text message (SMS) to somebody, for the owner. A card opens it in their phone's Messages app, where they send it themself.", {
        to: { type: "string", description: "Who it goes to, exactly as the owner said it: a name (\"John\"), a description (\"my son's school\"), or a number only if they gave one. Their device finds the number." },
        body: { type: "string", description: "The message, as the owner would write it." },
      }, ["to", "body"], async (input) => prepare("message", input)),
      tool("prepare_email", "Write one e-mail to somebody, for the owner. A card opens it in their own mail app, where they send it themself.", {
        to: { type: "string", description: "Who it goes to, exactly as the owner said it: a name, a description (\"my son's school\"), or an address only if they gave one. Their device finds the address." },
        subject: { type: "string" },
        body: { type: "string", description: "The whole e-mail, as the owner would write it." },
      }, ["to", "subject", "body"], async (input) => prepare("email", input)),
    ],
    waiting: () => prepared.length ? { kind: "message", pending: prepared[0], markdown: (words) => messageCard(prepared[0], language, words) } : null,
  };
}

/** The card that opens it on the owner's device; `answer`: what the model said besides. */
export function messageCard(draft, language, answer) {
  const t = text(language);
  const email = draft.what === "email";
  return withForm([answer ?? `# ${fill(t[draft.what], draft.to)}`, t.hint], {
    fields: [
      { id: "to", kind: "text", label: t.to, default: draft.to },
      ...(email ? [{ id: "subject", kind: "text", label: t.subject, default: draft.subject }] : []),
      { id: "body", kind: "textarea", label: t.body, default: draft.body },
    ],
    actions: [
      { id: "open", label: email ? t.openEmail : t.openMessage, style: "primary", compose: draft.what },
      { id: "skip", label: t.no, submit: false },
    ],
  });
}

/** What the card says once they answered: `outcome` is `sent`, `opened` or none. */
export function messageDone({ to }, outcome, language) {
  const t = text(language);
  const [title, body] = t[outcome === "sent" || outcome === "opened" ? outcome : "skipped"];
  return `# ${fill(title, to)}\n\n${body}`;
}

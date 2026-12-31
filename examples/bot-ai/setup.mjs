// NextOffy AI without a key: the owner allows a bot to use their balance once,
// on my.nextoffy.com/ai/connect/{app}, and from then on the bot's pass is
// enough. Here: the way there, whether it was done, and what to say when a
// bot cannot use the balance.

import { offersNextoffy } from "./chat.mjs";

const MY_SITE = process.env.MY_SITE_URL || "https://my.nextoffy.com";
const at = (path) => new URL(path, MY_SITE).href;

/** Where the owner sets this bot up. Nothing is allowed by opening it. */
export const connectLink = (appId = process.env.BOT_APP_ID) => at(appId ? `/ai/connect/${encodeURIComponent(appId)}` : "/ai");

const STATES = ["ready", "not_connected", "paused", "balance_empty", "limit_reached"];

/**
 * Reads whether a bot can use its owner's balance: one of `STATES`, or null
 * when it cannot be told (then a call simply tries). "ready" is kept for a
 * minute, so that a ringing phone does not wait; anything else is asked anew,
 * as the owner may be setting it up right now.
 * @param {(installation: string, fresh: boolean) => Promise<string>} options.pass
 */
export function balanceReader({ pass, url = process.env.NEXTOFFY_AI_URL, fetch = globalThis.fetch, now = Date.now, keepMs = 60_000, log = () => {} }) {
  const good = new Map();
  const read = async (installation, fresh) => {
    const response = await fetch(`${url.replace(/\/$/, "")}/status`, {
      headers: { "x-nextoffy-pass": await pass(installation, fresh) }, redirect: "error", signal: AbortSignal.timeout(3_000),
    });
    const body = await response.json().catch(() => null);
    if (response.status === 401 && !fresh) return read(installation, true);
    if (!STATES.includes(body?.state)) throw new Error(`answered ${response.status}`);
    return body.state;
  };
  return async (installation, { fresh = false } = {}) => {
    if (!url) return null;
    if (!fresh && now() - (good.get(installation) ?? -Infinity) < keepMs) return "ready";
    good.delete(installation);
    try {
      const state = await read(installation, false);
      if (state === "ready") good.set(installation, now());
      return state;
    } catch (error) {
      log(`NextOffy AI status: ${error.message}`);
      return null;
    }
  };
}

/** The state behind a refusal of NextOffy's (`error.code`), if it is one of these. */
const CODES = { not_connected: "not_connected", bot_paused: "paused", balance_empty: "balance_empty", key_limit_reached: "limit_reached" };
export const stateOf = (error) => (error?.code && Object.hasOwn(CODES, error.code) ? CODES[error.code] : null);

/** Title, text and button of what the owner is told, by state. */
const TEXT = {
  en: {
    not_connected: ["One more step: set up {bot}", "{bot} uses NextOffy AI, paid from your NextOffy balance. You don't need an API key.", "Set up {bot}"],
    paused: ["{bot} is paused", "You paused its use of your NextOffy AI balance.", "Resume it"],
    balance_empty: ["Your NextOffy AI balance is empty", "There is not enough balance left. A spending limit is only the most that may be spent, not credit.", "Top up your balance"],
    limit_reached: ["The spending limit is reached", "The limit you set for this bot or its key on NextOffy is used up.", "Change the limit"],
    page: {
      lead: "{bot} needs an AI model to work. The easiest way is NextOffy AI: paid from your NextOffy balance, for what is used. You don't need an API key.",
      use: "Use NextOffy AI (recommended)", own: "I have my own OpenAI or Anthropic key", after: "You can change the model and other settings here afterwards.",
      ready: "NextOffy AI is set up. No API key is needed.", manage: "Limit and usage", unknown: "Paid from your NextOffy balance. You don't need an API key.",
      saved: "NextOffy AI needs no API key any more. Remove this one to use the one-click setup instead.",
      welcome: "NextOffy AI is set up, and {bot} can work. Last step: choose its models below, then press Save. The ones chosen now are a good start.", back: "Back to NextOffy",
    },
  },
  zh: {
    not_connected: ["还差一步：开通 {bot}", "{bot} 使用 NextOffy AI，从你的 NextOffy 余额付费，不需要 API 密钥。", "开始设置"],
    paused: ["{bot} 已暂停", "你暂停了它使用 NextOffy AI 余额。", "恢复使用"],
    balance_empty: ["你的 NextOffy AI 余额不足", "余额不够用了。“上限”只是最多能花多少，不是已充值的钱。", "去充值"],
    limit_reached: ["已到使用上限", "你在 NextOffy 给这个 bot 或它的密钥设置的上限已经用完。", "修改上限"],
    page: {
      lead: "{bot} 需要 AI 模型才能工作。最简单的是 NextOffy AI：用多少付多少，从你的 NextOffy 余额扣除，不需要 API 密钥。",
      use: "用 NextOffy AI（推荐）", own: "我有自己的 OpenAI 或 Anthropic 密钥", after: "开通后可以回到这里更换模型和其他设置。",
      ready: "NextOffy AI 已开通，不需要 API 密钥。", manage: "上限和用量", unknown: "从你的 NextOffy 余额付费，不需要 API 密钥。",
      saved: "NextOffy AI 已经不需要 API 密钥了。删除这个密钥，就可以改用一键开通。",
      welcome: "NextOffy AI 已开通，{bot} 可以工作了。最后一步：在下面选择模型，然后点保存。现在选好的就很合适。", back: "回到 NextOffy",
    },
  },
  ja: {
    not_connected: ["あと一歩：{bot} を設定", "{bot} は NextOffy AI を使い、NextOffy の残高から支払います。API キーは必要ありません。", "設定を始める"],
    paused: ["{bot} は一時停止中です", "NextOffy AI の残高の利用を一時停止しています。", "再開する"],
    balance_empty: ["NextOffy AI の残高が不足しています", "残高が足りません。利用上限は使える金額の上限で、チャージ済みの残高ではありません。", "残高をチャージ"],
    limit_reached: ["利用上限に達しました", "NextOffy でこのボットまたはそのキーに設定した上限を使い切りました。", "上限を変更"],
    page: {
      lead: "{bot} を使うには AI モデルが必要です。いちばん簡単なのは NextOffy AI です。使った分だけ NextOffy の残高から支払い、API キーは必要ありません。",
      use: "NextOffy AI を使う（おすすめ）", own: "自分の OpenAI または Anthropic のキーがあります", after: "モデルなどの設定は、あとでここで変更できます。",
      ready: "NextOffy AI は設定済みです。API キーは必要ありません。", manage: "上限と利用状況", unknown: "NextOffy の残高から支払います。API キーは必要ありません。",
      saved: "NextOffy AI に API キーは不要になりました。このキーを削除すると、ワンクリック設定を使えます。",
      welcome: "NextOffy AI の設定が終わり、{bot} を使えます。最後に、下でモデルを選んで保存してください。今選ばれているもので十分始められます。", back: "NextOffy に戻る",
    },
  },
  ko: {
    not_connected: ["한 단계만 더: {bot} 설정", "{bot}은(는) NextOffy AI를 사용하며 NextOffy 잔액에서 지불합니다. API 키는 필요하지 않습니다.", "설정 시작"],
    paused: ["{bot}이(가) 일시 중지되었습니다", "NextOffy AI 잔액 사용을 일시 중지했습니다.", "다시 사용"],
    balance_empty: ["NextOffy AI 잔액이 부족합니다", "잔액이 충분하지 않습니다. 한도는 최대로 쓸 수 있는 금액일 뿐, 충전된 잔액이 아닙니다.", "잔액 충전"],
    limit_reached: ["지출 한도에 도달했습니다", "NextOffy에서 이 봇 또는 키에 설정한 한도를 모두 사용했습니다.", "한도 변경"],
    page: {
      lead: "{bot}을(를) 사용하려면 AI 모델이 필요합니다. 가장 쉬운 방법은 NextOffy AI입니다. 사용한 만큼 NextOffy 잔액에서 지불하며 API 키는 필요하지 않습니다.",
      use: "NextOffy AI 사용(추천)", own: "내 OpenAI 또는 Anthropic 키가 있습니다", after: "모델과 다른 설정은 나중에 여기에서 바꿀 수 있습니다.",
      ready: "NextOffy AI가 설정되었습니다. API 키가 필요하지 않습니다.", manage: "한도 및 사용량", unknown: "NextOffy 잔액에서 지불합니다. API 키가 필요하지 않습니다.",
      saved: "이제 NextOffy AI에는 API 키가 필요하지 않습니다. 이 키를 삭제하면 원클릭 설정을 사용할 수 있습니다.",
      welcome: "NextOffy AI가 설정되어 {bot}을(를) 사용할 수 있습니다. 마지막 단계: 아래에서 모델을 고르고 저장하세요. 지금 선택된 모델로 시작해도 좋습니다.", back: "NextOffy로 돌아가기",
    },
  },
  es: {
    not_connected: ["Un paso más: configura {bot}", "{bot} usa NextOffy AI, que se paga con tu saldo de NextOffy. No necesitas una clave API.", "Empezar"],
    paused: ["{bot} está en pausa", "Has pausado el uso de tu saldo de NextOffy AI.", "Reanudar"],
    balance_empty: ["Tu saldo de NextOffy AI está agotado", "No queda saldo suficiente. Un límite de gasto es solo lo máximo que se puede gastar, no saldo.", "Recargar saldo"],
    limit_reached: ["Se ha alcanzado el límite de gasto", "Se ha agotado el límite que pusiste a este bot o a su clave en NextOffy.", "Cambiar el límite"],
    page: {
      lead: "{bot} necesita un modelo de IA. Lo más fácil es NextOffy AI: pagas solo lo que usas con tu saldo de NextOffy. No necesitas una clave API.",
      use: "Usar NextOffy AI (recomendado)", own: "Tengo mi propia clave de OpenAI o Anthropic", after: "Después podrás cambiar aquí el modelo y otros ajustes.",
      ready: "NextOffy AI está configurado. No hace falta clave API.", manage: "Límite y uso", unknown: "Se paga con tu saldo de NextOffy. No necesitas una clave API.",
      saved: "NextOffy AI ya no necesita clave API. Elimina esta para usar la configuración con un clic.",
      welcome: "NextOffy AI está configurado y {bot} ya puede trabajar. Último paso: elige sus modelos abajo y guarda. Los que están elegidos ahora son un buen comienzo.", back: "Volver a NextOffy",
    },
  },
  fr: {
    not_connected: ["Encore une étape : configurez {bot}", "{bot} utilise NextOffy AI, payé avec votre solde NextOffy. Aucune clé API n’est nécessaire.", "Commencer"],
    paused: ["{bot} est en pause", "Vous avez suspendu l’utilisation de votre solde NextOffy AI.", "Reprendre"],
    balance_empty: ["Votre solde NextOffy AI est épuisé", "Il ne reste pas assez de solde. Un plafond de dépense est seulement un maximum, pas du crédit.", "Recharger le solde"],
    limit_reached: ["Le plafond de dépense est atteint", "Le plafond fixé pour ce bot ou sa clé sur NextOffy est atteint.", "Modifier le plafond"],
    page: {
      lead: "{bot} a besoin d’un modèle d’IA. Le plus simple est NextOffy AI : vous payez ce qui est utilisé avec votre solde NextOffy. Aucune clé API n’est nécessaire.",
      use: "Utiliser NextOffy AI (recommandé)", own: "J’ai ma propre clé OpenAI ou Anthropic", after: "Vous pourrez ensuite changer ici le modèle et les autres réglages.",
      ready: "NextOffy AI est configuré. Aucune clé API n’est nécessaire.", manage: "Plafond et utilisation", unknown: "Payé avec votre solde NextOffy. Aucune clé API n’est nécessaire.",
      saved: "NextOffy AI n’a plus besoin de clé API. Supprimez celle-ci pour utiliser la configuration en un clic.",
      welcome: "NextOffy AI est configuré et {bot} peut travailler. Dernière étape : choisissez ses modèles ci-dessous, puis enregistrez. Ceux qui sont choisis conviennent bien pour commencer.", back: "Revenir à NextOffy",
    },
  },
  de: {
    not_connected: ["Noch ein Schritt: {bot} einrichten", "{bot} nutzt NextOffy AI, bezahlt mit deinem NextOffy-Guthaben. Du brauchst keinen API-Schlüssel.", "Jetzt einrichten"],
    paused: ["{bot} ist pausiert", "Du hast die Nutzung deines NextOffy-AI-Guthabens pausiert.", "Fortsetzen"],
    balance_empty: ["Dein NextOffy-AI-Guthaben ist aufgebraucht", "Das Guthaben reicht nicht aus. Ein Ausgabenlimit ist nur der Höchstbetrag, kein Guthaben.", "Guthaben aufladen"],
    limit_reached: ["Das Ausgabenlimit ist erreicht", "Das Limit, das du auf NextOffy für diesen Bot oder seinen Schlüssel festgelegt hast, ist aufgebraucht.", "Limit ändern"],
    page: {
      lead: "{bot} braucht ein KI-Modell. Am einfachsten ist NextOffy AI: Du zahlst nur den Verbrauch mit deinem NextOffy-Guthaben. Du brauchst keinen API-Schlüssel.",
      use: "NextOffy AI nutzen (empfohlen)", own: "Ich habe einen eigenen OpenAI- oder Anthropic-Schlüssel", after: "Modell und andere Einstellungen kannst du danach hier ändern.",
      ready: "NextOffy AI ist eingerichtet. Kein API-Schlüssel nötig.", manage: "Limit und Nutzung", unknown: "Bezahlt mit deinem NextOffy-Guthaben. Du brauchst keinen API-Schlüssel.",
      saved: "NextOffy AI braucht keinen API-Schlüssel mehr. Entferne diesen, um die Einrichtung mit einem Klick zu nutzen.",
      welcome: "NextOffy AI ist eingerichtet und {bot} kann arbeiten. Letzter Schritt: Wähle unten die Modelle und speichere. Die jetzt gewählten sind ein guter Anfang.", back: "Zurück zu NextOffy",
    },
  },
  it: {
    not_connected: ["Ancora un passo: configura {bot}", "{bot} usa NextOffy AI, pagato con il tuo saldo NextOffy. Non serve una chiave API.", "Inizia"],
    paused: ["{bot} è in pausa", "Hai sospeso l’uso del tuo saldo NextOffy AI.", "Riprendi"],
    balance_empty: ["Il tuo saldo NextOffy AI è esaurito", "Non c’è saldo sufficiente. Un limite di spesa è solo il massimo che si può spendere, non credito.", "Ricarica il saldo"],
    limit_reached: ["Il limite di spesa è stato raggiunto", "Il limite impostato su NextOffy per questo bot o la sua chiave è esaurito.", "Cambia il limite"],
    page: {
      lead: "{bot} ha bisogno di un modello di IA. Il modo più semplice è NextOffy AI: paghi solo ciò che usi con il tuo saldo NextOffy. Non serve una chiave API.",
      use: "Usa NextOffy AI (consigliato)", own: "Ho una mia chiave OpenAI o Anthropic", after: "Dopo potrai cambiare qui il modello e le altre impostazioni.",
      ready: "NextOffy AI è configurato. Non serve una chiave API.", manage: "Limite e utilizzo", unknown: "Pagato con il tuo saldo NextOffy. Non serve una chiave API.",
      saved: "NextOffy AI non richiede più una chiave API. Rimuovi questa per usare la configurazione con un clic.",
      welcome: "NextOffy AI è configurato e {bot} può lavorare. Ultimo passo: scegli i modelli qui sotto e salva. Quelli scelti ora vanno bene per iniziare.", back: "Torna a NextOffy",
    },
  },
};
export const LANGUAGES = Object.keys(TEXT);
const texts = (language) => TEXT[Object.hasOwn(TEXT, language ?? "") ? language : "en"];
const fill = (text, bot) => text.replaceAll("{bot}", bot);

/** What the owner is told in a state that is not "ready": `{title, body, label, link}`. */
export function stateText(language, state, bot) {
  const [title, body, label] = texts(language)[state].map((text) => fill(text, bot));
  return { title, body, label, link: { not_connected: connectLink(), balance_empty: at("/ai/balance") }[state] ?? at("/ai") };
}

/** Its text and button as a card's Markdown, without the title. */
export function stateMarkdown(language, state, bot) {
  const { body, label, link } = stateText(language, state, bot);
  return `${body}\n\n**[${label}](${link})**`;
}

/** The words of the settings page. */
export function pageText(language, bot) {
  return Object.fromEntries(Object.entries(texts(language).page).map(([name, text]) => [name, fill(text, bot)]));
}

/** An owner who opens the settings for the first time: one button is enough. */
export const firstTime = (values, state) => offersNextoffy() && state === "not_connected" && !Object.entries(values).some(([name, value]) => value && name.endsWith("_key"));

/** Set up, but nothing chosen yet: they come from setting it up, or never looked. */
export const newcomer = (values, state) => state === "ready" && !Object.values(values).some(Boolean);

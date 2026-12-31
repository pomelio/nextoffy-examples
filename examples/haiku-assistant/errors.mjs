// What the owner reads in NextOffy when the model they chose cannot be used: the
// bot has no key of its own, so each owner's key does all the work.

const TEXT = {
  en: {
    missing: ["No {service} API key", "Haiku Assistant works with your own {service} API key, and none is saved. Open **Settings → Bots → Haiku Assistant → {settings}**, add your key and ask again."],
    rejected: ["Your {service} API key was refused", "{service} did not accept the saved key: it may be wrong, deleted or without access to this model. Check it in **Settings → Bots → Haiku Assistant → {settings}**."],
    credit: ["Your {service} account has no credit", "{service} refused the request: the balance is used up, or the key has reached its limit. Top up at **{where}**, then ask again."],
    balance: ["Your NextOffy AI balance is empty", "There is not enough balance left to answer. A key's spending limit is only the most it may spend, not credit.\n\n**[Top up your balance]({balance})**\n\nThen ask again. Your key stays the same."],
    limit: ["This key has reached its spending limit", "You set a limit for this key on NextOffy, and it is used up.\n\n**[Change the limit]({keys})**\n\nChoose **Edit** beside the key, raise its **Spending limit**, then ask again."],
    busy: ["Too many requests", "{service} is limiting requests with your key right now. Please try again in a minute."],
    failed: ["Unable to answer", "Something went wrong. Please try again."],
    settings: "Provider settings",
  },
  zh: {
    missing: ["还没有 {service} API 密钥", "Haiku 助理使用你自己的 {service} API 密钥，目前没有保存密钥。请打开**设置 → 机器人 → Haiku Assistant → {settings}**，填写密钥后再提问。"],
    rejected: ["{service} API 密钥无效", "{service} 没有接受已保存的密钥：它可能填错了、已被删除，或无权使用这个模型。请在**设置 → 机器人 → Haiku Assistant → {settings}**里检查。"],
    credit: ["{service} 账户余额不足", "{service} 拒绝了请求：余额用完了，或密钥到了额度上限。请在 **{where}** 充值后再提问。"],
    balance: ["你的 NextOffy AI 余额不足", "余额不够回答这个问题。密钥的“额度”只是最多能花多少，不是已充值的钱。\n\n**[去充值]({balance})**\n\n充值后再问一次即可，密钥不用更换。"],
    limit: ["这个密钥已到额度上限", "你在 NextOffy 给这个密钥设置的额度已经用完。\n\n**[去修改额度]({keys})**\n\n点密钥旁边的**修改**，调高**额度**，然后再问一次。"],
    busy: ["请求过于频繁", "{service} 正在限制你的密钥的请求次数，请一分钟后再试。"],
    failed: ["无法回答", "出了点问题，请重试。"],
    settings: "服务商设置",
  },
  ja: {
    missing: ["{service} API キーがありません", "Haiku Assistant はご自身の {service} API キーを使いますが、まだ保存されていません。**設定 → ボット → Haiku Assistant → {settings}** でキーを追加してから、もう一度質問してください。"],
    rejected: ["{service} API キーが拒否されました", "保存されたキーを {service} が受け付けませんでした。間違っているか、削除されたか、このモデルを使えない可能性があります。**設定 → ボット → Haiku Assistant → {settings}** で確認してください。"],
    credit: ["{service} アカウントの残高がありません", "{service} がリクエストを拒否しました。残高がないか、キーが上限に達しています。**{where}** でチャージしてから、もう一度質問してください。"],
    balance: ["NextOffy AI の残高が不足しています", "回答に必要な残高がありません。キーの「利用上限」は使える金額の上限で、チャージ済みの残高ではありません。\n\n**[残高をチャージ]({balance})**\n\nチャージ後にもう一度質問してください。キーはそのまま使えます。"],
    limit: ["このキーは利用上限に達しました", "NextOffy でこのキーに設定した上限を使い切りました。\n\n**[上限を変更]({keys})**\n\nキーの横の**編集**で**利用上限**を上げてから、もう一度質問してください。"],
    busy: ["リクエストが多すぎます", "{service} が現在このキーのリクエストを制限しています。1 分ほど後にもう一度お試しください。"],
    failed: ["回答できません", "問題が発生しました。もう一度お試しください。"],
    settings: "プロバイダー設定",
  },
  ko: {
    missing: ["{service} API 키가 없습니다", "Haiku Assistant는 본인의 {service} API 키로 작동하는데 저장된 키가 없습니다. **설정 → 봇 → Haiku Assistant → {settings}**을 열어 키를 추가한 뒤 다시 질문하세요."],
    rejected: ["{service} API 키가 거부되었습니다", "{service}에서 저장된 키를 받아들이지 않았습니다. 키가 틀렸거나 삭제되었거나 이 모델을 사용할 권한이 없을 수 있습니다. **설정 → 봇 → Haiku Assistant → {settings}**에서 확인하세요."],
    credit: ["{service} 계정에 크레딧이 없습니다", "{service}에서 요청을 거부했습니다. 잔액이 없거나 키가 한도에 도달했습니다. **{where}**에서 충전한 뒤 다시 질문하세요."],
    balance: ["NextOffy AI 잔액이 부족합니다", "답변에 필요한 잔액이 없습니다. 키의 지출 한도는 최대로 쓸 수 있는 금액일 뿐, 충전된 잔액이 아닙니다.\n\n**[잔액 충전]({balance})**\n\n충전한 뒤 다시 질문하세요. 키는 그대로 사용하면 됩니다."],
    limit: ["이 키가 지출 한도에 도달했습니다", "NextOffy에서 이 키에 설정한 한도를 모두 사용했습니다.\n\n**[한도 변경]({keys})**\n\n키 옆의 **편집**에서 **지출 한도**를 올린 뒤 다시 질문하세요."],
    busy: ["요청이 너무 많습니다", "지금 {service}에서 이 키의 요청 수를 제한하고 있습니다. 1분 후에 다시 시도하세요."],
    failed: ["답할 수 없습니다", "문제가 발생했습니다. 다시 시도하세요."],
    settings: "제공업체 설정",
  },
  es: {
    missing: ["Falta la clave API de {service}", "Haiku Assistant funciona con tu propia clave API de {service} y no hay ninguna guardada. Abre **Ajustes → Bots → Haiku Assistant → {settings}**, añade tu clave y vuelve a preguntar."],
    rejected: ["{service} rechazó tu clave API", "{service} no aceptó la clave guardada: puede ser incorrecta, estar eliminada o no tener acceso a este modelo. Revísala en **Ajustes → Bots → Haiku Assistant → {settings}**."],
    credit: ["Tu cuenta de {service} no tiene saldo", "{service} rechazó la solicitud: no queda saldo o la clave ha llegado a su límite. Recarga en **{where}** y vuelve a preguntar."],
    balance: ["Tu saldo de IA de NextOffy está agotado", "No queda saldo suficiente para responder. El límite de gasto de una clave es solo lo máximo que puede gastar, no saldo.\n\n**[Recargar saldo]({balance})**\n\nDespués vuelve a preguntar. Tu clave sigue siendo la misma."],
    limit: ["Esta clave ha llegado a su límite de gasto", "Se ha agotado el límite que pusiste a esta clave en NextOffy.\n\n**[Cambiar el límite]({keys})**\n\nPulsa **Editar** junto a la clave, sube su **Límite de gasto** y vuelve a preguntar."],
    busy: ["Demasiadas solicitudes", "{service} está limitando las solicitudes con tu clave. Inténtalo de nuevo en un minuto."],
    failed: ["No se puede responder", "Algo salió mal. Inténtalo de nuevo."],
    settings: "Ajustes del proveedor",
  },
  fr: {
    missing: ["Aucune clé API {service}", "Haiku Assistant fonctionne avec votre propre clé API {service}, et aucune n’est enregistrée. Ouvrez **Réglages → Bots → Haiku Assistant → {settings}**, ajoutez votre clé, puis reposez votre question."],
    rejected: ["Votre clé API {service} a été refusée", "{service} n’a pas accepté la clé enregistrée : elle est peut-être erronée, supprimée ou sans accès à ce modèle. Vérifiez-la dans **Réglages → Bots → Haiku Assistant → {settings}**."],
    credit: ["Votre compte {service} n’a plus de crédit", "{service} a refusé la demande : le solde est épuisé ou la clé a atteint sa limite. Rechargez sur **{where}**, puis reposez votre question."],
    balance: ["Votre solde IA NextOffy est épuisé", "Il ne reste pas assez de solde pour répondre. Le plafond de dépense d’une clé est seulement le maximum qu’elle peut dépenser, pas du crédit.\n\n**[Recharger le solde]({balance})**\n\nReposez ensuite votre question. Votre clé reste la même."],
    limit: ["Cette clé a atteint son plafond de dépense", "Le plafond que vous avez fixé pour cette clé sur NextOffy est atteint.\n\n**[Modifier le plafond]({keys})**\n\nChoisissez **Modifier** à côté de la clé, augmentez son **Plafond de dépense**, puis reposez votre question."],
    busy: ["Trop de demandes", "{service} limite actuellement les demandes avec votre clé. Réessayez dans une minute."],
    failed: ["Impossible de répondre", "Un problème est survenu. Veuillez réessayer."],
    settings: "Réglages du fournisseur",
  },
  de: {
    missing: ["Kein {service}-API-Schlüssel", "Haiku Assistant arbeitet mit deinem eigenen {service}-API-Schlüssel, und es ist keiner gespeichert. Öffne **Einstellungen → Bots → Haiku Assistant → {settings}**, füge deinen Schlüssel hinzu und frag noch einmal."],
    rejected: ["Dein {service}-API-Schlüssel wurde abgelehnt", "{service} hat den gespeicherten Schlüssel nicht akzeptiert: Vielleicht ist er falsch, gelöscht oder hat keinen Zugriff auf dieses Modell. Prüfe ihn unter **Einstellungen → Bots → Haiku Assistant → {settings}**."],
    credit: ["Dein {service}-Konto hat kein Guthaben", "{service} hat die Anfrage abgelehnt: Das Guthaben ist aufgebraucht, oder der Schlüssel hat sein Limit erreicht. Lade unter **{where}** auf und frag noch einmal."],
    balance: ["Dein NextOffy-KI-Guthaben ist aufgebraucht", "Das Guthaben reicht für eine Antwort nicht aus. Das Ausgabenlimit eines Schlüssels ist nur der Höchstbetrag, kein Guthaben.\n\n**[Guthaben aufladen]({balance})**\n\nFrag danach noch einmal. Dein Schlüssel bleibt derselbe."],
    limit: ["Dieser Schlüssel hat sein Ausgabenlimit erreicht", "Das Limit, das du auf NextOffy für diesen Schlüssel festgelegt hast, ist aufgebraucht.\n\n**[Limit ändern]({keys})**\n\nWähle neben dem Schlüssel **Bearbeiten**, erhöhe sein **Ausgabenlimit** und frag noch einmal."],
    busy: ["Zu viele Anfragen", "{service} begrenzt gerade die Anfragen mit deinem Schlüssel. Bitte versuche es in einer Minute noch einmal."],
    failed: ["Keine Antwort möglich", "Etwas ist schiefgelaufen. Bitte versuche es noch einmal."],
    settings: "Anbietereinstellungen",
  },
  it: {
    missing: ["Nessuna chiave API {service}", "Haiku Assistant usa la tua chiave API {service} e non ne è salvata nessuna. Apri **Impostazioni → Bot → Haiku Assistant → {settings}**, aggiungi la chiave e chiedi di nuovo."],
    rejected: ["La tua chiave API {service} è stata rifiutata", "{service} non ha accettato la chiave salvata: potrebbe essere errata, eliminata o senza accesso a questo modello. Controllala in **Impostazioni → Bot → Haiku Assistant → {settings}**."],
    credit: ["Il tuo account {service} non ha credito", "{service} ha rifiutato la richiesta: il saldo è esaurito o la chiave ha raggiunto il limite. Ricarica su **{where}**, poi chiedi di nuovo."],
    balance: ["Il tuo saldo IA NextOffy è esaurito", "Non c’è saldo sufficiente per rispondere. Il limite di spesa di una chiave è solo il massimo che può spendere, non credito.\n\n**[Ricarica il saldo]({balance})**\n\nPoi chiedi di nuovo. La tua chiave resta la stessa."],
    limit: ["Questa chiave ha raggiunto il limite di spesa", "Il limite che hai impostato per questa chiave su NextOffy è esaurito.\n\n**[Cambia il limite]({keys})**\n\nScegli **Modifica** accanto alla chiave, aumenta il suo **Limite di spesa**, poi chiedi di nuovo."],
    busy: ["Troppe richieste", "{service} sta limitando le richieste con la tua chiave. Riprova tra un minuto."],
    failed: ["Impossibile rispondere", "Qualcosa è andato storto. Riprova."],
    settings: "Impostazioni del fornitore",
  },
};

/** No key is saved for the installation. */
export class MissingKey extends Error {
  constructor(service = "Anthropic") {
    super(`no ${service} key is saved`);
    this.service = service;
  }
}

/** The language of a text, as far as its letters tell (events carry none). */
export function languageOf(text) {
  const value = String(text ?? "");
  if (/[\u3040-\u30ff]/.test(value)) return "ja";
  if (/[\u4e00-\u9fff]/.test(value)) return "zh";
  if (/[\uac00-\ud7a3]/.test(value)) return "ko";
  if (/[¿¡ñ]/i.test(value) || /\b(qué|cuál|cómo|dónde|cuándo|quién|mañana|reunión|tengo|hoy)\b/i.test(value)) return "es";
  if (/ç|\b(je|quel(le)?s?|est-ce|rappelle|demain|aujourd|réunion|dans|moi|vous)\b/i.test(value)) return "fr";
  if (/ß|\b(ich|wann|wie|wer|morgen|heute|erinnere?|meine?|nicht|habe|bitte|und)\b/i.test(value)) return "de";
  if (/\b(che|cosa|domani|oggi|ricordami|riunion[ei]|quando|sono|miei|ho|della?)\b/i.test(value)) return "it";
  return "en";
}

/** Which message an error calls for. */
export function errorKind(error) {
  if (error instanceof MissingKey) return "missing";
  // NextOffy says which of the two it is.
  if (error?.code === "balance_empty") return "balance";
  if (error?.code === "key_limit_reached") return "limit";
  if (error?.status === 402 || (error?.status === 400 && /credit balance/i.test(error.message))) return "credit";
  if ([401, 403].includes(error?.status) || error?.code === "model_not_available") return "rejected";
  if (error?.status === 429) return "busy";
  return "failed";
}

/** Where each provider's balance is topped up. */
const TOP_UP = { NextOffy: "my.nextoffy.com → AI", OpenAI: "platform.openai.com", Anthropic: "platform.claude.com" };
const BALANCE = "https://my.nextoffy.com/ai/balance", KEYS = "https://my.nextoffy.com/ai";

/** The card that tells the owner what went wrong. */
export function errorCard(error, language) {
  const t = TEXT[language] ?? TEXT.en;
  const [title, body] = t[errorKind(error)];
  const service = (error?.service ?? "Anthropic").replace(" (Claude)", "");
  const fill = (text) => text.replaceAll("{service}", service).replace("{where}", TOP_UP[service]).replace("{settings}", t.settings).replace("{balance}", BALANCE).replace("{keys}", KEYS);
  return `# ${fill(title)}\n\n${fill(body)}`;
}

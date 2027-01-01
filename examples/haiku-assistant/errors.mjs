// What the owner reads in NextOffy when the model they chose cannot be used: the
// bot has no key of its own, so each owner's key or balance does all the work.

import { stateMarkdown, stateOf, stateText } from "../bot-ai/setup.mjs";

const TEXT = {
  en: {
    missing: ["No {service} API key", "Haiku Assistant works with your own {service} API key, and none is saved. Open **Settings → Bots → Haiku Assistant → {settings}**, add your key and ask again."],
    rejected: ["Your {service} API key was refused", "{service} did not accept the saved key: it may be wrong, deleted or without access to this model. Check it in **Settings → Bots → Haiku Assistant → {settings}**."],
    model: ["This model is not available", "{service} does not offer the chosen model right now, or your key may not use it. Choose another in **Settings → Bots → Haiku Assistant → {settings}**."],
    credit: ["Your {service} account has no credit", "{service} refused the request: the balance is used up, or your spending limit is reached. Top up at **{where}**, then ask again."],
    busy: ["Too many requests", "{service} is limiting requests with your key right now. Please try again in a minute."],
    failed: ["Unable to answer", "Something went wrong. Please try again."],
    settings: "Provider settings",
  },
  zh: {
    missing: ["还没有 {service} API 密钥", "Haiku 助理使用你自己的 {service} API 密钥，目前没有保存密钥。请打开**设置 → 机器人 → Haiku Assistant → {settings}**，填写密钥后再提问。"],
    rejected: ["{service} API 密钥无效", "{service} 没有接受已保存的密钥：它可能填错了、已被删除，或无权使用这个模型。请在**设置 → 机器人 → Haiku Assistant → {settings}**里检查。"],
    model: ["这个模型暂时不能用", "{service} 目前不提供所选的模型，或你的密钥无权使用它。请在**设置 → 机器人 → Haiku Assistant → {settings}**里换一个。"],
    credit: ["{service} 账户余额不足", "{service} 拒绝了请求：余额用完了，或密钥到了额度上限。请在 **{where}** 充值后再提问。"],
    busy: ["请求过于频繁", "{service} 正在限制你的密钥的请求次数，请一分钟后再试。"],
    failed: ["无法回答", "出了点问题，请重试。"],
    settings: "服务商设置",
  },
  ja: {
    missing: ["{service} API キーがありません", "Haiku Assistant はご自身の {service} API キーを使いますが、まだ保存されていません。**設定 → ボット → Haiku Assistant → {settings}** でキーを追加してから、もう一度質問してください。"],
    rejected: ["{service} API キーが拒否されました", "保存されたキーを {service} が受け付けませんでした。間違っているか、削除されたか、このモデルを使えない可能性があります。**設定 → ボット → Haiku Assistant → {settings}** で確認してください。"],
    model: ["このモデルは利用できません", "選択したモデルを {service} が現在提供していないか、キーで使えない可能性があります。**設定 → ボット → Haiku Assistant → {settings}** で別のモデルを選んでください。"],
    credit: ["{service} アカウントの残高がありません", "{service} がリクエストを拒否しました。残高がないか、キーが上限に達しています。**{where}** でチャージしてから、もう一度質問してください。"],
    busy: ["リクエストが多すぎます", "{service} が現在このキーのリクエストを制限しています。1 分ほど後にもう一度お試しください。"],
    failed: ["回答できません", "問題が発生しました。もう一度お試しください。"],
    settings: "プロバイダー設定",
  },
  ko: {
    missing: ["{service} API 키가 없습니다", "Haiku Assistant는 본인의 {service} API 키로 작동하는데 저장된 키가 없습니다. **설정 → 봇 → Haiku Assistant → {settings}**을 열어 키를 추가한 뒤 다시 질문하세요."],
    rejected: ["{service} API 키가 거부되었습니다", "{service}에서 저장된 키를 받아들이지 않았습니다. 키가 틀렸거나 삭제되었거나 이 모델을 사용할 권한이 없을 수 있습니다. **설정 → 봇 → Haiku Assistant → {settings}**에서 확인하세요."],
    model: ["이 모델을 사용할 수 없습니다", "{service}에서 지금 선택한 모델을 제공하지 않거나, 키에 사용 권한이 없을 수 있습니다. **설정 → 봇 → Haiku Assistant → {settings}**에서 다른 모델을 선택하세요."],
    credit: ["{service} 계정에 크레딧이 없습니다", "{service}에서 요청을 거부했습니다. 잔액이 없거나 키가 한도에 도달했습니다. **{where}**에서 충전한 뒤 다시 질문하세요."],
    busy: ["요청이 너무 많습니다", "지금 {service}에서 이 키의 요청 수를 제한하고 있습니다. 1분 후에 다시 시도하세요."],
    failed: ["답할 수 없습니다", "문제가 발생했습니다. 다시 시도하세요."],
    settings: "제공업체 설정",
  },
  es: {
    missing: ["Falta la clave API de {service}", "Haiku Assistant funciona con tu propia clave API de {service} y no hay ninguna guardada. Abre **Ajustes → Bots → Haiku Assistant → {settings}**, añade tu clave y vuelve a preguntar."],
    rejected: ["{service} rechazó tu clave API", "{service} no aceptó la clave guardada: puede ser incorrecta, estar eliminada o no tener acceso a este modelo. Revísala en **Ajustes → Bots → Haiku Assistant → {settings}**."],
    model: ["Este modelo no está disponible", "{service} no ofrece ahora el modelo elegido, o tu clave no puede usarlo. Elige otro en **Ajustes → Bots → Haiku Assistant → {settings}**."],
    credit: ["Tu cuenta de {service} no tiene saldo", "{service} rechazó la solicitud: no queda saldo o la clave ha llegado a su límite. Recarga en **{where}** y vuelve a preguntar."],
    busy: ["Demasiadas solicitudes", "{service} está limitando las solicitudes con tu clave. Inténtalo de nuevo en un minuto."],
    failed: ["No se puede responder", "Algo salió mal. Inténtalo de nuevo."],
    settings: "Ajustes del proveedor",
  },
  fr: {
    missing: ["Aucune clé API {service}", "Haiku Assistant fonctionne avec votre propre clé API {service}, et aucune n’est enregistrée. Ouvrez **Réglages → Bots → Haiku Assistant → {settings}**, ajoutez votre clé, puis reposez votre question."],
    rejected: ["Votre clé API {service} a été refusée", "{service} n’a pas accepté la clé enregistrée : elle est peut-être erronée, supprimée ou sans accès à ce modèle. Vérifiez-la dans **Réglages → Bots → Haiku Assistant → {settings}**."],
    model: ["Ce modèle n’est pas disponible", "{service} ne propose pas le modèle choisi pour le moment, ou votre clé n’y a pas accès. Choisissez-en un autre dans **Réglages → Bots → Haiku Assistant → {settings}**."],
    credit: ["Votre compte {service} n’a plus de crédit", "{service} a refusé la demande : le solde est épuisé ou la clé a atteint sa limite. Rechargez sur **{where}**, puis reposez votre question."],
    busy: ["Trop de demandes", "{service} limite actuellement les demandes avec votre clé. Réessayez dans une minute."],
    failed: ["Impossible de répondre", "Un problème est survenu. Veuillez réessayer."],
    settings: "Réglages du fournisseur",
  },
  de: {
    missing: ["Kein {service}-API-Schlüssel", "Haiku Assistant arbeitet mit deinem eigenen {service}-API-Schlüssel, und es ist keiner gespeichert. Öffne **Einstellungen → Bots → Haiku Assistant → {settings}**, füge deinen Schlüssel hinzu und frag noch einmal."],
    rejected: ["Dein {service}-API-Schlüssel wurde abgelehnt", "{service} hat den gespeicherten Schlüssel nicht akzeptiert: Vielleicht ist er falsch, gelöscht oder hat keinen Zugriff auf dieses Modell. Prüfe ihn unter **Einstellungen → Bots → Haiku Assistant → {settings}**."],
    model: ["Dieses Modell ist nicht verfügbar", "{service} bietet das gewählte Modell gerade nicht an, oder dein Schlüssel darf es nicht nutzen. Wähle ein anderes unter **Einstellungen → Bots → Haiku Assistant → {settings}**."],
    credit: ["Dein {service}-Konto hat kein Guthaben", "{service} hat die Anfrage abgelehnt: Das Guthaben ist aufgebraucht, oder der Schlüssel hat sein Limit erreicht. Lade unter **{where}** auf und frag noch einmal."],
    busy: ["Zu viele Anfragen", "{service} begrenzt gerade die Anfragen mit deinem Schlüssel. Bitte versuche es in einer Minute noch einmal."],
    failed: ["Keine Antwort möglich", "Etwas ist schiefgelaufen. Bitte versuche es noch einmal."],
    settings: "Anbietereinstellungen",
  },
  it: {
    missing: ["Nessuna chiave API {service}", "Haiku Assistant usa la tua chiave API {service} e non ne è salvata nessuna. Apri **Impostazioni → Bot → Haiku Assistant → {settings}**, aggiungi la chiave e chiedi di nuovo."],
    rejected: ["La tua chiave API {service} è stata rifiutata", "{service} non ha accettato la chiave salvata: potrebbe essere errata, eliminata o senza accesso a questo modello. Controllala in **Impostazioni → Bot → Haiku Assistant → {settings}**."],
    model: ["Questo modello non è disponibile", "{service} non offre al momento il modello scelto, o la tua chiave non può usarlo. Scegline un altro in **Impostazioni → Bot → Haiku Assistant → {settings}**."],
    credit: ["Il tuo account {service} non ha credito", "{service} ha rifiutato la richiesta: il saldo è esaurito o la chiave ha raggiunto il limite. Ricarica su **{where}**, poi chiedi di nuovo."],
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
  // NextOffy says what keeps the bot from using the balance.
  if (stateOf(error)) return stateOf(error);
  if (error?.status === 402 || (error?.status === 400 && /credit balance/i.test(error.message))) return "credit";
  if (error?.code === "model_not_available") return "model";
  // Not about a key: there may be none.
  if (["invalid_pass", "bot_not_allowed"].includes(error?.code)) return "failed";
  if ([401, 403].includes(error?.status)) return "rejected";
  if (error?.status === 429) return "busy";
  return "failed";
}

/** Where each provider's balance is topped up. */
const TOP_UP = { NextOffy: "my.nextoffy.com → AI", OpenAI: "platform.openai.com", Anthropic: "platform.claude.com" };
const BOT = "Haiku Assistant";

/** The card that tells the owner what went wrong. */
export function errorCard(error, language) {
  const t = TEXT[language] ?? TEXT.en;
  const state = stateOf(error);
  if (state) return `# ${stateText(language, state, BOT).title}\n\n${stateMarkdown(language, state, BOT)}`;
  const [title, body] = t[errorKind(error)];
  const service = (error?.service ?? "Anthropic").replace(" (Claude)", "");
  const fill = (text) => text.replaceAll("{service}", service).replace("{where}", TOP_UP[service]).replace("{settings}", t.settings);
  return `# ${fill(title)}\n\n${fill(body)}`;
}

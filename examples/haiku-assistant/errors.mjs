// What the owner reads in NextOffy when Claude cannot be used: the bot has no
// key of its own, so each owner's key does all the work.

const TEXT = {
  en: {
    missing: ["No Anthropic API key", "Haiku Assistant works with your own Anthropic API key, and none is saved. Open **Settings → Bots → Haiku Assistant → {settings}**, add your key and ask again."],
    rejected: ["Your Anthropic API key was refused", "Anthropic did not accept the saved key: it may be wrong, deleted or without access to this model. Check it in **Settings → Bots → Haiku Assistant → {settings}**."],
    credit: ["Your Anthropic account has no credit", "Anthropic refused the request because of the account's balance. Add credit in the Claude Console, then ask again."],
    busy: ["Too many requests", "Anthropic is limiting requests with your key right now. Please try again in a minute."],
    failed: ["Unable to answer", "Something went wrong. Please try again."],
    settings: "Provider settings",
  },
  zh: {
    missing: ["还没有 Anthropic API 密钥", "Haiku 助理使用你自己的 Anthropic API 密钥，目前没有保存密钥。请打开**设置 → 机器人 → Haiku Assistant → {settings}**，填写密钥后再提问。"],
    rejected: ["Anthropic API 密钥无效", "Anthropic 没有接受已保存的密钥：它可能填错了、已被删除，或无权使用这个模型。请在**设置 → 机器人 → Haiku Assistant → {settings}**里检查。"],
    credit: ["Anthropic 账户余额不足", "Anthropic 因账户余额拒绝了请求。请在 Claude Console 充值后再提问。"],
    busy: ["请求过于频繁", "Anthropic 正在限制你的密钥的请求次数，请一分钟后再试。"],
    failed: ["无法回答", "出了点问题，请重试。"],
    settings: "服务商设置",
  },
  ja: {
    missing: ["Anthropic API キーがありません", "Haiku Assistant はご自身の Anthropic API キーを使いますが、まだ保存されていません。**設定 → ボット → Haiku Assistant → {settings}** でキーを追加してから、もう一度質問してください。"],
    rejected: ["Anthropic API キーが拒否されました", "保存されたキーを Anthropic が受け付けませんでした。間違っているか、削除されたか、このモデルを使えない可能性があります。**設定 → ボット → Haiku Assistant → {settings}** で確認してください。"],
    credit: ["Anthropic アカウントの残高がありません", "残高が原因で Anthropic がリクエストを拒否しました。Claude Console で追加してから、もう一度質問してください。"],
    busy: ["リクエストが多すぎます", "Anthropic が現在このキーのリクエストを制限しています。1 分ほど後にもう一度お試しください。"],
    failed: ["回答できません", "問題が発生しました。もう一度お試しください。"],
    settings: "プロバイダー設定",
  },
  ko: {
    missing: ["Anthropic API 키가 없습니다", "Haiku Assistant는 본인의 Anthropic API 키로 작동하는데 저장된 키가 없습니다. **설정 → 봇 → Haiku Assistant → {settings}**을 열어 키를 추가한 뒤 다시 질문하세요."],
    rejected: ["Anthropic API 키가 거부되었습니다", "Anthropic이 저장된 키를 받아들이지 않았습니다. 키가 틀렸거나 삭제되었거나 이 모델을 사용할 권한이 없을 수 있습니다. **설정 → 봇 → Haiku Assistant → {settings}**에서 확인하세요."],
    credit: ["Anthropic 계정에 크레딧이 없습니다", "계정 잔액 때문에 Anthropic이 요청을 거부했습니다. Claude Console에서 충전한 뒤 다시 질문하세요."],
    busy: ["요청이 너무 많습니다", "지금 Anthropic이 이 키의 요청 수를 제한하고 있습니다. 1분 후에 다시 시도하세요."],
    failed: ["답할 수 없습니다", "문제가 발생했습니다. 다시 시도하세요."],
    settings: "제공업체 설정",
  },
  es: {
    missing: ["Falta la clave API de Anthropic", "Haiku Assistant funciona con tu propia clave API de Anthropic y no hay ninguna guardada. Abre **Ajustes → Bots → Haiku Assistant → {settings}**, añade tu clave y vuelve a preguntar."],
    rejected: ["Anthropic rechazó tu clave API", "Anthropic no aceptó la clave guardada: puede ser incorrecta, estar eliminada o no tener acceso a este modelo. Revísala en **Ajustes → Bots → Haiku Assistant → {settings}**."],
    credit: ["Tu cuenta de Anthropic no tiene saldo", "Anthropic rechazó la solicitud por el saldo de la cuenta. Añade saldo en Claude Console y vuelve a preguntar."],
    busy: ["Demasiadas solicitudes", "Anthropic está limitando las solicitudes con tu clave. Inténtalo de nuevo en un minuto."],
    failed: ["No se puede responder", "Algo salió mal. Inténtalo de nuevo."],
    settings: "Ajustes del proveedor",
  },
  fr: {
    missing: ["Aucune clé API Anthropic", "Haiku Assistant fonctionne avec votre propre clé API Anthropic, et aucune n’est enregistrée. Ouvrez **Réglages → Bots → Haiku Assistant → {settings}**, ajoutez votre clé, puis reposez votre question."],
    rejected: ["Votre clé API Anthropic a été refusée", "Anthropic n’a pas accepté la clé enregistrée : elle est peut-être erronée, supprimée ou sans accès à ce modèle. Vérifiez-la dans **Réglages → Bots → Haiku Assistant → {settings}**."],
    credit: ["Votre compte Anthropic n’a plus de crédit", "Anthropic a refusé la demande en raison du solde du compte. Ajoutez du crédit dans la Claude Console, puis reposez votre question."],
    busy: ["Trop de demandes", "Anthropic limite actuellement les demandes avec votre clé. Réessayez dans une minute."],
    failed: ["Impossible de répondre", "Un problème est survenu. Veuillez réessayer."],
    settings: "Réglages du fournisseur",
  },
  de: {
    missing: ["Kein Anthropic-API-Schlüssel", "Haiku Assistant arbeitet mit deinem eigenen Anthropic-API-Schlüssel, und es ist keiner gespeichert. Öffne **Einstellungen → Bots → Haiku Assistant → {settings}**, füge deinen Schlüssel hinzu und frag noch einmal."],
    rejected: ["Dein Anthropic-API-Schlüssel wurde abgelehnt", "Anthropic hat den gespeicherten Schlüssel nicht akzeptiert: Vielleicht ist er falsch, gelöscht oder hat keinen Zugriff auf dieses Modell. Prüfe ihn unter **Einstellungen → Bots → Haiku Assistant → {settings}**."],
    credit: ["Dein Anthropic-Konto hat kein Guthaben", "Anthropic hat die Anfrage wegen des Kontostands abgelehnt. Lade in der Claude Console Guthaben auf und frag noch einmal."],
    busy: ["Zu viele Anfragen", "Anthropic begrenzt gerade die Anfragen mit deinem Schlüssel. Bitte versuche es in einer Minute noch einmal."],
    failed: ["Keine Antwort möglich", "Etwas ist schiefgelaufen. Bitte versuche es noch einmal."],
    settings: "Anbietereinstellungen",
  },
  it: {
    missing: ["Nessuna chiave API Anthropic", "Haiku Assistant usa la tua chiave API Anthropic e non ne è salvata nessuna. Apri **Impostazioni → Bot → Haiku Assistant → {settings}**, aggiungi la chiave e chiedi di nuovo."],
    rejected: ["La tua chiave API Anthropic è stata rifiutata", "Anthropic non ha accettato la chiave salvata: potrebbe essere errata, eliminata o senza accesso a questo modello. Controllala in **Impostazioni → Bot → Haiku Assistant → {settings}**."],
    credit: ["Il tuo account Anthropic non ha credito", "Anthropic ha rifiutato la richiesta per il saldo dell’account. Aggiungi credito nella Claude Console, poi chiedi di nuovo."],
    busy: ["Troppe richieste", "Anthropic sta limitando le richieste con la tua chiave. Riprova tra un minuto."],
    failed: ["Impossibile rispondere", "Qualcosa è andato storto. Riprova."],
    settings: "Impostazioni del fornitore",
  },
};

/** No key is saved for the installation. */
export class MissingKey extends Error {
  constructor() {
    super("no Anthropic key is saved");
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
  if (error?.status === 402 || (error?.status === 400 && /credit balance/i.test(error.message))) return "credit";
  if (error?.status === 401 || error?.status === 403) return "rejected";
  if (error?.status === 429) return "busy";
  return "failed";
}

/** The card that tells the owner what went wrong. */
export function errorCard(error, language) {
  const t = TEXT[language] ?? TEXT.en;
  const [title, body] = t[errorKind(error)];
  return `# ${title}\n\n${body.replace("{settings}", t.settings)}`;
}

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
  "zh-TW": {
    missing: ["還沒有 Anthropic API 金鑰", "Haiku 助理使用你自己的 Anthropic API 金鑰，目前沒有儲存金鑰。請開啟**設定 → 機器人 → Haiku Assistant → {settings}**，填寫金鑰後再提問。"],
    rejected: ["Anthropic API 金鑰無效", "Anthropic 沒有接受已儲存的金鑰：它可能填錯了、已被刪除，或無權使用這個模型。請在**設定 → 機器人 → Haiku Assistant → {settings}**裡檢查。"],
    credit: ["Anthropic 帳戶餘額不足", "Anthropic 因帳戶餘額拒絕了請求。請在 Claude Console 儲值後再提問。"],
    busy: ["請求過於頻繁", "Anthropic 正在限制你的金鑰的請求次數，請一分鐘後再試。"],
    failed: ["無法回答", "發生問題，請重試。"],
    settings: "服務商設定",
  },
  ja: {
    missing: ["Anthropic API キーがありません", "Haiku Assistant はご自身の Anthropic API キーを使いますが、まだ保存されていません。**設定 → ボット → Haiku Assistant → {settings}** でキーを追加してから、もう一度質問してください。"],
    rejected: ["Anthropic API キーが拒否されました", "保存されたキーを Anthropic が受け付けませんでした。間違っているか、削除されたか、このモデルを使えない可能性があります。**設定 → ボット → Haiku Assistant → {settings}** で確認してください。"],
    credit: ["Anthropic アカウントの残高がありません", "残高が原因で Anthropic がリクエストを拒否しました。Claude Console で追加してから、もう一度質問してください。"],
    busy: ["リクエストが多すぎます", "Anthropic が現在このキーのリクエストを制限しています。1 分ほど後にもう一度お試しください。"],
    failed: ["回答できません", "問題が発生しました。もう一度お試しください。"],
    settings: "プロバイダー設定",
  },
  es: {
    missing: ["Falta la clave API de Anthropic", "Haiku Assistant funciona con tu propia clave API de Anthropic y no hay ninguna guardada. Abre **Ajustes → Bots → Haiku Assistant → {settings}**, añade tu clave y vuelve a preguntar."],
    rejected: ["Anthropic rechazó tu clave API", "Anthropic no aceptó la clave guardada: puede ser incorrecta, estar eliminada o no tener acceso a este modelo. Revísala en **Ajustes → Bots → Haiku Assistant → {settings}**."],
    credit: ["Tu cuenta de Anthropic no tiene saldo", "Anthropic rechazó la solicitud por el saldo de la cuenta. Añade saldo en Claude Console y vuelve a preguntar."],
    busy: ["Demasiadas solicitudes", "Anthropic está limitando las solicitudes con tu clave. Inténtalo de nuevo en un minuto."],
    failed: ["No se puede responder", "Algo salió mal. Inténtalo de nuevo."],
    settings: "Ajustes del proveedor",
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
  if (/[\u4e00-\u9fff]/.test(value)) return /[這個麼嗎們說誰會時為對開關請問題後來還沒讓點]/.test(value) ? "zh-TW" : "zh";
  if (/[¿¡ñ]/i.test(value) || /\b(qué|cuál|cómo|dónde|cuándo|quién|mañana|reunión|tengo|hoy)\b/i.test(value)) return "es";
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

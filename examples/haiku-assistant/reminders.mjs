// Reminders the owner asks for, kept in their NextOffy calendar.
//
// A time is counted from now ("in 30 seconds", "in 5 days") and written in
// UTC, or a clock time ("every day at 8") and written in the owner's time
// zone, so it stays at 8 when the clocks change. Clock times need the zone
// (clock.mjs). NextOffy shows each reminder in the time of the owner's device
// and alerts them, also when this bot is not running.
//
// Nothing is saved until the owner presses the button on the card. What the
// card proposes waits on disk, sealed, for a day (`Proposals`).

import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { instant, localTime } from "./clock.mjs";
import { open, seal } from "./settings-store.mjs";

const SECOND = 1000;
const DAY = 86_400_000;
/** The shortest ahead, in seconds: NextOffy needs up to 10 to notice a new reminder. */
const MIN_SECONDS = 10;
/** The longest ahead: the calendar is read a year at a time. */
const MAX_SECONDS = 365 * 86_400;
/** Up to here the time runs from the owner's confirmation, not their question. */
const SHORT = 300;
/** Changes on one card. */
const MAX_PROPOSED = 5;
const CLOCK = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const TEXT = {
  en: {
    ask: ["Create this reminder?", "Save these reminders?"], change: "Change this reminder?", cancel: "Cancel this reminder?",
    counting: "The time starts when you press the button.",
    pending: "Not saved yet. Press the button to confirm.",
    yes: { create: "Create", change: "Change", cancel: "Cancel the reminder", mixed: "Confirm" }, no: "No thanks",
    done: { create: "Reminder created", change: "Reminder changed", cancel: "Reminder canceled", mixed: "Done" },
    line: { create: "", change: "Change: ", cancel: "Cancel: " },
    later: "{n} later", every: "then every {n}", on: "every {n}", stays: "time unchanged",
    until: "until {d}", most: "until {d} (a year at most)",
    skipped: ["Nothing was changed", "You chose not to save it."],
    past: "The time has already passed, so it was not saved.",
    gone: "It is no longer in your calendar.",
    failed: "It could not be saved. Check your calendar, then ask again.",
    problem: "Not everything was saved",
    expired: ["This request has expired", "Nothing was changed. Please ask again."],
    permission: ["Install Haiku Assistant again first", "Reminders need a new permission: to save to your calendar. In **Settings → Bots**, uninstall Haiku Assistant, then install it again from the Bot Store. Uninstalling deletes your saved Anthropic key, so enter it again afterwards."],
  },
  zh: {
    ask: ["创建这个提醒？", "保存这些提醒？"], change: "修改这个提醒？", cancel: "取消这个提醒？",
    counting: "从你点按钮的那一刻开始计时。",
    pending: "还没有保存，请点按钮确认。",
    yes: { create: "创建", change: "修改", cancel: "取消提醒", mixed: "确认" }, no: "不用了",
    done: { create: "提醒已创建", change: "提醒已修改", cancel: "提醒已取消", mixed: "已完成" },
    line: { create: "", change: "修改：", cancel: "取消：" },
    later: "比原定时间晚 {n}", every: "之后每{n}一次", on: "每{n}", stays: "时间不变",
    until: "到{d}为止", most: "到{d}为止（最多一年）",
    skipped: ["没有改动", "你选择了不保存。"],
    past: "时间已经过了，所以没有保存。",
    gone: "它已经不在你的日历里了。",
    failed: "没能保存。请先看一下日历，再重新提问。",
    problem: "没有全部保存",
    expired: ["这个请求已过期", "没有任何改动，请重新提问。"],
    permission: ["请先重新安装 Haiku Assistant", "提醒功能需要一项新权限：写入你的日历。请在**设置 → 机器人**里卸载 Haiku Assistant，再从 Bot 商店重新安装。卸载会删除已保存的 Anthropic 密钥，装好后需要重新填写。"],
  },
  ja: {
    ask: ["このリマインダーを作成しますか？", "これらのリマインダーを保存しますか？"], change: "このリマインダーを変更しますか？", cancel: "このリマインダーを取り消しますか？",
    counting: "ボタンを押した時点から数えます。",
    pending: "まだ保存されていません。ボタンを押して確認してください。",
    yes: { create: "作成", change: "変更", cancel: "リマインダーを取り消す", mixed: "確認" }, no: "やめる",
    done: { create: "リマインダーを作成しました", change: "リマインダーを変更しました", cancel: "リマインダーを取り消しました", mixed: "完了しました" },
    line: { create: "", change: "変更：", cancel: "取り消し：" },
    later: "予定より {n}遅く", every: "その後 {n}ごと", on: "毎週{n}", stays: "時刻はそのまま",
    until: "{d}まで", most: "{d}まで（最長1年）",
    skipped: ["変更はありません", "保存しないことを選びました。"],
    past: "時刻を過ぎているため、保存しませんでした。",
    gone: "カレンダーにはもうありません。",
    failed: "保存できませんでした。カレンダーを確認してから、もう一度お試しください。",
    problem: "一部は保存されませんでした",
    expired: ["この依頼は期限切れです", "何も変更していません。もう一度お試しください。"],
    permission: ["先に Haiku Assistant を入れ直してください", "リマインダーには、カレンダーに保存するための新しい許可が必要です。**設定 → ボット**で Haiku Assistant をアンインストールし、ボットストアからもう一度インストールしてください。アンインストールすると保存済みの Anthropic キーが削除されるため、あとで入力し直してください。"],
  },
  ko: {
    ask: ["이 미리 알림을 만들까요?", "이 미리 알림들을 저장할까요?"], change: "이 미리 알림을 변경할까요?", cancel: "이 미리 알림을 취소할까요?",
    counting: "버튼을 누른 순간부터 시간을 셉니다.",
    pending: "아직 저장되지 않았습니다. 버튼을 눌러 확인하세요.",
    yes: { create: "만들기", change: "변경", cancel: "미리 알림 취소", mixed: "확인" }, no: "괜찮아요",
    done: { create: "미리 알림을 만들었습니다", change: "미리 알림을 변경했습니다", cancel: "미리 알림을 취소했습니다", mixed: "완료했습니다" },
    line: { create: "", change: "변경: ", cancel: "취소: " },
    later: "예정보다 {n} 늦게", every: "이후 {n}마다", on: "매주 {n}", stays: "시간은 그대로",
    until: "{d}까지", most: "{d}까지(최대 1년)",
    skipped: ["변경 사항이 없습니다", "저장하지 않기로 했습니다."],
    past: "이미 지난 시각이라 저장하지 않았습니다.",
    gone: "더 이상 캘린더에 없습니다.",
    failed: "저장할 수 없습니다. 캘린더를 확인한 뒤 다시 요청하세요.",
    problem: "일부가 저장되지 않았습니다",
    expired: ["만료된 요청입니다", "변경된 내용이 없습니다. 다시 요청하세요."],
    permission: ["먼저 Haiku Assistant를 다시 설치하세요", "미리 알림에는 캘린더에 저장하는 새 권한이 필요합니다. **설정 → 봇**에서 Haiku Assistant를 삭제한 뒤 봇 스토어에서 다시 설치하세요. 삭제하면 저장된 Anthropic 키도 지워지므로 다시 입력해야 합니다."],
  },
  es: {
    ask: ["¿Crear este recordatorio?", "¿Guardar estos recordatorios?"], change: "¿Cambiar este recordatorio?", cancel: "¿Cancelar este recordatorio?",
    counting: "El tiempo empieza a contar cuando pulsas el botón.",
    pending: "Aún no se ha guardado. Pulsa el botón para confirmar.",
    yes: { create: "Crear", change: "Cambiar", cancel: "Cancelar recordatorio", mixed: "Confirmar" }, no: "No, gracias",
    done: { create: "Recordatorio creado", change: "Recordatorio cambiado", cancel: "Recordatorio cancelado", mixed: "Hecho" },
    line: { create: "", change: "Cambiar: ", cancel: "Cancelar: " },
    later: "{n} más tarde de lo previsto", every: "después cada {n}", on: "cada {n}", stays: "misma hora",
    until: "hasta el {d}", most: "hasta el {d} (un año como máximo)",
    skipped: ["No se cambió nada", "Elegiste no guardarlo."],
    past: "La hora ya ha pasado, así que no se guardó.",
    gone: "Ya no está en tu calendario.",
    failed: "No se pudo guardar. Revisa tu calendario y vuelve a pedirlo.",
    problem: "No se guardó todo",
    expired: ["Esta petición ha caducado", "No se cambió nada. Vuelve a pedirlo."],
    permission: ["Primero vuelve a instalar Haiku Assistant", "Los recordatorios necesitan un permiso nuevo: guardar en tu calendario. En **Ajustes → Bots**, desinstala Haiku Assistant y vuelve a instalarlo desde la tienda de bots. Al desinstalarlo se borra tu clave de Anthropic, así que tendrás que introducirla otra vez."],
  },
  fr: {
    ask: ["Créer ce rappel ?", "Enregistrer ces rappels ?"], change: "Modifier ce rappel ?", cancel: "Annuler ce rappel ?",
    counting: "Le temps commence quand vous appuyez sur le bouton.",
    pending: "Pas encore enregistré. Appuyez sur le bouton pour confirmer.",
    yes: { create: "Créer", change: "Modifier", cancel: "Annuler le rappel", mixed: "Confirmer" }, no: "Non merci",
    done: { create: "Rappel créé", change: "Rappel modifié", cancel: "Rappel annulé", mixed: "Terminé" },
    line: { create: "", change: "Modifier : ", cancel: "Annuler : " },
    later: "{n} plus tard que prévu", every: "puis à intervalle de {n}", on: "chaque {n}", stays: "heure inchangée",
    until: "jusqu’au {d}", most: "jusqu’au {d} (un an au maximum)",
    skipped: ["Rien n’a été modifié", "Vous avez choisi de ne pas l’enregistrer."],
    past: "L’heure est déjà passée, il n’a donc pas été enregistré.",
    gone: "Il n’est plus dans votre calendrier.",
    failed: "L’enregistrement a échoué. Vérifiez votre calendrier, puis redemandez.",
    problem: "Tout n’a pas été enregistré",
    expired: ["Cette demande a expiré", "Rien n’a été modifié. Veuillez redemander."],
    permission: ["Réinstallez d’abord Haiku Assistant", "Les rappels nécessitent une nouvelle autorisation : enregistrer dans votre calendrier. Dans **Réglages → Bots**, désinstallez Haiku Assistant, puis réinstallez-le depuis le Bot Store. La désinstallation supprime votre clé Anthropic enregistrée : saisissez-la à nouveau ensuite."],
  },
  de: {
    ask: ["Diese Erinnerung erstellen?", "Diese Erinnerungen speichern?"], change: "Diese Erinnerung ändern?", cancel: "Diese Erinnerung löschen?",
    counting: "Die Zeit läuft ab dem Moment, in dem du auf die Taste tippst.",
    pending: "Noch nicht gespeichert. Tippe zum Bestätigen auf die Taste.",
    yes: { create: "Erstellen", change: "Ändern", cancel: "Erinnerung löschen", mixed: "Bestätigen" }, no: "Nein, danke",
    done: { create: "Erinnerung erstellt", change: "Erinnerung geändert", cancel: "Erinnerung gelöscht", mixed: "Fertig" },
    line: { create: "", change: "Ändern: ", cancel: "Löschen: " },
    later: "{n} später als geplant", every: "danach wiederholt, Abstand: {n}", on: "jeden {n}", stays: "Zeit unverändert",
    until: "bis {d}", most: "bis {d} (höchstens ein Jahr)",
    skipped: ["Nichts wurde geändert", "Du wolltest es nicht speichern."],
    past: "Die Zeit ist schon vorbei, deshalb wurde sie nicht gespeichert.",
    gone: "Sie ist nicht mehr in deinem Kalender.",
    failed: "Speichern fehlgeschlagen. Prüfe deinen Kalender und frag dann noch einmal.",
    problem: "Nicht alles wurde gespeichert",
    expired: ["Diese Anfrage ist abgelaufen", "Nichts wurde geändert. Bitte frag noch einmal."],
    permission: ["Installiere zuerst Haiku Assistant neu", "Erinnerungen brauchen ein neues Recht: in deinem Kalender speichern. Deinstalliere Haiku Assistant unter **Einstellungen → Bots** und installiere ihn dann im Bot Store neu. Beim Deinstallieren wird dein gespeicherter Anthropic-Schlüssel gelöscht, gib ihn danach also wieder ein."],
  },
  it: {
    ask: ["Creare questo promemoria?", "Salvare questi promemoria?"], change: "Modificare questo promemoria?", cancel: "Annullare questo promemoria?",
    counting: "Il tempo parte quando premi il pulsante.",
    pending: "Non ancora salvato. Premi il pulsante per confermare.",
    yes: { create: "Crea", change: "Modifica", cancel: "Annulla il promemoria", mixed: "Conferma" }, no: "No, grazie",
    done: { create: "Promemoria creato", change: "Promemoria modificato", cancel: "Promemoria annullato", mixed: "Fatto" },
    line: { create: "", change: "Modifica: ", cancel: "Annulla: " },
    later: "{n} più tardi del previsto", every: "poi ogni {n}", on: "ogni {n}", stays: "orario invariato",
    until: "fino al {d}", most: "fino al {d} (un anno al massimo)",
    skipped: ["Non è cambiato nulla", "Hai scelto di non salvarlo."],
    past: "L’orario è già passato, quindi non è stato salvato.",
    gone: "Non è più nel tuo calendario.",
    failed: "Impossibile salvare. Controlla il calendario, poi chiedi di nuovo.",
    problem: "Non tutto è stato salvato",
    expired: ["Questa richiesta è scaduta", "Non è cambiato nulla. Chiedi di nuovo."],
    permission: ["Prima reinstalla Haiku Assistant", "I promemoria richiedono una nuova autorizzazione: salvare nel tuo calendario. In **Impostazioni → Bot** disinstalla Haiku Assistant, poi installalo di nuovo dal Bot Store. La disinstallazione elimina la chiave Anthropic salvata, quindi inseriscila di nuovo."],
  },
};
const text = (language) => TEXT[language] ?? TEXT.en;
const card = ([title, body]) => `# ${title}\n\n${body}`;
export const permissionCard = (language) => card(text(language).permission);
export const expiredCard = (language) => card(text(language).expired);
export const skippedCard = (language) => card(text(language).skipped);

/** The owner has not allowed this version to save to their calendar. */
export class MissingPermission extends Error {
  constructor() {
    super("no permission to save to the calendar");
    this.name = "MissingPermission";
  }
}

const UNITS = [["day", 86_400], ["hour", 3600], ["minute", 60], ["second", 1]];

/** `1 hour, 30 minutes`, in the owner's language. */
export function duration(seconds, language) {
  const locale = TEXT[language] ? language : "en";
  let rest = seconds;
  const words = [];
  for (const [unit, size] of UNITS) {
    const value = Math.floor(rest / size);
    rest %= size;
    if (value) words.push(new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "long" }).format(value));
  }
  return words.join(/^(zh|ja|ko)/.test(locale) ? " " : ", ");
}

/** "in 10 minutes". */
function fromNow(seconds, language) {
  const locale = TEXT[language] ? language : "en";
  const [unit, size] = UNITS.find(([, length]) => seconds >= length);
  if (seconds % size === 0) return new Intl.RelativeTimeFormat(locale, { numeric: "always" }).format(seconds / size, unit);
  const length = duration(seconds, language);
  // "in 2 Tagen, 3 Stunden": German needs another case than `duration` gives.
  if (locale === "de") return `in ${duration(seconds, language).replace(/(Tag|Monat)e\b/g, "$1en")}`;
  return { zh: `${length}后`, ja: `${length}後`, ko: `${length} 후`, es: `dentro de ${length}`, fr: `dans ${length}`, it: `tra ${length}` }[locale] ?? `in ${length}`;
}

/** One line of plain text, with Markdown's characters escaped. */
const plain = (value) => value.replace(/[\\`*_[\]()#<>!|~]/g, "\\$&");

function title(value) {
  const line = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!line || Array.from(line).length > 120) throw new Error("A title of 1 to 120 characters is required.");
  return line;
}

/** Seconds from `{seconds, minutes, hours, days}`. Throws unless it is 10 seconds to a year. */
export function offset(value) {
  let total = 0;
  for (const [unit, size] of UNITS) {
    const amount = value?.[`${unit}s`] ?? 0;
    if (!Number.isInteger(amount) || amount < 0) throw new Error(`${unit}s must be a whole number, 0 or more.`);
    total += amount * size;
  }
  if (total < MIN_SECONDS || total > MAX_SECONDS) throw new Error(`Give a time from ${MIN_SECONDS} seconds to 365 days from now.`);
  return total;
}

/** The calendar's repeat rule, or `null`. */
function repeatRule(input) {
  const { repeat_every_days: days, repeat_weekdays: weekdays, repeat_every_months: months } = input;
  const given = [days, weekdays, months].filter((value) => value !== undefined && value !== null);
  if (!given.length) return null;
  if (given.length > 1) throw new Error("Give only one of repeat_every_days, repeat_weekdays and repeat_every_months.");
  const count = (value, most, name) => {
    if (!Number.isInteger(value) || value < 1 || value > most) throw new Error(`${name} must be 1 to ${most}.`);
    return value;
  };
  if (Array.isArray(weekdays)) {
    if (!weekdays.length || !weekdays.every((day) => Number.isInteger(day) && day >= 1 && day <= 7)) throw new Error("repeat_weekdays are numbers from 1 (Monday) to 7 (Sunday).");
    return { frequency: "weekly", interval: 1, weekdays: [...new Set(weekdays)].sort() };
  }
  if (weekdays !== undefined && weekdays !== null) throw new Error("repeat_weekdays must be a list.");
  return days !== undefined && days !== null ? { frequency: "daily", interval: count(days, 365, "repeat_every_days") }
    : { frequency: "monthly", interval: count(months, 12, "repeat_every_months") };
}

/**
 * How long it repeats: until the day the owner named, and a year at most. Only
 * what comes once a year goes on without an end, or it would come just once.
 * @param {string} first the first day, `YYYY-MM-DD`
 */
function bounded(rule, until, first) {
  if (!rule) {
    if (until !== undefined && until !== null) throw new Error("repeat_until is only for a repeated reminder.");
    return null;
  }
  const asked = until ?? null;
  if (asked !== null) {
    const day = typeof asked === "string" && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? Date.parse(`${asked}T00:00:00Z`) : Number.NaN;
    if (Number.isNaN(day) || new Date(day).toISOString().slice(0, 10) !== asked) throw new Error("repeat_until must be a date, YYYY-MM-DD.");
    if (asked < first) throw new Error(`repeat_until is before the first time, ${first}.`);
  }
  const yearly = rule.frequency === "yearly" || (rule.frequency === "monthly" ? rule.interval === 12 : rule.frequency === "daily" && rule.interval === 365);
  if (yearly) return asked ? { ...rule, until: asked } : rule;
  const end = new Date(`${first}T00:00:00Z`);
  end.setUTCFullYear(end.getUTCFullYear() + 1);
  const last = new Date(end - DAY).toISOString().slice(0, 10);
  return { ...rule, until: asked && asked < last ? asked : last };
}

/** The day a time falls on there. */
const dayOf = (change, asked, zone) => (change.local ?? localTime(asked + change.seconds * SECOND, zone ?? "UTC")).slice(0, 10);

const units = ["seconds", "minutes", "hours", "days"];

/** When: from now, or a clock time in the owner's `zone`. */
function when(input, { asked, now, zone, repeat }) {
  if (input.at === undefined || input.at === null) {
    if (repeat && repeat.frequency !== "daily") throw new Error("Repeating on weekdays or months needs `at`.");
    return { ...timed(offset(input), asked), ...(repeat && zone ? { zone } : {}) };
  }
  if (units.some((unit) => input[unit])) throw new Error("Give either `at` or a time from now, not both.");
  if (!zone) throw new Error("The owner's time zone is not known, so `at` cannot be used. Ask how long from now.");
  if (typeof input.at !== "string" || !CLOCK.test(input.at)) throw new Error("`at` must be YYYY-MM-DDTHH:MM.");
  let wall = Date.parse(`${input.at}Z`);
  if (Number.isNaN(wall) || !new Date(wall).toISOString().startsWith(input.at)) throw new Error("There is no such date or time.");
  // The first day it repeats on.
  while (repeat?.weekdays && !repeat.weekdays.includes(new Date(wall).getUTCDay() || 7)) wall += DAY;
  const local = new Date(wall).toISOString().slice(0, 19);
  const at = instant(local, zone);
  if (at < now + MIN_SECONDS * SECOND) throw new Error(`${local} is already past or too close: it is ${localTime(now, zone)} there. Use the next time the owner can mean, or ask.`);
  if (at > now + MAX_SECONDS * SECOND) throw new Error("Give a time within 365 days.");
  return { starts: utcSecond(at), local, zone };
}

/** The UTC second `seconds` after `from`, never early: `YYYY-MM-DDTHH:MM:SS`. */
export function utcSecond(from, seconds = 0) {
  return new Date(Math.ceil(from / SECOND + seconds) * SECOND).toISOString().slice(0, 19);
}

/** A time from now: a short one has no `starts` until the owner confirms. */
const timed = (seconds, asked) => ({ seconds, ...(seconds > SHORT ? { starts: utcSecond(asked, seconds) } : {}) });

/** When a UUIDv7 was made (the id of a calendar entry). */
const madeAt = (id) => Number.parseInt(id.replaceAll("-", "").slice(0, 12), 16);

/** The reminders this bot made that are still to come, newest first. */
export async function ownReminders(command, now) {
  const day = (at) => new Date(at).toISOString().slice(0, 10);
  // The calendar takes the dates of the entry's own zone: UTC, or another
  // one when the owner edited it.
  const { items } = await command("calendar.list", { from: day(now - DAY), until: day(now + 365 * DAY), kinds: ["reminder"] });
  const found = new Map();
  for (const item of items) {
    if (!item.created_by_you || item.completed || Date.parse(item.starts_at) <= now) continue;
    const known = found.get(item.id);
    if (!known || Date.parse(item.starts_at) < Date.parse(known.starts_at)) found.set(item.id, item);
  }
  return [...found.values()].sort((a, b) => madeAt(b.id) - madeAt(a.id));
}

/** For the model: to the second only when it is close. */
function due(milliseconds) {
  const seconds = Math.max(1, Math.round(milliseconds / SECOND));
  return fromNow(seconds > SHORT ? Math.round(seconds / 60) * 60 : seconds, "en");
}

/** The tools for one question; what they propose collects in `proposed`. */
export function reminderTools({ command, allowed, asked, zone = null, now = Date.now }) {
  const proposed = [];
  const add = async (change) => {
    if (!await allowed()) throw new MissingPermission();
    if (proposed.length >= MAX_PROPOSED) throw new Error(`At most ${MAX_PROPOSED} reminders at once.`);
    proposed.push(change);
    return { data: { proposed: true, saved: false }, final: true };
  };
  const mine = async (id) => {
    const item = (await ownReminders(command, now())).find((found) => found.id === id);
    if (!item) throw new Error("No such reminder. Use an id from list_reminders.");
    return item;
  };
  const once = (id) => {
    if (proposed.some((change) => change.id === id)) throw new Error("That reminder is already on the card.");
  };
  return {
    proposed,
    handlers: {
      propose_reminder: async (input) => {
        const repeat = repeatRule(input);
        const time = when(input, { asked, now: now(), zone, repeat });
        return add({ kind: "create", title: title(input.title), ...time, repeat: bounded(repeat, input.repeat_until, dayOf(time, asked, zone)) });
      },
      list_reminders: async () => {
        const items = await ownReminders(command, now());
        return { data: { newest_first: items.slice(0, 50).map((item) => ({
          id: item.id, title: item.title, due: due(Date.parse(item.starts_at) - now()),
          ...(zone ? { at: localTime(Date.parse(item.starts_at), zone) } : {}),
          ...(item.repeat ? { repeats: item.repeat } : {}),
        })) } };
      },
      propose_reminder_change: async (input) => {
        const item = await mine(input.id);
        once(item.id);
        const later = input.later_by_minutes;
        const moved = input.at !== undefined || units.some((unit) => input[unit]);
        const repeat = repeatRule(input);
        if (moved && later !== undefined) throw new Error("Give either a new time from now or later_by_minutes.");
        if (later !== undefined && (!Number.isInteger(later) || later < 1 || later * 60 > MAX_SECONDS)) throw new Error("later_by_minutes must be 1 or more.");
        const change = { kind: "change", id: item.id, title: input.title === undefined ? item.title : title(input.title) };
        if (moved) Object.assign(change, when(input, { asked, now: now(), zone, repeat: repeat ?? item.repeat }));
        else if (later !== undefined) change.later = later * 60;
        if (repeat && input.at === undefined) throw new Error("A new repeat needs `at`: the first time.");
        // A new end alone keeps how it repeats.
        const rule = repeat ?? (input.repeat_until === undefined || input.repeat_until === null ? null : item.repeat);
        if (rule) change.repeat = bounded(rule, input.repeat_until, moved ? dayOf(change, asked, zone) : item.starts_local.slice(0, 10));
        else if (input.repeat_until) throw new Error("That reminder does not repeat.");
        if (!moved && later === undefined && !change.repeat && change.title === item.title) throw new Error("Nothing to change was given.");
        return add(change);
      },
      propose_reminder_cancel: async (input) => {
        const item = await mine(input.id);
        once(item.id);
        return add({ kind: "cancel", id: item.id, title: item.title });
      },
    },
  };
}

/** "Fri, Jan 1, 8:00 PM (Sydney)". */
function clock({ local, zone }, language) {
  const time = new Intl.DateTimeFormat(TEXT[language] ? language : "en", {
    timeZone: "UTC", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  }).format(Date.parse(`${local}Z`));
  return `${time} (${zone.split("/").at(-1).replaceAll("_", " ")})`;
}

/** "until Dec 30, 2027", and that a year is the most when it is a year. */
function ending(change, language) {
  const t = text(language);
  const { until } = change.repeat;
  if (!until) return [];
  const day = new Intl.DateTimeFormat(TEXT[language] ? language : "en", { timeZone: "UTC", year: "numeric", month: "short", day: "numeric" }).format(Date.parse(`${until}T00:00:00Z`));
  const first = change.local ?? change.starts;
  const whole = first && Date.parse(`${until}T00:00:00Z`) - Date.parse(`${first.slice(0, 10)}T00:00:00Z`) >= 363 * DAY;
  return [(whole ? t.most : t.until).replace("{d}", day)];
}

function every(rule, language) {
  const t = text(language);
  // Proposed by an earlier version, and not answered yet: a number of days.
  if (typeof rule === "number") return every({ frequency: "daily", interval: rule }, language);
  const locale = TEXT[language] ? language : "en";
  if (rule.weekdays?.length) {
    // 4 January 2027 is a Monday.
    const names = rule.weekdays.map((day) => new Intl.DateTimeFormat(locale, { timeZone: "UTC", weekday: "long" }).format(Date.UTC(2027, 0, 3 + day)));
    return t.on.replace("{n}", new Intl.ListFormat(locale).format(names));
  }
  // Weekly without days and yearly: made by the owner in the calendar.
  const days = { daily: 1, weekly: 7 }[rule.frequency];
  if (days) return t.every.replace("{n}", duration(rule.interval * days * 86_400, language));
  return t.every.replace("{n}", new Intl.NumberFormat(locale, { style: "unit", unit: rule.frequency === "yearly" ? "year" : "month", unitDisplay: "long" }).format(rule.interval));
}

function line(change, language) {
  const t = text(language);
  const parts = [`${t.line[change.kind]}**${plain(change.title)}**`];
  if (change.local) parts.push(clock(change, language));
  else if (change.seconds) parts.push(fromNow(change.seconds, language));
  else if (change.later) parts.push(t.later.replace("{n}", duration(change.later, language)));
  else if (change.kind === "change") parts.push(t.stays);
  if (change.repeat) parts.push(every(change.repeat, language), ...ending(change, language));
  return parts.join(" · ");
}

const kindOf = (changes) => changes.every((change) => change.kind === changes[0].kind) ? changes[0].kind : "mixed";

/** The card that asks the owner; `answer`: what the model said besides. */
export function proposalCard(changes, language, answer) {
  const t = text(language);
  const kind = kindOf(changes);
  const heading = changes.length === 1 ? { create: t.ask[0], change: t.change, cancel: t.cancel }[kind] : t.ask[1];
  const form = { fields: [], actions: [
    { id: "confirm", label: t.yes[kind], style: kind === "cancel" ? "danger" : "primary" },
    { id: "skip", label: t.no, submit: false },
  ] };
  return [answer ?? `# ${heading}`, ...changes.map((change) => line(change, language)),
    ...(changes.some((change) => change.seconds <= SHORT) ? [t.counting] : []), t.pending,
    `\`\`\`form\n${JSON.stringify(form)}\n\`\`\``].join("\n\n");
}

/** Do what the owner confirmed with their answer to `cardId`; the card's new text. */
export async function carryOut({ changes, language, command, cardId, log = () => {}, now = Date.now() }) {
  const t = text(language);
  const lines = [];
  let failed = 0;
  for (const change of changes) {
    let problem = null;
    try {
      problem = await one(change, { command, cardId, now });
    } catch (error) {
      log(`a reminder was not saved: ${error.message}`);
      problem = error.message === "not_found" ? "gone" : /scope_missing|not_declared|wrong_mode/.test(error.message) ? "permission" : "failed";
    }
    if (problem === "permission") return permissionCard(language);
    if (problem) failed += 1;
    lines.push(`${line(change, language)}${problem ? `\n\n${t[problem]}` : ""}`);
  }
  return [`# ${failed ? t.problem : t.done[kindOf(changes)]}`, ...lines].join("\n\n");
}

const repeatOf = (rule) => typeof rule === "number" ? { frequency: "daily", interval: rule } : rule;

/** The due time as the calendar takes it: a clock time in its zone, else UTC. */
function written(starts, zone, local) {
  if (!zone) return { starts_local: starts, time_zone: "UTC" };
  return { starts_local: local ?? localTime(Date.parse(`${starts}Z`), zone), time_zone: zone };
}

async function one(change, { command, cardId, now }) {
  const past = (starts) => Date.parse(`${starts}Z`) <= now;
  const chosen = change.starts ?? (change.seconds ? utcSecond(now, change.seconds) : null);
  if (change.kind === "create") {
    if (past(chosen)) return "past";
    await command("calendar.save", { reply_to: cardId, input: {
      kind: "reminder", title: change.title, ...written(chosen, change.zone, change.local),
      ...(change.repeat ? { repeat: repeatOf(change.repeat) } : {}),
    } });
    return null;
  }
  const item = (await ownReminders(command, now)).find((found) => found.id === change.id);
  if (!item) return "gone";
  const key = { id: item.id, occurrence: item.occurrence, scope: "all", reply_to: cardId };
  if (change.kind === "cancel") {
    await command("calendar.cancel", key);
    return null;
  }
  // The rest stays as it is, also what the owner changed in the calendar.
  const input = { kind: "reminder", title: change.title, location: item.location, notes: item.notes, alerts: item.alerts,
    starts_local: item.starts_local, time_zone: item.time_zone, ...(change.repeat ?? item.repeat ? { repeat: change.repeat ?? item.repeat } : {}) };
  const starts = chosen ?? (change.later ? utcSecond(Date.parse(item.starts_at), change.later) : null);
  if (starts) {
    if (past(starts)) return "past";
    // A repeated one stays in its own zone, at the same time of day.
    Object.assign(input, written(starts, change.zone ?? (item.repeat ? item.time_zone : null), change.local));
  }
  await command("calendar.save", { ...key, input });
  return null;
}

/** What the cards propose, until the owner answers: one sealed file a card. */
export class Proposals {
  constructor({ dir, key }) {
    this.dir = join(dir, "reminders");
    this.key = key;
  }

  path(installation, cardId) {
    if (!UUID.test(installation) || !UUID.test(cardId)) throw new Error("not an id");
    return join(this.dir, installation, `${cardId}.json`);
  }

  async put(installation, cardId, proposal, now = Date.now()) {
    const path = this.path(installation, cardId);
    await mkdir(join(this.dir, installation), { recursive: true, mode: 0o700 });
    const sealed = seal(this.key, installation, cardId, JSON.stringify({ ...proposal, at: now }));
    await writeFile(`${path}.tmp`, JSON.stringify(sealed), { mode: 0o600 });
    await rename(`${path}.tmp`, path);
  }

  /** The proposal, once: a second answer finds nothing (`null`). */
  async take(installation, cardId, now = Date.now()) {
    const path = this.path(installation, cardId);
    const taken = `${path}.taken`;
    try {
      await rename(path, taken);
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
    const proposal = JSON.parse(open(this.key, installation, cardId, JSON.parse(await readFile(taken, "utf8"))));
    await rm(taken, { force: true });
    return now - proposal.at < DAY ? proposal : null;
  }

  async remove(installation) {
    if (!UUID.test(installation)) throw new Error("not an installation id");
    await rm(join(this.dir, installation), { recursive: true, force: true });
  }

  /** Delete what nobody answered within a day. */
  async sweep(now = Date.now()) {
    const names = await readdir(this.dir, { recursive: true }).catch((error) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    for (const name of names) {
      const path = join(this.dir, name);
      const found = await stat(path).catch(() => null);
      if (found?.isFile() && now - found.mtimeMs >= DAY) await rm(path, { force: true });
    }
  }
}

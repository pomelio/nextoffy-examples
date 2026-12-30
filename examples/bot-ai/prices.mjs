// What the models cost, for the settings pages, so owners can compare them.
//
// NextOffy's prices are read from the service that charges them, so a changed
// price or a model taken off the list shows here within five minutes. The
// other providers publish theirs only as web pages: they are copied below.
//
// Chat: US dollars for 1M tokens, `input` and `output`. Sound: US dollars an
// `hour`; `live` where captions during a meeting cost something else.

/** When the other providers' price pages were read. */
export const READ_ON = "2026-12-30";

export const PRICES = {
  // developers.openai.com/api/docs/pricing (standard, up to 272K tokens)
  "gpt-6.1-terra": { input: 1, output: 5 },
  "gpt-6-luna": { input: 0.1, output: 0.5 },
  "gpt-6.2-sol": { input: 2, output: 10 },
  "gpt-transcribe": { hour: 0.0045 * 60, live: 0.017 * 60 },
  // US$20 for 1M audio tokens, 20 tokens a second.
  "gpt-realtime-2.1-mini": { hour: 1.44, about: true },
  // platform.claude.com/docs/en/about-claude/pricing (Haiku: up to 100K tokens)
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-opus-5-5": { input: 4, output: 20 },
  // elevenlabs.io/pricing/api
  scribe_v2: { hour: 0.2, live: 0.22 },
  // US$0.04 for 1,000 characters, which take about a minute to say.
  eleven_flash_v2_5: { hour: 2.4, about: true },
};

const TEXT = {
  en: { compare: "Compare prices", tokens: "US dollars per 1M tokens: input / output.", hour: "hour", sound: "US dollars per hour of sound.", live: "live captions {price}", note: "NextOffy's prices are current. The others' were read on their websites on {date}; you pay them directly. ≈ is our estimate." },
  zh: { compare: "比较价格", tokens: "每百万 token 的美元价格：输入 / 输出。", hour: "小时", sound: "每小时声音的美元价格。", live: "实时字幕 {price}", note: "NextOffy 的价格是当前价格。其他服务商的价格于 {date} 读自其官网，由你直接付给对方。≈ 为我们的估算。" },
  ja: { compare: "料金を比較", tokens: "100万トークンあたりの米ドル料金：入力 / 出力。", hour: "時間", sound: "音声1時間あたりの米ドル料金。", live: "リアルタイム字幕 {price}", note: "NextOffy の料金は現在のものです。他社の料金は {date} に各社サイトで確認したもので、各社に直接支払います。≈ は当社の概算です。" },
  ko: { compare: "가격 비교", tokens: "토큰 100만 개당 미국 달러 가격: 입력 / 출력.", hour: "시간", sound: "음성 1시간당 미국 달러 가격.", live: "실시간 자막 {price}", note: "NextOffy 가격은 현재 가격입니다. 다른 업체의 가격은 {date}에 각 웹사이트에서 확인했으며 해당 업체에 직접 지불합니다. ≈는 저희의 추정치입니다." },
  es: { compare: "Comparar precios", tokens: "Dólares por 1 M de tokens: entrada / salida.", hour: "hora", sound: "Dólares por hora de audio.", live: "subtítulos en directo {price}", note: "Los precios de NextOffy son los actuales. Los demás se consultaron en sus sitios web el {date} y se pagan directamente a cada proveedor. ≈ es una estimación nuestra." },
  fr: { compare: "Comparer les prix", tokens: "Dollars US pour 1 M de tokens : entrée / sortie.", hour: "heure", sound: "Dollars US par heure de son.", live: "sous-titres en direct {price}", note: "Les prix de NextOffy sont à jour. Les autres ont été relevés sur leurs sites le {date} et se paient directement au fournisseur. ≈ est notre estimation." },
  de: { compare: "Preise vergleichen", tokens: "US-Dollar pro 1 Mio. Tokens: Eingabe / Ausgabe.", hour: "Stunde", sound: "US-Dollar pro Stunde Ton.", live: "Live-Untertitel {price}", note: "Die Preise von NextOffy sind aktuell. Die anderen wurden am {date} auf den Websites der Anbieter abgelesen; du bezahlst sie direkt. ≈ ist unsere Schätzung." },
  it: { compare: "Confronta i prezzi", tokens: "Dollari USA per 1 M di token: input / output.", hour: "ora", sound: "Dollari USA per ora di audio.", live: "sottotitoli in diretta {price}", note: "I prezzi di NextOffy sono quelli attuali. Gli altri sono stati letti sui rispettivi siti il {date} e si pagano direttamente al fornitore. ≈ è una nostra stima." },
};
const textOf = (lang) => TEXT[lang] ?? TEXT.en;
export const tokensHint = (lang) => textOf(lang).tokens;

const dollars = (value) => `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;

/** `$0.90 / $3.60`, `$0.108 / hour`, or nothing when it is not known. */
export function priceText(id, lang, listed) {
  const price = listed?.[id] ?? PRICES[id];
  if (!price) return "";
  if (price.hour === undefined) return `${dollars(price.input)} / ${dollars(price.output)}`;
  return `${price.about ? "≈ " : ""}${dollars(price.hour)} / ${textOf(lang).hour}`;
}

/** A name with its price, for a list to choose from. */
export function priced(name, id, lang, listed) {
  const price = priceText(id, lang, listed);
  return price ? `${name} — ${price}` : name;
}

/** NextOffy's models that can be used now, and the one already chosen. */
export const stillListed = (models, current, listed) => (listed ? models.filter((id) => id === current || listed[id]) : models);

const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

/** Every provider's models beside each other, the cheapest first.
 * @param {{provider: string, name: string, id: string}[]} rows */
export function comparison(rows, lang, listed) {
  const t = textOf(lang);
  const priceOf = (id) => listed?.[id] ?? PRICES[id];
  const weight = ({ id }) => priceOf(id).hour ?? priceOf(id).input + priceOf(id).output;
  const known = rows.filter(({ id }) => priceOf(id)).sort((a, b) => weight(a) - weight(b));
  if (!known.length) return "";
  const sound = priceOf(known[0].id).hour !== undefined;
  const body = known.map(({ provider, name, id }) => {
    const { live } = priceOf(id);
    const more = live ? `<small>${escape(t.live.replace("{price}", `${dollars(live)} / ${t.hour}`))}</small>` : "";
    return `<tr><td><b>${escape(name)}</b></td><td>${escape(provider)}</td><td>${escape(priceText(id, lang, listed))}${more}</td></tr>`;
  }).join("");
  const date = new Date(`${READ_ON}T00:00:00Z`).toLocaleDateString(lang, { dateStyle: "medium", timeZone: "UTC" });
  return `<details class="prices"><summary>${escape(t.compare)}</summary><small>${escape(sound ? t.sound : t.tokens)}</small><table>${body}</table><small>${escape(t.note.replace("{date}", date))}</small></details>`;
}

/**
 * Reads NextOffy's prices: `{[model]: {input, output} | {hour}}`, or null
 * when this bot has none or can't reach them (the page then shows no price).
 */
export function priceReader({ url = process.env.NEXTOFFY_AI_URL, fetch = globalThis.fetch, now = Date.now } = {}) {
  let kept = null;
  let until = 0;
  return async () => {
    if (!url || now() < until) return kept;
    try {
      const response = await fetch(`${url.replace(/\/$/, "")}/prices`, { signal: AbortSignal.timeout(2000), redirect: "error" });
      if (!response.ok) throw new Error(`answered ${response.status}`);
      kept = Object.fromEntries((await response.json()).data.map(({ id, kind, prices }) => [id, kind === "chat" ? { input: prices.input_million, output: prices.output_million } : { hour: prices.hour }]));
      until = now() + 5 * 60_000;
    } catch {
      // The last ones known stay; the next look is in half a minute.
      until = now() + 30_000;
    }
    return kept;
  };
}

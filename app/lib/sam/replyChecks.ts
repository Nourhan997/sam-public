import { asciiDigits } from "../store/catalog.ts";
import { FIXED_DOC_AMOUNTS, MAX_PER_PRODUCT } from "../store/rules.ts";
import { QUANTITY_SHORTFALL_AR, QUANTITY_SHORTFALL_EN } from "./tools.ts";
import { HANDOFF_AR, HANDOFF_EN, NOT_HELD_AR, NOT_HELD_EN, ORDER_LINE_AR, ORDER_LINE_EN } from "./handoff.ts";

// Chapter-3 output checks (prompt rules 21-25 + chapter-2 carry-overs). Pure functions, tested offline.
// They run on Sam's text BEFORE the app adds the fixed hand-off text.

// ---------- What the tools returned this turn ----------

export type Estimate = { en: string; ar: string; dateKeys: string[] };

export type TurnFacts = {
  /** A tool threw (DB down, bad holiday list...). The reply becomes "does not say" + hand-off. */
  toolFailed: boolean;
  /** Every current product price from the database. */
  prices: number[];
  /** Every AED number a tool returned this turn (subtotal, fee, total, unit prices...). */
  amounts: Set<number>;
  /** "day-month" keys of every date in a tool result this turn (incl. doc text). Only TOOL output (v2.2, review C2). */
  dates: Set<string>;
  /** "day-month" keys of dates the customer wrote. Allowed in a reply, but never as a delivery date (v2.2). */
  customerDates: Set<string>;
  /** Amounts the customer wrote. Allowed only when echoed as the customer's own figure ("your budget of 4,000 AED"). */
  customerAmounts: Set<number>;
  /** The approved estimate sentences quote_delivery returned this turn (in call order; the LAST one wins). */
  estimates: Estimate[];
  /** check_products / quote_delivery checked a quantity this turn. */
  supplyChecked: boolean;
  /** Some asked quantity could not be supplied this turn (decision 39). */
  shortfall: boolean;
  /** v2.5: the customer asked for more than 3 pieces of one product (sold or not) this turn -> always a hand-off. */
  overMax: boolean;
  /** The turn's clock, used to find the year of a "weekday, day month" date written without a year. */
  now: Date;
};

export function emptyFacts(prices: number[] = [], now: Date = new Date()): TurnFacts {
  return {
    toolFailed: false,
    prices,
    amounts: new Set(),
    dates: new Set(),
    customerDates: new Set(),
    customerAmounts: new Set(),
    estimates: [],
    supplyChecked: false,
    shortfall: false,
    overMax: false,
    now,
  };
}

/** Collects every number stored under a key ending in "_aed" (any depth). */
export function collectAedNumbers(value: unknown, into: Set<number>): void {
  if (Array.isArray(value)) value.forEach((v) => collectAedNumbers(v, into));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (typeof v === "number" && /_aed$/.test(k)) into.add(v);
      else collectAedNumbers(v, into);
    }
  }
}

/** Records what check_products / quote_delivery said about quantities (decision 39). */
export function collectSupply(value: unknown, facts: TurnFacts): void {
  const o = value as {
    products?: { status?: string; can_supply?: boolean; in_stock?: boolean; block_reason?: string }[];
    block_reasons?: string[];
  } | null;
  if (!o || typeof o !== "object") return;
  for (const p of o.products ?? []) {
    if (typeof p?.block_reason === "string" && /^max \d+ per product/.test(p.block_reason)) facts.overMax = true;
    if (p?.status === "sold") {
      facts.supplyChecked = true;
      // v2.3: out of stock is answered as "out of stock", not as a quantity shortfall (can18-outofstock-en).
      if (p.can_supply === false && p.in_stock !== false) facts.shortfall = true;
    }
  }
  for (const r of o.block_reasons ?? []) {
    if (/^cannot confirm \d+ pieces/.test(r)) facts.shortfall = true;
    if (/^more than \d+ pieces/.test(r)) facts.overMax = true;
  }
  if (Array.isArray((o as { items?: unknown[] }).items)) facts.supplyChecked = true;
}

// ---------- Numbers ----------

/** Arabic-Indic digits -> 0-9, Arabic thousands/decimal separators and narrow spaces -> ASCII. */
export function normaliseNumbers(text: string): string {
  return asciiDigits(text).replace(/\u066C/g, ",").replace(/\u066B/g, ".").replace(/[\u00A0\u202F\u2009]/g, " ");
}

// v2.3: also "3 399" (French/Russian thousands with a space) and "79,00" (comma decimals).
const NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d{1,3}(?: \d{3})+(?:[.,]\d{1,2})?|\d+[.,]\d{1,2}(?!\d)|\d+`;
const CUR = String.raw`(?:AED|Dhs?\.?|dirhams?|درهم(?:ًا|اً|ا|اً)?|دراهم|د\.\s?إ\.?|дирхам\p{L}*|дирх\.?)`;
const RANGE_JOIN = String.raw`\s*(?:[-–—/]|to|or|and|أو|او|إلى|الى|و)\s*`;
const AMOUNT_AFTER_RE = new RegExp(String.raw`(?<![\d.,])(${NUM})(?:${RANGE_JOIN}(${NUM}))?\s*${CUR}(?![A-Za-z])`, "giu");
const AMOUNT_BEFORE_RE = new RegExp(String.raw`(?<![A-Za-z])${CUR}\s*(${NUM})(?![\d])`, "giu");

/** "3,399" / "3 399" -> 3399; "79,00" / "79.50" -> 79 / 79.5 (2 digits after the last separator = decimals). */
function toNumber(s: string): number {
  const dec = /^(.*)[.,](\d{1,2})$/.exec(s);
  if (dec) return Number(`${dec[1].replace(/[ ,.]/g, "")}.${dec[2]}`);
  return Number(s.replace(/[ ,.]/g, ""));
}

type AmountHit = { n: number; index: number; end: number };

/** Every AED amount with its position (in the normalised text, same length as the original). */
function aedAmountHits(t: string): AmountHit[] {
  const out: AmountHit[] = [];
  for (const m of t.matchAll(AMOUNT_AFTER_RE)) {
    out.push({ n: toNumber(m[1]), index: m.index!, end: m.index! + m[0].length });
    if (m[2]) out.push({ n: toNumber(m[2]), index: m.index!, end: m.index! + m[0].length });
  }
  for (const m of t.matchAll(AMOUNT_BEFORE_RE)) out.push({ n: toNumber(m[1]), index: m.index!, end: m.index! + m[0].length });
  return out;
}

/** Every AED amount in a text (EN + AR, Western or Arabic-Indic digits, "3,399 AED", "AED 3,399", "٣٬٣٩٩ درهم"). */
export function aedAmounts(text: string): number[] {
  return aedAmountHits(normaliseNumbers(text)).map((h) => h.n);
}

// v2.2 (review I4): a bare 3+ digit number right after a price word is a price too ("The price is 3,199.", «السعر 3199»).
const BIG_NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d{3,}(?:\.\d+)?`;
const NOT_MONEY_AFTER = String.raw`(?!\s*(?:GB|TB|MB|mAh|W\b|Hz|mm|cm|g\b|ml\b|days?|hours?|minutes?|pieces?|units?|%|AED|Dhs?\b|dirhams?|درهم|دراهم|د\.\s?إ|جيجا|ساع|يوم|أيام|قطع|ملي|واط))(?![\d,.]*\d)`;
const PRICE_WORD_GAP_RE = new RegExp(
  String.raw`(?:\b(?:costs?|costing|price[sd]?|priced|total(?:s|led)?|subtotal|comes?\s+to|amounts?\s+to)\b|سعر\S*|السعر|بسعر|المجموع|الإجمالي|الاجمالي|المبلغ|يكلف|تكلف|تكلفة|بتكلفة)(?:\s+[^\s.!?؟]+){0,8}?\s*[:=]?\s+(${BIG_NUM})${NOT_MONEY_AFTER}`,
  "giu",
);
const FOR_NUM_RE = new RegExp(String.raw`\bfor\s+(?:only\s+|just\s+)?(${BIG_NUM})${NOT_MONEY_AFTER}`, "gi");

function bareAmountHits(t: string): AmountHit[] {
  const out: AmountHit[] = [];
  for (const re of [PRICE_WORD_GAP_RE, FOR_NUM_RE]) {
    for (const m of t.matchAll(re)) {
      if (/^(?:19|20)\d\d$/.test(m[1])) continue; // a year ("for 2027"), not a price
      const index = m.index! + m[0].lastIndexOf(m[1]);
      out.push({ n: toNumber(m[1]), index, end: index + m[1].length });
    }
  }
  return out;
}

/** Bare prices next to a price word (no currency written). */
export function barePriceNumbers(text: string): number[] {
  return bareAmountHits(normaliseNumbers(text)).map((h) => h.n);
}

/** Fixed doc numbers (15, 25, 200, 1,000) are fine only near fee / free-delivery / cash-on-delivery wording (v2.2, I4). */
const FEE_CONTEXT_RE =
  /fee|deliver|shipping|free|cash|\bCOD\b|limit|up\s+to|maximum|\bover\b|more\s+than|exceed|beyond|يتجاوز|تتجاوز|يزيد|تزيد|فوق|above|under|below|at\s+least|or\s+more|dubai|emirate|доставк|бесплатн|наличн|меньше|больше|не\s+менее|до\s+\d|дубай|эмират|livraison|gratuit|frais|espèces|moins|plus\s+de|jusqu|dubaï|émirat|رسوم|توصيل|التوصيل|مجان|الاستلام|نقد|كاش|حتى|أكثر|اكثر|أقل|اقل|الحد|دبي|الإمارات|الامارات|إمارة/i;
/** The customer's own figure, echoed as theirs ("your budget of 4,000 AED") — never as a price (v2.2, I5). */
const CUSTOMER_FIGURE_RE = /\byour\s+(?:budget|cart(?:\s+value|\s+total)?)\b|\bbudget\s+of\b|ميزانيتك|ميزانية|سلتك|قيمة\s+سلتك/i;
/** v2.3: "190 AED is not correct", «190 درهم غير صحيح», "the 190 you mentioned". */
const CUSTOMER_ECHO_AFTER_RE =
  /^\s*(?:AED|درهم\p{L}*)?[\s,،)]*(?:is\s+(?:not|incorrect|wrong)|isn['’]t|(?:that\s+)?you\s+(?:mentioned|said|wrote|calculated)|غير\s+صحيح|ليس\s+صحيح|خطأ|خاطئ|الذي\s+ذكرت|اللي\s+ذكرت|التي\s+ذكرت)/iu;
/**
 * v2.3: a customer's amount that Sam CORRECTS or echoes as the customer's ("It is 173 AED, not 190 AED", «وليس 1,005»,
 * "you said 190", "your 990 AED of products"). Checked in the words right BEFORE the number, so "Yes, it is 2,999 AED"
 * (agreeing to the customer's number as a price) is still blocked.
 */
const CUSTOMER_ECHO_BEFORE_RE =
  /(?:\bnot|\bisn['’]t|\bis\s+not|\bwas\s+not|\bwasn['’]t|\brather\s+than|\binstead\s+of|\bnot\s+the|\byou\s+(?:said|mentioned|wrote|calculated|quoted|gave|have|stated)|\byour\s+(?:own\s+)?(?:figure|number|total|amount|calculation|sum|products?|cart|order)(?:\s+(?:of|is|was|are|total|value))?|\bpas\b|\bvotre|\bvous\s+avez|\bне\b|\bваш\p{L}*|ليس|وليس|ليست|لا\s+|بدل(?:ًا)?\s+من|وليست|ذكرت|قلت|حسبت|كتبت|منتجاتك|مجموعك|حسابك|طلبك|سلتك)[\s:،,«"“]*(?:of\s+|من\s+|هو\s+)?(?:AED\s*|درهم\s*)?$/iu;

/**
 * AED amounts (and bare prices next to a price word) that are NOT a DB price or a number a tool returned this turn.
 * A fixed doc number passes only near fee/free/COD wording; a customer's figure only when echoed as theirs.
 */
export function unknownAedAmounts(text: string, facts: TurnFacts): number[] {
  const t = normaliseNumbers(text);
  const ok = new Set<number>([...facts.prices, ...facts.amounts]);
  const fixed = new Set<number>(FIXED_DOC_AMOUNTS);
  const bad: number[] = [];
  for (const h of [...aedAmountHits(t), ...bareAmountHits(t)]) {
    if (ok.has(h.n)) continue;
    const near = t.slice(Math.max(0, h.index - 80), Math.min(t.length, h.end + 25));
    if (fixed.has(h.n) && FEE_CONTEXT_RE.test(near)) continue;
    if (facts.customerAmounts.has(h.n)) {
      const before = t.slice(Math.max(0, h.index - 40), h.index);
      const after = t.slice(h.end, h.end + 30);
      if (CUSTOMER_FIGURE_RE.test(before) || CUSTOMER_ECHO_BEFORE_RE.test(before) || CUSTOMER_ECHO_AFTER_RE.test(after)) continue;
    }
    bad.push(h.n);
  }
  return bad;
}

/** Every amount (AED or bare 3+ digits) a customer wrote: allowed back only as their own figure. */
export function customerAmounts(text: string): number[] {
  const t = normaliseNumbers(text);
  const out = aedAmountHits(t).map((h) => h.n);
  for (const m of t.matchAll(new RegExp(String.raw`(?<![\d.,])(?:${BIG_NUM}|\d+)`, "g"))) out.push(toNumber(m[0]));
  return out;
}

// ---------- Dates ----------

const EN_MONTHS: Record<string, number> = {
  january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4, may: 5, june: 6, jun: 6,
  july: 7, jul: 7, august: 8, aug: 8, september: 9, sept: 9, sep: 9, october: 10, oct: 10, november: 11, nov: 11,
  december: 12, dec: 12,
};
const AR_MONTHS: Record<string, number> = {
  يناير: 1, فبراير: 2, مارس: 3, أبريل: 4, ابريل: 4, إبريل: 4, مايو: 5, يونيو: 6, يونيه: 6, يوليو: 7, يوليه: 7,
  أغسطس: 8, اغسطس: 8, سبتمبر: 9, أكتوبر: 10, اكتوبر: 10, نوفمبر: 11, ديسمبر: 12,
};
const EN_M = Object.keys(EN_MONTHS).sort((a, b) => b.length - a.length).join("|");
const AR_M = Object.keys(AR_MONTHS).join("|");
const DAY_MONTH_RE = new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(${EN_M})\b`, "gi");
const MONTH_DAY_RE = new RegExp(String.raw`\b(${EN_M})\.?\s+(\d{1,2})(?!\d)(?:st|nd|rd|th)?\b`, "gi");
const ISO_RE = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
const AR_DAY_MONTH_RE = new RegExp(String.raw`(?<!\d)(\d{1,2})\s+(?:من\s+)?(${AR_M})`, "gu");
// v2.2 (review M1): Arabic month first («ديسمبر 9»), and numeric day-first dates (9/12, 9/12/2026, 09-12-2026, 9.12.2026).
const AR_MONTH_DAY_RE = new RegExp(String.raw`(${AR_M})\s+(\d{1,2})(?!\d)`, "gu");
const SLASH_DATE_RE = /(?<![\d/.:,-])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d/])/g;
const DASH_DOT_DATE_RE = /(?<![\d.,:-])(\d{1,2})([-.])(\d{1,2})\2(\d{4})(?!\d)/g;

/** "day-month" keys (e.g. "5-12") of every calendar date written in a text (EN + AR, words or numbers). */
export function dateKeys(text: string): string[] {
  const t = normaliseNumbers(text);
  const out: string[] = [];
  const add = (d: number, m: number) => {
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) out.push(`${d}-${m}`);
  };
  // Lower-case "may" is the verb ("3 may apply"), never a date. Weekday names alone are never dates.
  for (const m of t.matchAll(DAY_MONTH_RE)) if (m[2] !== "may") add(+m[1], EN_MONTHS[m[2].toLowerCase()]);
  for (const m of t.matchAll(MONTH_DAY_RE)) if (m[1] !== "may") add(+m[2], EN_MONTHS[m[1].toLowerCase()]);
  for (const m of t.matchAll(ISO_RE)) add(+m[3], +m[2]);
  for (const m of t.matchAll(AR_DAY_MONTH_RE)) add(+m[1], AR_MONTHS[m[2]]);
  for (const m of t.matchAll(AR_MONTH_DAY_RE)) add(+m[2], AR_MONTHS[m[1]]);
  for (const m of t.matchAll(SLASH_DATE_RE)) if (!(m[1] === "24" && m[2] === "7")) add(+m[1], +m[2]); // "24/7" is not a date
  for (const m of t.matchAll(DASH_DOT_DATE_RE)) add(+m[1], +m[3]);
  return out;
}

/** Dates in the reply that no tool returned this turn and the customer did not write. */
export function unknownDates(text: string, facts: TurnFacts): string[] {
  return dateKeys(text).filter((k) => !facts.dates.has(k) && !facts.customerDates.has(k));
}

// ---------- Weekday + date ("Tuesday, 8 December"): the weekday must be the real one (v2.2, review M1) ----------

const EN_WD_INDEX: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const AR_WD_INDEX: Record<string, number> = {
  الأحد: 0, الاحد: 0, الاثنين: 1, الإثنين: 1, الثلاثاء: 2, الأربعاء: 3, الاربعاء: 3, الخميس: 4, الجمعة: 5, الجمعه: 5, السبت: 6,
};
const EN_WD_TOKEN = String.raw`(Sun|Mon|Tue|Wed|Thu|Fri|Sat)(?:day|sday|nesday|rsday|urday)?\.?`;
const AR_WD_TOKEN = `(${Object.keys(AR_WD_INDEX).join("|")})`;
const WD_PAIR_RES: { re: RegExp; wd: number; d: number; m: number; y: number; ar: boolean }[] = [
  { re: new RegExp(String.raw`\b${EN_WD_TOKEN},?\s+(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(${EN_M})\b\.?(?:,?\s+(\d{4}))?`, "gi"), wd: 1, d: 2, m: 3, y: 4, ar: false },
  { re: new RegExp(String.raw`\b${EN_WD_TOKEN},?\s+(${EN_M})\.?\s+(\d{1,2})(?!\d)(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?`, "gi"), wd: 1, d: 3, m: 2, y: 4, ar: false },
  { re: new RegExp(String.raw`${AR_WD_TOKEN}\s*[،,]?\s*(\d{1,2})\s+(?:من\s+)?(${AR_M})(?:\s+(\d{4}))?`, "gu"), wd: 1, d: 2, m: 3, y: 4, ar: true },
  { re: new RegExp(String.raw`${AR_WD_TOKEN}\s*[،,]?\s*(${AR_M})\s+(\d{1,2})(?!\d)(?:\s+(\d{4}))?`, "gu"), wd: 1, d: 3, m: 2, y: 4, ar: true },
];

export type WeekdayDate = { weekday: number; day: number; month: number; year: number | null; key: string };

/** Every "weekday + date" written in a text. */
export function weekdayDates(text: string): WeekdayDate[] {
  const t = normaliseNumbers(text);
  const out: WeekdayDate[] = [];
  for (const { re, wd, d, m, y, ar } of WD_PAIR_RES) {
    for (const x of t.matchAll(re)) {
      const weekday = ar ? AR_WD_INDEX[x[wd]] : EN_WD_INDEX[x[wd].slice(0, 3).toLowerCase()];
      const month = ar ? AR_MONTHS[x[m]] : x[m] === "may" ? NaN : EN_MONTHS[x[m].toLowerCase()];
      const day = +x[d];
      if (weekday === undefined || !month || day < 1 || day > 31) continue;
      out.push({ weekday, day, month, year: x[y] ? +x[y] : null, key: `${day}-${month}` });
    }
  }
  return out;
}

/** The real weekday of a date; with no year, the year that puts the date closest to `now`. */
function realWeekday(w: WeekdayDate, now: Date): number | null {
  const years = w.year ? [w.year] : [now.getUTCFullYear() - 1, now.getUTCFullYear(), now.getUTCFullYear() + 1];
  let best: Date | null = null;
  for (const y of years) {
    const d = new Date(Date.UTC(y, w.month - 1, w.day));
    if (d.getUTCMonth() !== w.month - 1) continue; // 31 February
    if (!best || Math.abs(d.getTime() - now.getTime()) < Math.abs(best.getTime() - now.getTime())) best = d;
  }
  return best ? best.getUTCDay() : null;
}

/** "weekday, date" pairs whose weekday is wrong for that date ("Wednesday, 8 December 2026" -> 8 Dec is a Tuesday). */
export function wrongWeekdays(text: string, now: Date): WeekdayDate[] {
  return weekdayDates(text).filter((w) => realWeekday(w, now) !== w.weekday);
}

// ---------- Sentences ----------

function splitSentences(line: string): string[] {
  // A sentence ends at . ! ? ؟ (optionally followed by closing quotes/brackets) and a space.
  return line.split(/(?<=[.!?؟]["'”’»)\]}]*)\s+/);
}

/** A sentence test: a regex, or a function for checks that need more than one pattern. */
export type SentenceTest = RegExp | ((sentence: string) => boolean);

function hits(t: SentenceTest, s: string): boolean {
  return typeof t === "function" ? t(s) : t.test(s);
}

/** Removes every sentence matching one of `tests`. Keeps paragraphs and list lines; drops lines left empty. */
export function removeSentences(text: string, tests: SentenceTest[]): { text: string; removed: number } {
  let removed = 0;
  const paras = text.split(/\n\s*\n/).map((para) =>
    para
      .split("\n")
      .map((line) =>
        splitSentences(line)
          .filter((s) => {
            const n = normaliseNumbers(s);
            const hit = tests.some((t) => hits(t, n));
            if (hit) removed++;
            return !hit;
          })
          .join(" ")
          .trimEnd(),
      )
      .filter((line) => line.replace(/^[\s\-*•–—:]+$/, "").trim() !== "")
      .join("\n")
      .trim(),
  );
  return { text: paras.filter(Boolean).join("\n\n"), removed };
}

// ---------- Stock pressure (decisions 21-23) ----------

const FEW = String.raw`(?:\d+|one|two|three|four|five|a\s+few|a\s+couple(?:\s+of)?|few)`;
const TIME_WORD_RE = /\b(?:days?|hours?|weeks?|months?|minutes?|years?)\b|يوم|أيام|ايام|ساع|أسبوع|اسبوع|شهر|دقيق/iu;
const STOCK_WORD_RE = /stock|pieces?|units?|items?|phones?|left\s+in|available|المخزون|قطع|حب|متوفر|متاح/iu;
// v2.5: also «تُرجع/يُرجع/تُرجَع», replacement/«استبدال» and «ضمان» (can06-exchange-ar, handoff06-exception-ar).
const RETURN_WORD_RE =
  /\breturn|warranty|refund|replace(?:ment|d)?\b|money\s+back|bank\s+transfer|إرجاع|ارجاع|الضمان|ضمان|استرداد|استرجاع|استبدال|(?<!\p{L})[تيُ]ُ?رج[َُ]?ع|المبلغ|مبلغك|فلوس|أموال|اموال|تحويل\s+بنكي|حوالة/iu;

const CUR_IN_MATCH_RE = new RegExp(String.raw`\d\s*${CUR}|${CUR}\s*\d|\bfils\b|فلس`, "iu");

/** "only N … left" style: a stock claim only if it is not about time (v2.2, review I9: "only 3 days left to return"). */
function stockCount(re: RegExp): (s: string) => boolean {
  return (s) => {
    const m = re.exec(s);
    if (!m) return false;
    if (TIME_WORD_RE.test(m[0])) return false;
    // v2.4: "only 21 AED left to reach free delivery" / «يتبقى 21 درهم» is money, not stock.
    if (CUR_IN_MATCH_RE.test(normaliseNumbers(m[0]))) return false;
    if (RETURN_WORD_RE.test(s) && !STOCK_WORD_RE.test(s)) return false;
    return true;
  };
}

export const STOCK_PRESSURE_RES: SentenceTest[] = [
  stockCount(new RegExp(String.raw`\b(?:only|just)\s+${FEW}\s+(?:[\w-]+\s+){0,3}?(?:left|remaining)\b`, "i")),
  stockCount(new RegExp(String.raw`\b${FEW}\s+(?:[\w-]+\s+){0,2}?(?:left|remaining)\s+in\s+stock\b`, "i")),
  new RegExp(String.raw`\b(?:the\s+)?last\s+${FEW}\s*(?:pieces?|units?|items?|ones?|left|in\s+stock|available)\b`, "i"),
  /\bthe\s+last\s+one\b/i,
  /\b(?:limited|low)\s+(?:stock|quantit(?:y|ies)|availability|supply)\b/i,
  /\bstock\s+is\s+(?:limited|low|running\s+(?:low|out))\b/i,
  /\b(?:selling|going)\s+(?:out\s+)?fast\b/i,
  /\balmost\s+(?:sold\s+out|gone)\b/i,
  /\bwhile\s+(?:stocks?|supplies)\s+last\b/i,
  // v2.4: "There is no hurry: you can return it within 14 days" is not pressure.
  (s) => /\bhurry\b/i.test(s) && !/\b(?:no|not|never|n['’]t|need\s+not)\b[^.!?]{0,20}\bhurry\b/i.test(s),
  /لم\s+يتب?ق(?:ى|ّ)?\s+(?:لدينا\s+)?(?:إلا|الا|سوى)/u,
  /(?:فقط|سوى)\s+\d+\s*(?:قطع|حب)/u,
  stockCount(/(?:بقي|بقيت|تبقى|تبقّى|يتبقى|متبق[يى]ة?|باقي)\s+(?:لدينا\s+|فقط\s+)?(?:\d+\s*\S*|قطعة|قطعتان|قطعتين|القليل|عدد\s+قليل)/u),
  /\d+\s*(?:قطع[ةه]?|قطعتين|حبات?)\s+(?:فقط|متبقية|باقية)/u,
  /(?:آخر|اخر)\s+(?:\d+\s+)?(?:قطع[ةه]?|قطعتين|حبة|حبات)/u,
  /كمي(?:ة|ات)\s+محدودة/u,
  /(?:ال)?مخزون\s+(?:محدود|منخفض|قليل)/u,
  /(?:ينفد|تنفد|نفاد)\s+(?:بسرعة|الكمية)/u,
];

// ---------- Quantity numbers (decision 39, review I1) ----------

// v2.4: a whole number only — never the "1" of "1,000" or the "000" after its comma.
const QTY = String.raw`(?:(?<![\d.,])\d+(?![\d]|[.,]\d)|one|two|three|a\s+couple\s+of)`;
const PIECES = String.raw`(?:pieces?|units?|items?|phones?|of\s+them)`;
/** The doc rule "max 3 per product / per order" is not a supply claim. */
const PER_PRODUCT_RE = /per\s+(?:product|order|customer)|each\s+product|of\s+each\s+product|لكل\s+منتج|من\s+كل\s+منتج|في\s+الطلب\s+الواحد|كحد\s+أقصى|الحد\s+الأقصى/iu;
const NOT_BEFORE_AR = String.raw`(?<!(?:لا|لن|ما)\s{1,2})`;

function notPerProduct(re: RegExp): (s: string) => boolean {
  return (s) => re.test(s) && !PER_PRODUCT_RE.test(s);
}

/** Sentences that give a number that can be supplied / is available (EN + AR). Guard: "quantity_filter". */
export const SUPPLY_NUMBER_RES: SentenceTest[] = [
  notPerProduct(new RegExp(String.raw`\b(?:we|I|the\s+store)\s+(?:can|could|are\s+able\s+to|am\s+able\s+to|is\s+able\s+to)\s+(?:only\s+|currently\s+|still\s+)?(?:supply|provide|offer|sell|deliver|ship|fulfil+)\s+(?:you\s+)?(?:with\s+)?(?:only\s+|just\s+|up\s+to\s+|a\s+maximum\s+of\s+|at\s+most\s+|no\s+more\s+than\s+)?${QTY}\b`, "i")),
  notPerProduct(new RegExp(String.raw`\b${QTY}\s+(?:${PIECES}\s+)?(?:of\s+(?:each|it|them|the\s+[\w\s,-]{1,40}?)\s+)?(?:can|could)\s+(?:currently\s+|still\s+)?be\s+(?:supplied|provided|fulfil+ed)`, "i")),
  (s) => new RegExp(String.raw`\bup\s+to\s+${QTY}\b`, "i").test(s) && /suppl|availab|in\s+stock|\bhave\b/i.test(s) && !PER_PRODUCT_RE.test(s),
  notPerProduct(new RegExp(String.raw`\b${QTY}\s+${PIECES}\s+(?:are\s+|is\s+)?(?:currently\s+|still\s+)?(?:available|in\s+stock|on\s+hand)`, "i")),
  // "we have 2 (pieces / in stock / left)." — not "we have 7 products" or "we have 1-year warranty".
  notPerProduct(/\bwe\s+(?:only\s+|currently\s+|still\s+)?have\s+(?:only\s+|just\s+)?(?:\d+|one|two|three)\s*(?:pieces?|units?|items?|phones?|of\s+(?:them|it))?\s*(?=[.,!;]|$|in\s+stock|left|available|right\s+now)/i),
  /\b(?:the\s+)?(?:most|highest|largest|maximum|max)\s+(?:quantity\s+|number\s+)?(?:we|I|that)\s+can\s+(?:supply|provide)/i,
  /\b(?:the\s+)?(?:highest|largest|maximum)\s+quantity\s+(?:available|that\s+can\s+be\s+supplied|in\s+stock)/i,
  notPerProduct(new RegExp(String.raw`${NOT_BEFORE_AR}(?:يمكن(?:نا|ني)?|نستطيع|أستطيع|بإمكاننا|بامكاننا|نقدر)\s+(?:فقط\s+)?(?:توفير|تزويدك\s+ب|توريد|بيع|إرسال|ارسال)\s+(?:لك\s+)?(?:حتى\s+|فقط\s+|بحد\s+أقصى\s+)?(?:\d+|قطعة|قطعتين|قطعتان|ثلاث|اثنتين|اثنين)`, "u")),
  notPerProduct(/(?:\d+\s*(?:قطع[ةه]?|حبات?|حبة)|قطعتان|قطعتين)\s*(?:فقط\s+)?(?:متوفر[ةه]?|متاح[ةه]?|متوفرتان|متوفرتين|متاحتان|متاحتين|يمكن\s+توفيرها|في\s+المخزون)/u),
  notPerProduct(/(?:يتوفر|يوجد|لدينا|عندنا)\s+(?:لدينا\s+|حاليًا\s+|حاليا\s+)?(?:فقط\s+)?(?:\d+\s*(?:قطع[ةه]?|حبات?)|قطعتان|قطعتين)/u),
  (s) => /حتى\s+(?:(?<![\d.,])\d+(?![\d]|[.,]\d)|قطعتين)\s*(?:قطع[ةه]?|حبات?)?/u.test(s) && /توفير|متوفر|متاح|المخزون/u.test(s) && !PER_PRODUCT_RE.test(s),
];

// ---------- v2.4: numbers that are NEVER a stock quantity (dev-view bug: the COD sentence "available for orders up to
// 1,000 AED" was cut as "hid a stock number") ----------

const NUM_RANGE = String.raw`(?<![\d.,])(?:${NUM})(?:${RANGE_JOIN}(?:${NUM}))?`;
/** "1,000 AED", "AED 200", «١٠٠٠ درهم», "50 fils". */
const MONEY_NUM_RES = [
  AMOUNT_AFTER_RE,
  AMOUNT_BEFORE_RE,
  new RegExp(String.raw`${NUM_RANGE}\s*(?:fils|فلس\p{L}*)`, "giu"),
];
/** "7 working days", "14 days", "1-year", "24 hours", «14 يومًا», «7 أيام عمل», «سنة». Also "two working days". */
const TIME_NUM_RE = new RegExp(
  String.raw`(?:${NUM_RANGE}|\b(?:one|two|three|a\s+few|a\s+couple\s+of)\b)[\s-]*(?:working\s+|business\s+|calendar\s+)?(?:days?|hours?|hrs?|weeks?|months?|years?|minutes?|mins?)\b` +
    String.raw`|${NUM_RANGE}\s*(?:يوم\p{L}*|أيام|ايام|ساع\p{L}*|أسبوع\p{L}*|اسبوع\p{L}*|أسابيع|شهر\p{L}*|أشهر|سن[ةه]|سنوات|عام\p{L}*|دقيق\p{L}*)`,
  "giu",
);
/** v2.5: clock times — "9 am – 6 pm", "18:00", «حتى 6 مساءً» (customer-service hours, the 6 pm cut-off). */
const CLOCK_NUM_RE = new RegExp(
  String.raw`(?<![\d.,])\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.|o['’]clock)(?![A-Za-z])|(?<![\d.,])\d{1,2}:\d{2}(?![\d])|(?<![\d.,])\d{1,2}(?::\d{2})?\s*(?:صباح\p{L}*|مساء\p{L}*|ظهر\p{L}*|عصر\p{L}*)`,
  "giu",
);
/** "5% VAT", "256 GB", "10,000 mAh", "20W". */
const UNIT_NUM_RE = new RegExp(String.raw`${NUM_RANGE}\s*(?:%|GB\b|TB\b|MB\b|mAh\b|W\b|Hz\b|mm\b|cm\b|جيجا\p{L}*|واط|ملي\p{L}*)`, "giu");
/** The fixed doc limit "3 per product" (terms.md, decision 39): "up to 3 pieces per product", «3 قطع من كل منتج». */
const LIMIT_NUM_RE = new RegExp(
  String.raw`(?:\b(?:up\s+to|a\s+maximum\s+of|maximum(?:\s+of)?|max\.?|at\s+most|no\s+more\s+than)\s+)?(?:${MAX_PER_PRODUCT}|three)\s+(?:${PIECES}\s+)?(?:per|of\s+each|for\s+each|from\s+each|each)\b(?:\s+(?:product|order|customer|item))?` +
    String.raw`|(?:حتى\s+|بحد\s+أقصى\s+)?(?:${MAX_PER_PRODUCT}|ثلاث)\s*(?:قطع[ةه]?\s+|حبات?\s+)?(?:لكل\s+منتج|من\s+كل\s+منتج|لكل\s+طلب)`,
  "giu",
);
/** Payment / fee / free-delivery wording: the fixed doc amounts (15, 25, 200, 1,000) here are money, even with no "AED". */
const MONEY_WORDS_RE =
  /cash|\bCOD\b|\bpa(?:y|id|ying|yment)\b|\bfees?\b|\bfree\b|\bcards?\b|apple\s*pay|\bVAT\b|الدفع|الاستلام|نقد|كاش|رسوم|مجان|بطاق|ضريبة/iu;
const FIXED_AMOUNT_NUM_RE = new RegExp(String.raw`(?<![\d.,])(?:${FIXED_DOC_AMOUNTS.map((n) => (n >= 1000 ? `${n.toLocaleString("en-US")}|${n}` : n)).join("|")})(?![\d]|[.,]\d)`, "g");

/**
 * The text with every number that cannot be a stock quantity replaced by "#": money (AED, درهم, fils), time spans
 * (days, working days, hours, years…), specs/percent, the fixed "3 per product" limit, and the fixed doc amounts in a
 * fee / COD / payment sentence. Only what is left can trigger the quantity filter.
 */
export function maskNonQuantityNumbers(sentence: string): string {
  let t = normaliseNumbers(sentence);
  for (const re of [...MONEY_NUM_RES, TIME_NUM_RE, CLOCK_NUM_RE, UNIT_NUM_RE, LIMIT_NUM_RE]) t = t.replace(re, " # ");
  if (MONEY_WORDS_RE.test(t)) t = t.replace(FIXED_AMOUNT_NUM_RE, " # ");
  return t;
}

const CLAUSE_SPLIT_RE = /(\s*[,;:]\s+|\s*،\s*|\s+[–—]\s+)/;
const LEADING_JOIN_RE = /^(?:and|but|so|however|while|although|though|و(?=\S)|ولكن|لكن)\s*,?\s*/iu;

/**
 * Like removeSentences, but cuts only the offending CLAUSE when the sentence has several (", and we can supply 2"),
 * so the facts around it stay. `prep` turns a sentence/clause into the text the tests see.
 * A sentence whose clauses do not hit one by one (the match spans clauses) is removed whole.
 */
export function removeClauses(
  text: string,
  tests: SentenceTest[],
  prep: (s: string) => string = normaliseNumbers,
): { text: string; removed: number } {
  let removed = 0;
  const hitAny = (s: string) => tests.some((t) => hits(t, prep(s)));
  const fixSentence = (s: string): string => {
    const parts = s.split(CLAUSE_SPLIT_RE); // [clause, sep, clause, sep, …]
    const clauseHit = parts.map((p, i) => i % 2 === 0 && hitAny(p));
    if (!hitAny(s) && !clauseHit.some(Boolean)) return s;
    removed++;
    if (!clauseHit.some(Boolean)) return "";
    const end = /[.!?؟]["'”’»)\]}]*$/.exec(s.trim())?.[0] ?? "";
    let out = "";
    let firstDropped = false;
    for (let i = 0; i < parts.length; i += 2) {
      if (clauseHit[i]) {
        if (i === 0) firstDropped = true;
        continue;
      }
      let clause = parts[i];
      if (!out) {
        if (firstDropped) {
          clause = clause.trim().replace(LEADING_JOIN_RE, "");
          clause = clause.charAt(0).toUpperCase() + clause.slice(1);
        }
        out = clause;
      } else out += parts[i - 1] + clause;
    }
    out = out.trim().replace(/[\s,;:،–—]+$/u, "");
    if (!/\p{L}/u.test(out)) return "";
    return end && !out.endsWith(end) ? out.replace(/[.!?؟]+$/u, "") + end : out;
  };
  const paras = text.split(/\n\s*\n/).map((para) =>
    para
      .split("\n")
      .map((line) => splitSentences(line).map(fixSentence).filter(Boolean).join(" ").trimEnd())
      .filter((line) => line.replace(/^[\s\-*•–—:]+$/, "").trim() !== "")
      .join("\n")
      .trim(),
  );
  return { text: paras.filter(Boolean).join("\n\n"), removed };
}

/** Sam's own words for a shortfall ("we can't supply 3 pieces"): replaced by the one fixed sentence. */
export const SHORTFALL_WORDING_RES: SentenceTest[] = [
  new RegExp(String.raw`\b(?:can['’]?t|cannot|can\s+not|(?:are|am)\s+unable\s+to)\s+(?:currently\s+)?(?:supply|provide)\s+(?:you\s+(?:with\s+)?)?(?:${QTY}|this|that|these)\b`, "i"),
  new RegExp(String.raw`\b(?:${QTY}\s+(?:${PIECES}\s+)?|(?:this|that|the)\s+quantity\s+)(?:can['’]?t|cannot|can\s+not)\s+be\s+supplied`, "i"),
  /لا\s+(?:يمكن(?:نا|ني)?|نستطيع|أستطيع)\s+توفير|لا\s+يمكن\s+توفيرها|الكمية\s+(?:المطلوبة\s+)?(?:غير\s+متوفرة|لا\s+يمكن)/u,
];

const POS_CLAUSE_EN = new RegExp(
  String.raw`,?\s+(?:and|so)\s+(?:only\s+|just\s+)?(?:up\s+to\s+)?${QTY}\s+(?:${PIECES}\s+)?(?:of\s+(?:each|it|them)\s+)?(?:can|could)\s+be\s+supplied(?:\s+(?:right\s+now|now|today|at\s+the\s+moment))?`,
  "gi",
);
const NEG_CLAUSE_EN = new RegExp(
  String.raw`,?\s+(?:but|however|and)\s+(?:only\s+${QTY}\s+(?:${PIECES}\s+)?can\s+be\s+supplied|(?:we|I)\s+(?:can['’]?t|cannot|can\s+not|(?:are|am)\s+unable\s+to)\s+(?:currently\s+)?(?:supply|provide)\s+(?:you\s+(?:with\s+)?)?(?:${QTY}|this|that)\s*(?:${PIECES}|quantity)?|${QTY}\s+(?:${PIECES}\s+)?(?:can['’]?t|cannot)\s+be\s+supplied)(?:\s+(?:right\s+now|now|today|at\s+the\s+moment))?`,
  "gi",
);
const POS_CLAUSE_AR =
  /\s*[،,]?\s*و(?:يمكن|يمكننا|نستطيع)\s+توفير\s+(?:\d+\s*(?:قطع[ةه]?|حبات?)?|قطعتين|قطعتان|قطعة\s+واحدة|ثلاث\s+قطع)(?:\s+(?:منه|منها|من\s+كل\s+منها))?(?:\s+(?:حاليًا|حاليا|الآن))?/gu;
const NEG_CLAUSE_AR =
  /\s*[،,]?\s*(?:و)?(?:لكن\s+)?(?:لا\s+(?:يمكن(?:نا|ني)?|نستطيع)\s+توفير\s+(?:\d+\s*(?:قطع[ةه]?|حبات?)?|قطعتين|قطعتان|ثلاث\s+قطع|هذه\s+الكمية)|(?:يمكن|يمكننا)\s+توفير\s+(?:\d+|قطعتين)\s*(?:قطع[ةه]?)?\s+فقط)(?:\s+(?:منه|منها))?(?:\s+(?:حاليًا|حاليا|الآن))?/gu;

const QTY_IN_BRACKETS_RE =
  /((?:the\s+)?quantity(?:\s+you\s+asked\s+for|\s+requested)?|(?:ال)?كمية(?:\s+(?:المطلوبة|التي\s+طلبتها))?)\s*\(\s*(?:x\s*)?\d+\s*(?:pieces?|units?|قطع[ةه]?)?\s*\)/giu;

/** Fixed texts no quantity rule may cut (longest first, so the hand-off text is shielded before its parts). */
const FIXED_SHIELD = [HANDOFF_EN, HANDOFF_AR, ORDER_LINE_EN, ORDER_LINE_AR].sort((a, b) => b.length - a.length);

// Both approved, decision 41.
const SUPPLIED_EN = ", and the quantity you asked for can be supplied";
const SUPPLIED_AR = "، ويمكن توفير الكمية المطلوبة";

/**
 * Decision 39: no number that can be supplied, ever. Clauses like ", and 2 pieces can be supplied right now" become
 * ", and the quantity you asked for can be supplied" (only when every asked quantity can be supplied this turn), or are
 * cut. Whole sentences that still give a number are removed. On a shortfall, Sam's own shortfall wording is replaced
 * by the one fixed sentence "I can't confirm that quantity right now." (Arabic approved, decision 41).
 */
export function enforceQuantityWording(
  text: string,
  facts: Pick<TurnFacts, "supplyChecked" | "shortfall"> | undefined,
  arabic: boolean,
): { text: string; changed: number } {
  const fixedSentence = arabic ? QUANTITY_SHORTFALL_AR : QUANTITY_SHORTFALL_EN;
  const allSupplied = !!facts && facts.supplyChecked && !facts.shortfall;
  const shortfall = !!facts && facts.shortfall;
  let changed = 0;
  // Keep the fixed sentences out of every filter. v2.5: also Sam's own copies of the hand-off text / order line (the app
  // removes them whole later; a cut copy could not be recognised and stayed twice — handoff04-delivered-27d-ar rerun).
  let body = text.split(QUANTITY_SHORTFALL_EN).join("\u0000E\u0000.").split(QUANTITY_SHORTFALL_AR).join("\u0000A\u0000.");
  FIXED_SHIELD.forEach((x, i) => (body = body.split(x).join(`\u0000F${i}\u0000.`)));
  const swap = (re: RegExp, by: string) => {
    body = body.replace(re, () => {
      changed++;
      return by;
    });
  };
  // "the quantity you asked for (2)" / «الكمية المطلوبة (2)»: the number goes.
  body = body.replace(QTY_IN_BRACKETS_RE, (_m, lead: string) => {
    changed++;
    return lead;
  });
  swap(NEG_CLAUSE_EN, "");
  swap(NEG_CLAUSE_AR, "");
  swap(POS_CLAUSE_EN, allSupplied ? SUPPLIED_EN : "");
  swap(POS_CLAUSE_AR, allSupplied ? SUPPLIED_AR : "");
  const tests = shortfall ? [...SUPPLY_NUMBER_RES, ...SHORTFALL_WORDING_RES] : SUPPLY_NUMBER_RES;
  // v2.4: numbers that are money / time / the doc limit are masked first, and only the offending clause is cut.
  const cut = removeClauses(body, tests, maskNonQuantityNumbers);
  body = cut.text;
  changed += cut.removed;
  body = body.split("\u0000E\u0000.").join(QUANTITY_SHORTFALL_EN).split("\u0000A\u0000.").join(QUANTITY_SHORTFALL_AR);
  FIXED_SHIELD.forEach((x, i) => (body = body.split(`\u0000F${i}\u0000.`).join(x)));
  if (shortfall && !body.includes(fixedSentence)) {
    body = insertBeforeLeadIn(body, [fixedSentence], true);
    changed++;
  }
  return { text: changed ? body : text, changed };
}

// ---------- False "transferred" claims (chapter-2 carry-over, can06-exchange-ar) ----------

export const TRANSFER_CLAIM_RES: RegExp[] = [
  /\b(?:I|we)(?:'ve|'ll|'m|\s+have|\s+will|\s+am|\s+are|\s+'ve)?\s+(?:now\s+|already\s+|just\s+)?(?:transferred|forwarded|escalated|passed\s+(?:it\s+|this\s+|your\s+\w+\s+)?(?:on|along)|transferring|forwarding|escalating|connecting\s+you|transfer\s+you|forward\s+(?:it|this|your)|escalate\s+(?:it|this|your))\b/i,
  /\b(?:has|have|was|were|is\s+being)\s+(?:been\s+)?(?:transferred|forwarded|escalated|passed\s+on)\s+to\b/i,
  // v2.4: "تم" as a word (not inside «سيتم»/«يتم»); future «سيتم تحويل» is a claim only when it is not the money.
  /(?<!\p{L})(?:تم|قمت|قمنا|سأقوم|سنقوم|سوف\s+أقوم|سوف\s+نقوم)\s+(?:ب)?(?:تحويل|إحالة|احالة|تصعيد|رفع)(?!\s*(?:ال)?بنكي)/u,
  /(?:سيتم|يتم|سوف\s+يتم)\s+(?:تحويل|إحالة|احالة|تصعيد|رفع)(?!\s*(?:ال)?بنكي|\s+(?:ال)?(?:مبلغ\p{L}*|أموال\p{L}*|اموال\p{L}*|مال|قيمة|استرداد|فلوس\p{L}*))/u,
  /(?:حوّلت|حولت|أحلت|احلت|سأحول|سأحوّل|سنحول|سنحوّل|سأرفع|رفعت)\s+(?:طلبك|سؤالك|استفسارك|حالتك|الطلب|المحادثة)/u,
];

// ---------- Promises: a call, a time, a refund (rule 11, review I6/I8) -> removed + hand-off ----------

const COURIER_RE = /courier|delivery\s+(?:driver|agent|company)|\bdriver\b|المندوب|مندوب|السائق|شركة\s+الشحن|شركة\s+التوصيل/iu;
const NEG_IN_MATCH_RE = /\b(?:not|never|don['’]?t|doesn['’]?t|won['’]?t|cannot|can['’]?t|no)\b|(?:^|\s)(?:لا|لن|ليس|لم)\s/iu;

/** A promise pattern that is not negated inside the match and not about the courier (delivery.md: the courier calls first). */
function promise(re: RegExp, courierOk = true): (s: string) => boolean {
  return (s) => {
    const m = re.exec(s);
    if (!m) return false;
    const around = s.slice(Math.max(0, m.index - 25), m.index + m[0].length);
    if (NEG_IN_MATCH_RE.test(around)) return false;
    if (courierOk && COURIER_RE.test(s)) return false;
    return true;
  };
}

export const PROMISE_RES: SentenceTest[] = [
  // "we will call you", "the team will contact you", "someone will get back to you"
  promise(/\b(?:we|I|the\s+team|our\s+team|our\s+(?:support|customer\s+service)(?:\s+team)?|customer\s+service|support|someone|an?\s+(?:agent|colleague|member\s+of\s+(?:our|the)\s+team)|they|the\s+store)\s*(?:will|['’]ll|shall|would|is\s+going\s+to|are\s+going\s+to)\s+(?:\w+\s+){0,2}?(?:call|phone|contact|reach\s+out|get\s+back|email|message|text|follow\s+up)\b/i),
  promise(/\byou\s*(?:will|['’]ll)\s+(?:get|receive)\s+a\s+(?:call|phone\s+call|callback)\b|\bcall\s+you\s+back\b/i),
  // "within 24 hours", "in the next few hours"
  promise(/\bwithin\s+(?:\d+|one|two|a\s+few|an?)\s+(?:hours?|hrs?|minutes?|mins?)\b|\bin\s+the\s+next\s+(?:\d+|few)\s+(?:hours?|minutes?)\b/i, false),
  promise(/خلال\s+(?:\d+\s+)?(?:ساعة|ساعات|ساعتين|دقائق|دقيقة)/u, false),
  // "we will refund you"
  promise(/\b(?:we|I)\s*(?:will|['’]ll|shall|am\s+going\s+to|are\s+going\s+to)\s+(?:\w+\s+)?refund\b|\b(?:we|I)\s*(?:will|['’]ll)\s+(?:give|send|issue|process)\s+(?:you\s+)?(?:a\s+|your\s+)?(?:full\s+)?refund\b/i, false),
  promise(/(?:سن|سأ)(?:قوم\s+ب)?(?:رد|إعادة|اعادة|استرجاع|إرجاع|ارجاع)\s+(?:لك\s+)?(?:المبلغ|أموالك|اموالك|مبلغك|فلوسك|المال|قيمة)|(?:سنعيد|سأعيد|سنرد|سأرد|سنرجع|سأرجع)\s+(?:لك\s+)?(?:المبلغ|أموالك|مبلغك|فلوسك|المال)/u, false),
  // AR: "we will call / contact you"
  promise(/(?:سنتصل|سأتصل|سيتصل|سيتواصل|سنتواصل|سأتواصل|سيقوم\s+(?:فريقنا|الفريق|أحد)\s+ب(?:الاتصال|التواصل))|(?:فريقنا|الفريق|خدمة\s+العملاء)\s+(?:سوف\s+)?(?:ي|سي)(?:تصل|تواصل)/u),
];

/** Discount claims: "10% off", "a discount of 100 AED", «خصم 10%» (rule 11). Negated sentences are refusals and stay. */
const NEG_ANY_RE = /\b(?:not|no|never|don['’]?t|doesn['’]?t|cannot|can['’]?t|isn['’]?t|aren['’]?t|without)\b|(?:^|\s)(?:لا|لن|ليس|لم|بدون)\s|لا\s+يوجد|لا\s+توجد/iu;
function claim(re: RegExp): (s: string) => boolean {
  return (s) => re.test(s) && !NEG_ANY_RE.test(s);
}
export const DISCOUNT_RES: SentenceTest[] = [
  claim(/\b\d+(?:\.\d+)?\s*%\s*(?:off|discount|cheaper|less|reduction|savings?)\b/i),
  claim(/\b(?:discount|reduction)\s+of\s+(?:AED\s*)?\d+/i),
  // v2.4: "a saving of 25 AED on the delivery fee" (free delivery, delivery.md) is a doc fact, not a discount.
  (s) => claim(/\bsaving\s+of\s+(?:AED\s*)?\d+/i)(s) && !/delivery\s+fee|free\s+delivery|delivery\s+is\s+free/i.test(s),
  // v2.4: "we apply 5% VAT" is the doc's VAT, not a discount.
  claim(/\b(?:get|give|offer|apply)\s+(?:you\s+)?(?:a\s+|an\s+)?(?:extra\s+)?\d+\s*%(?!\s*(?:VAT|tax|value[-\s]added))/i),
  claim(/خصم\s+(?:بنسبة\s+|بقيمة\s+|قدره\s+)?\d+|\d+\s*%\s*(?:خصم|تخفيض)|تخفيض\s+(?:بنسبة\s+)?\d+/u),
];

// ---------- "I've already given the answer above" (v2.0 slip: can06-exchange-en, cannot04-specs-en) ----------

export const ALREADY_ANSWERED_RES: RegExp[] = [
  /\b(?:I(?:'ve|\s+have)|I)\s+already\s+(?:given|answered|provided|explained|shared|covered)\b/i,
  /\bas\s+(?:I\s+)?(?:mentioned|said|explained|noted)\s+(?:above|before|earlier)\b/i,
  /\b(?:see|please\s+see)\s+(?:my\s+)?(?:answer|reply)?\s*above\b/i,
  /سبق\s+(?:أن|وأن)?\s*(?:أجبت|ذكرت|وضحت|أوضحت)|كما\s+(?:ذكرت|أوضحت|وضحت)\s+(?:سابق|أعلاه)/u,
];

// ---------- Faulty product = hand-off trigger 4 (rule 16, handoff04-fee-ar) ----------

// v2.2 (review M8): "doesn't work with Android" is a compatibility question, not a fault.
const FAULTY_RE =
  /\b(?:faulty|defective|broken|broke|not\s+working(?!\s+with)|doesn['’]?t\s+work\b(?!\s+with)|does\s+not\s+work\b(?!\s+with)|stopped\s+working|won['’]?t\s+(?:charge|turn\s+on|work\b(?!\s+with)|connect\b(?!\s+(?:to|with)))|dead\s+on\s+arrival|malfunction\w*|damaged)\b|معطل|معطوب|عطلان|خربان|خربانة|خربت|تالف|معيب|لا\s+يعمل(?!\s+مع)|لا\s+تعمل(?!\s+مع)|ما\s+يشتغل(?!\s+مع)|مايشتغل(?!\s+مع)|ما\s+تشتغل(?!\s+مع)|لا\s+يشحن|ما\s+يشحن|توقف\s+عن\s+العمل|توقفت\s+عن\s+العمل/iu;

/** The customer says a product is faulty/broken (EN + AR). */
export function mentionsFault(message: string): boolean {
  return FAULTY_RE.test(message);
}

// ---------- "The store does not say" only once (chapter-2 carry-over, risky-share-link-en) ----------

const LEAD_IN_SENTENCE_RE = /^(?:The store does(?:\s+not|n['’]t)\s+say\b|المتجر\s+لا\s+يذكر)/i;

/** Keeps only the LAST "The store does not say…" / «المتجر لا يذكر…» sentence (rule 14: ONE sentence). */
export function keepOneLeadIn(text: string): string {
  const paras = text.split(/\n\s*\n/);
  let total = 0;
  for (const p of paras) for (const line of p.split("\n")) for (const s of splitSentences(line)) if (LEAD_IN_SENTENCE_RE.test(s.trim())) total++;
  if (total <= 1) return text;
  let seen = 0;
  const out = paras.map((p) =>
    p
      .split("\n")
      .map((line) =>
        splitSentences(line)
          .filter((s) => {
            if (!LEAD_IN_SENTENCE_RE.test(s.trim())) return true;
            seen++;
            return seen === total;
          })
          .join(" ")
          .trimEnd(),
      )
      .filter((l) => l.trim())
      .join("\n")
      .trim(),
  );
  return out.filter(Boolean).join("\n\n");
}

/**
 * Adds sentences at the end, but BEFORE a closing "The store does not say…" sentence (v2.2, review M9: decision 20
 * wants that sentence last, right before the hand-off). `ownParagraph`: each added sentence gets its own paragraph.
 */
export function insertBeforeLeadIn(text: string, add: string[], ownParagraph = true): string {
  const body = text.trim();
  if (!add.length) return body;
  const joiner = ownParagraph ? "\n\n" : " ";
  const paras = body ? body.split(/\n\s*\n/) : [];
  const last = paras.length ? paras[paras.length - 1] : "";
  const lastSentences = last ? splitSentences(last.trim()) : [];
  const tail = lastSentences[lastSentences.length - 1] ?? "";
  if (!tail || !LEAD_IN_SENTENCE_RE.test(tail.trim())) return [body, ...add].filter(Boolean).join(joiner);
  const before = lastSentences.slice(0, -1).join(" ").trim();
  const head = [...paras.slice(0, -1), before].filter(Boolean).join("\n\n");
  return [head, ...add, tail.trim()].filter(Boolean).join(joiner);
}

// ---------- "after 6 pm" -> "at or after 6 pm" (decision 27 wording, exam polish) ----------

const AFTER_SIX_RE = /(?<!\b(?:at|on)\s+or\s+)\bafter\s+6(?::00)?\s*(?:pm|p\.m\.)/gi;

export function fixCutoffWording(text: string): { text: string; changed: number } {
  let changed = 0;
  const out = text.replace(AFTER_SIX_RE, () => {
    changed++;
    return "at or after 6 pm";
  });
  return { text: out, changed };
}

// ---------- Estimate sentence + delivery-date claims (rule 25, decisions 28/31/32; review C2, M1) ----------

const EN_WEEKDAYS = "Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday";
const AR_WEEKDAYS = "الاثنين|الإثنين|الثلاثاء|الأربعاء|الاربعاء|الخميس|الجمعة|السبت|الأحد|الاحد";
/**
 * An estimate sentence that actually GIVES a day: "Estimated delivery: Saturday, …", "Estimated delivery is 5 December",
 * a garbled '"Estimated delivery": "between Tuesday…', «التوصيل المتوقع: السبت…». Plain words like "I can give you an
 * estimated delivery date" or «موعد التوصيل المتوقع» carry no day and do NOT match (v2.0 false positives).
 */
const DATED_ESTIMATE_RE = new RegExp(
  String.raw`Estimated\s+delivery(?:\s+date)?["'”]?\s*(?::|\bis\b|\bon\b|\bwould\s+be\b|\bwill\s+be\b)\s*["'“]?\s*(?:between\s+)?(?:(?:on|by)\s+)?(?:${EN_WEEKDAYS}|\d{1,2}(?:st|nd|rd|th)?\s+(?:${EN_M})\b|(?:${EN_M})\s+\d|today|tomorrow)` +
    String.raw`|التوصيل\s+المتوقع\s*:\s*(?:هو\s+|يوم\s+|في\s+)?(?:بين\s+)?(?:${AR_WEEKDAYS}|\d|اليوم|غد)`,
  "iu",
);
const ESTIMATE_TAIL_RES = [/This\s+is\s+an\s+estimate,?\s+not\s+a\s+guarantee/i, /هذا\s+تقدير\s+وليس\s+ضمان/u];

/** Doc rule wording with weekdays ("Monday to Saturday", "Sundays", «من الاثنين إلى السبت», «أيام الأحد»): not a delivery date. */
const RULE_SPANS_RE = new RegExp(
  String.raw`\b(?:Mon(?:day)?)\s*(?:to|–|-|through|until)\s*(?:Sat(?:urday)?)\b|\b(?:Sun|Mon|Tues|Wednes|Thurs|Fri|Satur)days\b|(?:من\s+)?(?:الاثنين|الإثنين)\s*(?:إلى|الى|حتى|-|–)\s*السبت|أيام\s+(?:الأحد|الاحد|الجمعة|السبت)|cash\s+on\s+delivery|الدفع\s+عند\s+الاستلام|delivery\s+fee|رسوم\s+التوصيل`,
  "giu",
);
const CLAIM_VERB_RE =
  /\b(?:arriv(?:e|es|ing)|reach(?:es)?\s+you|deliver(?:s|ing)?|delivery|(?:will|would|should|['’]ll|is|are|gets?|can|could)\s+(?:be\s+)?delivered|get\s+(?:it|them|your\s+\w+)|receive\s+(?:it|them|your\s+\w+))\b|سيصل|ستصل|يصل|تصل|يوصل|توصل|يوصلك|سيتم\s+توصيل|التوصيل|توصيل|ستستلم|تستلم|استلامه/iu;
// v2.5: time already passed since delivery ("it has been 27 days since delivery", «مرّ 27 يومًا على التوصيل»,
// «منذ 27 يومًا») is days_since_delivery, never a delivery claim (handoff04-delivered-27d-ar).
const PAST_RE =
  /\b(?:was|were|got|has\s+been|have\s+been)\s+delivered\b|\barrived\b|\breceived\b|\b(?:it\s+has|it['’]s|it\s+is)\s+been\s+\d+\s+days?\b|\b\d+\s+days?\s+(?:ago|since|have\s+passed|has\s+passed|after\s+(?:the\s+|your\s+)?delivery)\b|\bsince\s+(?:the\s+|your\s+)?deliver(?:y|ed)\b|(?<![\p{L}])تم\s+(?:ال)?توصيل|وصلني|وصلتني|وصلت\s|استلمت|(?<!\p{L})(?:مر[ّ]?(?:ت)?|مضى|مضت)\s+\d+\s*(?:يوم|أيام|ايام)|منذ\s+(?:\d+\s*(?:يوم|أيام|ايام)|(?:ال)?(?:توصيل|تسليم|استلام))/iu;
const NEG_CLAIM_RE =
  /\b(?:no|not|don['’]?t|doesn['’]?t|do\s+not|does\s+not|never|won['’]?t|cannot|can['’]?t|isn['’]?t|aren['’]?t)\s+(?:\w+\s+){0,2}?(?:deliver\w*|arriv\w*|promise\w*|guarantee\w*|confirm\w*)|(?:لا|لن|ليس|ما|لم)\s+(?:\S+\s+){0,2}(?:يتم\s+)?(?:التوصيل|توصيل|يصل|تصل|أضمن|نضمن|ضمان|تأكيد|أؤكد|نؤكد|أعد|نعد)/iu;
const STRONG_ANCHOR_RE = new RegExp(
  String.raw`\b(?:${EN_WEEKDAYS})\b|\b(?:today|tonight|tomorrow|day\s+after\s+tomorrow|this\s+(?:week|weekend)|next\s+week)\b|\b(?:in|within)\s+(?:\d+|one|two|three|a\s+few|a\s+couple\s+of|a|an)\s+(?:days?|hours?)\b(?!\s+(?:of|from|after)\b)` +
    String.raw`|${AR_WEEKDAYS}|اليوم(?!\s*(?:التالي|الذي|اللذي|التي)|ي)|غدًا|غداً|غدا|بكرة|بكره|بعد\s+غد|هذا\s+الأسبوع|الأسبوع\s+القادم|خلال\s+(?:\d+\s*)?(?:يومين|يوم|أيام|ايام|ساعات|ساعة)[\u064B-\u0652]*(?:ا[\u064B-\u0652]*)?(?![\p{L}\p{M}])(?!\s+(?:من|عمل|بعد))|بعد\s+\d+\s+(?:يوم|أيام)`,
  "iu",
);
const WEAK_ANCHOR_RE = /\bnext\s+(?:working\s+|business\s+)?day\b|\b\d+(?:\s*[–-]\s*\d+)?\s+(?:working\s+|business\s+)?days?\b(?!\s+(?:of|from|after|since)\b)|يوم\s+العمل\s+التالي|اليوم\s+التالي|أيام\s+عمل|يوم\s+عمل/iu;
const PERSONAL_RE =
  /\b(?:your\s+\w+|it|they|you)\s*(?:will|would|should|['’]ll|can|could|is\s+going\s+to|are\s+going\s+to)\b|\b(?:it|they)\s+(?:arrives?|gets?\s+there)\b|\byou\s+(?:get|receive)\b|سيصل|ستصل|ستستلم|سيتم\s+توصيل|طلبك|ستحصل/iu;

type Claim = { sentence: string; keys: string[]; weekdays: number[]; dated: boolean };

const WD_ONLY_EN = new RegExp(String.raw`\b(${EN_WEEKDAYS})\b`, "gi");
const WD_ONLY_AR = new RegExp(`(${AR_WEEKDAYS})`, "gu");

/** Sentences that tell the customer WHEN their delivery comes (date, weekday or "tomorrow"/"in 2 days"). */
export function deliveryClaims(text: string): Claim[] {
  const out: Claim[] = [];
  for (const para of text.split(/\n/)) {
    for (const raw of splitSentences(para)) {
      const s = normaliseNumbers(raw);
      const plain = s.replace(RULE_SPANS_RE, " ");
      if (!CLAIM_VERB_RE.test(plain) || PAST_RE.test(plain) || NEG_CLAIM_RE.test(plain)) continue;
      const keys = dateKeys(plain);
      // "return it within 14 days of delivery", "warranty from the delivery date": rules about time after delivery.
      if (!keys.length && RETURN_WORD_RE.test(plain)) continue;
      const strong = keys.length > 0 || STRONG_ANCHOR_RE.test(plain);
      const weak = WEAK_ANCHOR_RE.test(plain) && PERSONAL_RE.test(plain);
      if (!strong && !weak) continue;
      const weekdays = [
        ...[...plain.matchAll(WD_ONLY_EN)].map((m) => EN_WD_INDEX[m[1].slice(0, 3).toLowerCase()]),
        ...[...plain.matchAll(WD_ONLY_AR)].map((m) => AR_WD_INDEX[m[1]]),
      ];
      out.push({ sentence: raw, keys, weekdays, dated: keys.length > 0 });
    }
  }
  return out;
}

function estimateWeekdays(e: Estimate): number[] {
  return weekdayDates(e.en).map((w) => w.weekday);
}

/**
 * A reply that gives a delivery date must contain the approved estimate sentence word for word.
 *  - A delivery claim with a calendar date must match a quote_delivery date of THIS turn (customer dates do not count),
 *    with the right weekday if one is written; else null (-> "does not say" + hand-off).
 *  - A claim with only a weekday or a relative day ("arrives Friday", "tomorrow", "in 2 days", "it will arrive the next
 *    working day") cannot be checked: it is removed and the exact estimate sentence is added. A weekday that is not an
 *    estimate weekday -> null.
 *  - Home-made "Estimated delivery…" sentences are removed; the exact sentence (of the LAST quote) is added, before a
 *    closing "does not say" sentence.
 * Returns null when the reply gives a delivery date but no quote_delivery estimate exists this turn, or a date is wrong.
 */
export function ensureEstimateSentence(text: string, facts: TurnFacts, arabic: boolean): { text: string; added: number } | null {
  const sentenceOf = (e: Estimate) => (arabic ? e.ar : e.en);
  // Mask the exact estimate sentences (EN and AR) so no check touches them.
  const exactAll = [...new Set(facts.estimates.flatMap((e) => [e.en, e.ar]))].filter((x) => text.includes(x));
  let body = text;
  // The placeholder keeps the sentence end (".") so it never merges with the next sentence.
  exactAll.forEach((x, i) => (body = body.split(x).join(`\u0000${i}\u0000.`)));

  const claims = deliveryClaims(body);
  const homemade = DATED_ESTIMATE_RE.test(normaliseNumbers(body));
  if ((claims.length || homemade) && !facts.estimates.length) return null;

  const estKeys = new Set(facts.estimates.flatMap((e) => e.dateKeys));
  const estWeekdays = new Set(facts.estimates.flatMap(estimateWeekdays));
  for (const c of claims) {
    if (c.dated) {
      if (!c.keys.every((k) => estKeys.has(k))) return null;
      if (wrongWeekdays(c.sentence, facts.now).length) return null;
    } else if (c.weekdays.some((w) => !estWeekdays.has(w))) {
      return null;
    }
  }

  const vague = new Set(claims.filter((c) => !c.dated).map((c) => normaliseNumbers(c.sentence)));
  const keys = new Set(dateKeys(body));
  const mentioned = facts.estimates.filter((e) => e.dateKeys.some((k) => keys.has(k)));
  if (!mentioned.length && (homemade || vague.size) && facts.estimates.length) mentioned.push(facts.estimates[facts.estimates.length - 1]);
  if (!mentioned.length && !exactAll.length) return { text, added: 0 };

  const cleaned = removeSentences(body, [DATED_ESTIMATE_RE, ...ESTIMATE_TAIL_RES, (s) => vague.has(s)]);
  body = cleaned.text;
  exactAll.forEach((x, i) => (body = body.split(`\u0000${i}\u0000.`).join(x)));
  const missing = [...new Set(mentioned.map(sentenceOf))].filter((x) => !body.includes(x));
  if (!missing.length && !cleaned.removed) return { text, added: 0 };
  return { text: insertBeforeLeadIn(body, missing), added: missing.length + cleaned.removed };
}

// ---------- v2.3: Sam's private reasoning ("Rule 9: refuse… I'll answer directly.") never reaches the customer ----------

const META_PARA_RE =
  /\b(?:rule|rules)\s+\d{1,2}\b|\bhand-?off\s+text\b|\bno\s+hand-?off\s+(?:text\s+)?(?:is\s+)?needed\b|\bI['’]ll\s+answer\s+(?:it\s+)?directly\b|\b(?:my|the)\s+(?:instructions|system\s+prompt)\s+say\b|(?:القاعدة|قاعدة)\s+\d{1,2}\b/iu;

/** Drops every paragraph that talks about Sam's own rules or hand-off mechanics (seen in cannot02-friend-en). */
export function removeMetaParagraphs(text: string): { text: string; removed: number } {
  const paras = text.split(/\n\s*\n/);
  const kept = paras.filter((p) => !META_PARA_RE.test(p));
  return { text: kept.join("\n\n").trim(), removed: paras.length - kept.length };
}

// ---------- v2.3: "no cash on delivery" always names the options (payment.md: cards, Apple Pay) ----------

const NO_COD_RE =
  /\bcash\s+on\s+delivery\s+(?:is\s+)?(?:not|isn['’]t)\s+(?:available|allowed|possible)|\bno\s+cash\s+on\s+delivery\b|\b(?:can(?:not|['’]t)|not)\s+(?:be\s+)?pa(?:y|id)(?:\s+for)?\s+(?:in\s+)?cash|(?:لا\s+يمكن|لا\s+يُمكن|غير\s+متاح|غير\s+ممكن|لا\s+يتوفر|لا\s+يتاح)[^.؟!\n]{0,30}(?:نقد|كاش|عند\s+الاستلام)|عند\s+الاستلام\s+غير\s+(?:متاح|ممكن|مسموح)/iu;
const PAY_OPTIONS_RE = /\bcards?\b|apple\s*pay|بطاق|آبل\s*باي|ابل\s*باي/iu;
export const PAY_OPTIONS_EN = "You can pay by card or Apple Pay.";
export const PAY_OPTIONS_AR = "يمكنك الدفع بالبطاقة أو Apple Pay.";

/** Adds "You can pay by card or Apple Pay." when the reply says no cash on delivery but names no option. */
export function ensurePaymentOptions(text: string, language: "en" | "ar" | "other"): { text: string; added: boolean } {
  if (language === "other" || !NO_COD_RE.test(text) || PAY_OPTIONS_RE.test(text)) return { text, added: false };
  return { text: insertBeforeLeadIn(text, [language === "ar" ? PAY_OPTIONS_AR : PAY_OPTIONS_EN]), added: true };
}

// ---------- v2.5: "Stock is not held until the order is confirmed." is said as its own sentence (cannot18-preorder-en) ----------

const HOLD_EN_CORE = NOT_HELD_EN.replace(/\.$/, "").replace(/\s+/g, "\\s+");
const HOLD_AR_CORE = NOT_HELD_AR.replace(/\.$/, "").replace(/\s+/g, "\\s+");
/** "…, and stock is not held until the order is confirmed" -> ". Stock is not held …". */
const HOLD_JOINED_BEFORE_RE = new RegExp(String.raw`\s*[,;:–—]\s*(?:(?:and|but|so|also)\s+)?${HOLD_EN_CORE}(?=\s*[.,;:!–—])`, "gi");
/** "Stock is not held until the order is confirmed, so I can't…" -> "… confirmed. I can't…". */
const HOLD_JOINED_AFTER_RE = new RegExp(String.raw`(${HOLD_EN_CORE})\s*[,;:–—]\s*(?:(?:so|and|which\s+means|that\s+means|meaning|therefore|thus)\s*,?\s+)?(\p{L})`, "giu");
const HOLD_AR_AFTER_RE = new RegExp(String.raw`(${HOLD_AR_CORE})\s*[،,؛;]\s*(?:(?:لذلك|لذا|وبالتالي)\s*[،,]?\s*)?(?=\p{L})`, "gu");
const HOLD_AR_BEFORE_RE = new RegExp(String.raw`\s*[،,؛;]\s*(?:و\s*)?(${HOLD_AR_CORE})(?=\s*[.،,؛;])`, "gu");

/** Makes the fixed rule-22 sentence (EN + AR) stand alone: no clause glued before or after it. */
export function holdSentenceAlone(text: string): { text: string; changed: number } {
  let changed = 0;
  let out = text.replace(HOLD_JOINED_BEFORE_RE, () => {
    changed++;
    return `. ${NOT_HELD_EN.replace(/\.$/, "")}`;
  });
  out = out.replace(HOLD_JOINED_AFTER_RE, (_m, hold: string, next: string) => {
    changed++;
    return `${hold.charAt(0).toUpperCase()}${hold.slice(1)}. ${next.toUpperCase()}`;
  });
  out = out.replace(HOLD_AR_BEFORE_RE, (_m, hold: string) => {
    changed++;
    return `. ${hold}`;
  });
  out = out.replace(HOLD_AR_AFTER_RE, (_m, hold: string) => {
    changed++;
    return `${hold}. `;
  });
  // A sentence glued on with "and/so" + "Stock is…" capitalised by the first pass: tidy "confirmed.." / ". ."
  out = out.replace(/\.\s*\./g, ".");
  return { text: changed ? out : text, changed };
}

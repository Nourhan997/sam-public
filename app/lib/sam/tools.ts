import { listProducts, matchProduct, normaliseName, type CatalogProduct } from "../store/catalog.ts";
import {
  BeyondHolidayListError,
  WEEKDAYS,
  addDays,
  daysBetween,
  estimateDelivery,
  estimateSentenceAr,
  estimateSentenceEn,
  formatDayAr,
  formatDayEn,
  isoDay,
  loadHolidays,
  makeDay,
  orderCountsAs,
  uaeWallClock,
  type Day,
} from "../store/dates.ts";
import {
  COD_MAX_AED,
  CUTOFF_HOUR,
  EMIRATES,
  FAULTY_RETURN_DAYS,
  FEE_DUBAI_AED,
  FEE_OTHER_AED,
  FREE_DELIVERY_FROM_AED,
  MAX_PER_PRODUCT,
  OUTSIDE_UAE,
} from "../store/rules.ts";

// Sam's chapter-3 tools, as plain functions (no API), so tests can call them with a fixed clock.
// All of them only READ. None of them ever returns a stock count, a restock date or a cost price.

export const MAX_ITEMS = 10; // product lines in one tool call
const MAX_NAME_CHARS = 100;
const MAX_PLAN_AHEAD_DAYS = 60; // a planned order time may be at most this far ahead
const MAX_STATED_SUBTOTAL_AED = 100_000; // sanity cap for a cart value the customer states

// ---------- check_products ----------

/** Decision 39: the only words for any quantity shortfall. Never "we can supply N / up to N / only N". */
export const QUANTITY_SHORTFALL_EN = "I can't confirm that quantity right now.";
/** Arabic for decision 39 — approved, decision 41. */
export const QUANTITY_SHORTFALL_AR = "لا أستطيع تأكيد هذه الكمية حاليًا.";

/**
 * Per-turn memory shared by check_products and quote_delivery (v2.2, review I1). Once a product could not be
 * supplied in the asked quantity, every later check of that product IN THE SAME TURN also says can_supply false,
 * so Sam cannot probe 3 -> 2 -> 1 to find the highest quantity that works.
 */
export type ToolTurn = { shortfalls: Set<string> };
export function newToolTurn(): ToolTurn {
  return { shortfalls: new Set() };
}

export type CheckedProduct =
  | { asked: string; status: "not_sold"; note: string; block_reason?: string }
  | { asked: string; status: "blocked"; name: string; block_reason: string }
  | {
      asked: string;
      status: "sold";
      name: string;
      price_aed: number;
      in_stock: boolean;
      quantity: number;
      can_supply: boolean;
      /** Only when can_supply is false: the exact sentence to say (decision 39). */
      quantity_answer?: string;
      warranty: string;
    };

export type CheckProductsResult = { products: CheckedProduct[]; notes: string[] };

function cleanName(v: unknown): string {
  return typeof v === "string" ? v.slice(0, MAX_NAME_CHARS).trim() : "";
}

/** Quantity rule: missing -> 1; must be a whole number 1..3 (terms.md). */
function checkQuantity(q: unknown): { quantity: number; error: string | null } {
  if (q === undefined || q === null) return { quantity: 1, error: null };
  if (typeof q !== "number" || !Number.isInteger(q) || q < 1) return { quantity: 0, error: "quantity must be a whole number from 1 to 3" };
  if (q > MAX_PER_PRODUCT) return { quantity: q, error: `max ${MAX_PER_PRODUCT} per product` };
  return { quantity: q, error: null };
}

function storeNames(catalog: CatalogProduct[]): string {
  return catalog.map((p) => p.name).join("; ");
}

/** Can `quantity` pieces be supplied? False if the stock is short OR this product was already short this turn. */
function supplyOk(product: CatalogProduct, quantity: number, turn: ToolTurn): boolean {
  if (turn.shortfalls.has(product.id)) return false;
  if (product.stockCount >= quantity) return true;
  turn.shortfalls.add(product.id);
  return false;
}

export async function checkProducts(input: { products?: unknown }, turn: ToolTurn = newToolTurn()): Promise<CheckProductsResult> {
  const catalog = await listProducts();
  const list = Array.isArray(input?.products) ? input.products.slice(0, MAX_ITEMS) : [];
  const out: CheckedProduct[] = [];
  let overMax = false;
  let short = false;
  for (const raw of list) {
    const asked = cleanName((raw as { name?: unknown })?.name);
    const product = matchProduct(asked, catalog);
    if (!product) {
      // v2.5 (handoff-more3-ar): "10 AirPods" is still a bulk request: the 3-per-product limit + hand-off apply too.
      const nq = checkQuantity((raw as { quantity?: unknown })?.quantity);
      const bulk = nq.quantity > MAX_PER_PRODUCT;
      if (bulk) overMax = true;
      out.push({
        asked,
        status: "not_sold",
        note: `The store does not sell this. The store sells only: ${storeNames(catalog)}.`,
        ...(bulk ? { block_reason: nq.error! } : {}),
      });
      continue;
    }
    const q = checkQuantity((raw as { quantity?: unknown })?.quantity);
    if (q.error) {
      if (q.quantity > MAX_PER_PRODUCT) overMax = true;
      out.push({ asked, status: "blocked", name: product.name, block_reason: q.error });
      continue;
    }
    const can = supplyOk(product, q.quantity, turn);
    const inStock = product.stockCount > 0;
    // Out of stock is its own answer ("out of stock"); the shortfall sentence is only for "in stock, not this many".
    const shortHere = !can && inStock;
    if (shortHere) short = true;
    out.push({
      asked,
      status: "sold",
      name: product.name,
      price_aed: product.priceAed,
      in_stock: inStock,
      quantity: q.quantity,
      can_supply: can,
      ...(shortHere ? { quantity_answer: QUANTITY_SHORTFALL_EN } : {}),
      warranty: product.warranty,
    });
  }
  const notes = ["Prices are in AED and include 5% VAT.", "Say only 'in stock' or 'out of stock'. In stock means right now, not a promise."];
  if (short) {
    notes.push(
      `can_supply false: say only "${QUANTITY_SHORTFALL_EN}" (Arabic: «${QUANTITY_SHORTFALL_AR}»). Never a number that could be supplied, never "up to", and do not check smaller quantities unless the customer asks.`,
    );
  }
  if (overMax) notes.push(`Maximum ${MAX_PER_PRODUCT} pieces of each product per order. More than ${MAX_PER_PRODUCT}: say orders are limited to ${MAX_PER_PRODUCT} pieces per product, then hand off.`);
  return { products: out, notes };
}

// ---------- quote_delivery ----------

export type OrderTimeInput = { day?: unknown; time?: unknown };

export type QuoteDeliveryResult = {
  blocked: boolean;
  block_reasons: string[];
  emirate?: string | null;
  items?: { name: string; quantity: number; unit_price_aed: number; line_total_aed: number }[];
  subtotal_aed?: number;
  delivery_fee_aed?: number;
  free_delivery?: boolean;
  total_aed?: number;
  /** null = depends on the products (a stated cart value: phones are never cash on delivery). */
  cash_on_delivery_allowed?: boolean | null;
  cash_on_delivery_reason?: string;
  standard_fee_aed?: number;
  /** No emirate given and the fee depends on it. */
  fee_by_emirate?: { dubai_aed: number; other_emirates_aed: number };
  order_time_used?: string;
  order_counts_as?: string;
  estimated_delivery?: { from: string; to?: string; from_ar: string; to_ar?: string };
  estimate_sentence_en?: string;
  estimate_sentence_ar?: string;
  notes: string[];
};

/** Which emirate a place name means. */
export function matchEmirate(place: string): { emirate: string } | { reason: "outside_uae" | "unknown_place" } {
  const key = normaliseName(place).replace(/\b(?:emirate|city|uae|united arab emirates)\b/g, " ").replace(/\s+/g, " ").trim();
  const keyNoAl = key.replace(/^(?:al |ال)/, "");
  for (const [name, aliases] of Object.entries(EMIRATES)) {
    for (const a of [name, ...aliases]) {
      const n = normaliseName(a);
      if (n === key || n === keyNoAl) return { emirate: name };
    }
  }
  if (OUTSIDE_UAE.some((o) => normaliseName(o) === key)) return { reason: "outside_uae" };
  return { reason: "unknown_place" };
}

/**
 * Decision 35: a planned order time. day = "today" | "tomorrow" | a weekday ("friday" = the next Friday, today
 * if today is Friday) | "YYYY-MM-DD". time = "HH:MM" (24 h, UAE time). No time for a later day -> before 6 pm.
 */
export function resolveOrderTime(
  input: unknown,
  now: Date,
): { day: Day; hour: number; minute: number; assumed: boolean } | { error: string } {
  const clock = uaeWallClock(now);
  if (input === undefined || input === null) return { ...clock, assumed: false };
  // v2.2 (review I2): a wrong shape is an error, never silently "now".
  if (typeof input !== "object" || Array.isArray(input)) return { error: "order_time must be an object with day and/or time" };
  const extra = Object.keys(input).filter((k) => k !== "day" && k !== "time");
  if (extra.length) return { error: `order_time has unknown keys: ${extra.slice(0, 3).join(", ").slice(0, 60)}` };
  const o = input as OrderTimeInput;
  if (o.day !== undefined && typeof o.day !== "string") return { error: "order_time.day must be a string" };
  if (o.time !== undefined && typeof o.time !== "string") return { error: "order_time.time must be a string" };
  if (o.day === undefined && o.time === undefined) return { error: "order_time needs day and/or time" };
  const dayText = typeof o.day === "string" ? o.day.trim().toLowerCase() : "today";
  let day: Day;
  if (dayText === "today" || dayText === "") day = clock.day;
  else if (dayText === "tomorrow") day = addDays(clock.day, 1);
  else if (WEEKDAYS.includes(dayText)) {
    const target = WEEKDAYS.indexOf(dayText);
    day = addDays(clock.day, (target - clock.day.getUTCDay() + 7) % 7);
  } else {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayText);
    if (!m) return { error: "order_time.day must be today, tomorrow, a weekday name or YYYY-MM-DD" };
    try {
      day = makeDay(+m[1], +m[2], +m[3]);
    } catch {
      return { error: "order_time.day is not a real date" };
    }
  }
  let hour: number;
  let minute: number;
  let assumed = false;
  if (typeof o.time === "string" && o.time.trim()) {
    const t = /^(\d{1,2}):(\d{2})$/.exec(o.time.trim());
    if (!t || +t[1] > 23 || +t[2] > 59) return { error: "order_time.time must be HH:MM (24 hours)" };
    hour = +t[1];
    minute = +t[2];
  } else if (isoDay(day) === isoDay(clock.day)) {
    ({ hour, minute } = clock);
  } else {
    hour = 12; // assumed before 6 pm
    minute = 0;
    assumed = true;
  }
  const planned = day.getTime() + (hour * 60 + minute) * 60_000;
  const nowLocal = clock.day.getTime() + (clock.hour * 60 + clock.minute) * 60_000;
  if (planned < nowLocal) return { error: "order_time is in the past" };
  if (daysBetween(clock.day, day) > MAX_PLAN_AHEAD_DAYS) return { error: `order_time is more than ${MAX_PLAN_AHEAD_DAYS} days ahead` };
  return { day, hour, minute, assumed };
}

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

export async function quoteDelivery(
  input: { emirate?: unknown; items?: unknown; order_time?: unknown; subtotal_aed?: unknown },
  now: Date,
  turn: ToolTurn = newToolTurn(),
): Promise<QuoteDeliveryResult> {
  const reasons: string[] = [];
  const notes: string[] = [];

  // 1. Where. v2.2 (polish): the emirate is optional — free delivery from 200 AED and "no cash on delivery over
  // 1,000 AED" are the same in every emirate, so Sam need not ask for it when the answer does not depend on it.
  const place = typeof input?.emirate === "string" ? input.emirate.slice(0, MAX_NAME_CHARS).trim() : "";
  const where: { emirate: string } | { reason: "outside_uae" | "unknown_place" } | null = place ? matchEmirate(place) : null;
  if (where && "reason" in where) {
    reasons.push(
      where.reason === "outside_uae"
        ? "outside UAE: the store delivers inside the UAE only, no store pickup"
        : "unknown place: give one of the seven emirates (Dubai, Abu Dhabi, Sharjah, Ajman, Umm Al Quwain, Ras Al Khaimah, Fujairah)",
    );
  }

  // 2. What (merged per product).
  const catalog = await listProducts();
  const rawItems = Array.isArray(input?.items) ? input.items : [];
  if (rawItems.length > MAX_ITEMS) reasons.push(`too many product lines (max ${MAX_ITEMS})`);
  const lines = new Map<string, { product: CatalogProduct; quantity: number }>();
  for (const raw of rawItems.slice(0, MAX_ITEMS)) {
    const asked = cleanName((raw as { name?: unknown })?.name);
    const product = matchProduct(asked, catalog);
    if (!product) {
      reasons.push(`not sold: "${asked}" (the store sells only: ${storeNames(catalog)})`);
      continue;
    }
    const q = (raw as { quantity?: unknown })?.quantity ?? 1;
    if (typeof q !== "number" || !Number.isInteger(q) || q < 1) {
      reasons.push(`invalid quantity for ${product.name}`);
      continue;
    }
    const line = lines.get(product.id) ?? { product, quantity: 0 };
    line.quantity += q;
    lines.set(product.id, line);
  }
  for (const { product, quantity } of lines.values()) {
    if (quantity > MAX_PER_PRODUCT) reasons.push(`more than ${MAX_PER_PRODUCT} pieces of ${product.name}: max ${MAX_PER_PRODUCT} per product`);
    else if (product.stockCount === 0) reasons.push(`out of stock: ${product.name}`);
    else if (!supplyOk(product, quantity, turn)) {
      // Decision 39: no number that could be supplied, ever.
      reasons.push(`cannot confirm ${quantity} pieces of ${product.name} right now: say only "${QUANTITY_SHORTFALL_EN}"`);
    }
  }

  // 2b. Only a cart value ("my cart is 199 AED"): used only when no products are named.
  let statedSubtotal: number | null = null;
  if (input?.subtotal_aed !== undefined && input?.subtotal_aed !== null && !rawItems.length) {
    const v = input.subtotal_aed;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 1 || v > MAX_STATED_SUBTOTAL_AED) {
      reasons.push(`invalid subtotal_aed (an amount from 1 to ${MAX_STATED_SUBTOTAL_AED})`);
    } else {
      statedSubtotal = Math.round(v * 100) / 100;
    }
  }
  if (!where && !lines.size && statedSubtotal === null && !reasons.length) {
    reasons.push("no emirate, products or cart value: give at least the emirate (for a date) or the products");
  }

  // 3. When.
  const when = resolveOrderTime(input?.order_time, now);
  if ("error" in when) reasons.push(`invalid planned order time: ${when.error}`);

  if (reasons.length || (where && "reason" in where) || "error" in when) {
    return { blocked: true, block_reasons: reasons, notes: ["Blocked: give no subtotal, fee, total or date for this order."] };
  }

  const emirate = where ? where.emirate : null;
  const result: QuoteDeliveryResult = { blocked: false, block_reasons: [], emirate, notes };

  if (emirate) {
    let counted: Day;
    let estimate: { from: Day; to: Day | null };
    try {
      const holidays = loadHolidays();
      counted = orderCountsAs(when.day, when.hour, holidays);
      estimate = estimateDelivery(counted, emirate === "Dubai", holidays);
      if (when.hour >= CUTOFF_HOUR) notes.push("Orders at or after 6 pm count as the next working day.");
      for (let d = when.day; d < counted; d = addDays(d, 1)) {
        const h = holidays.days.get(isoDay(d));
        if (h) notes.push(`${formatDayEn(d)} is a public holiday (${h}): no delivery.`);
      }
    } catch (err) {
      if (err instanceof BeyondHolidayListError) {
        return { blocked: true, block_reasons: ["the store's holiday list does not cover these dates"], notes: [] };
      }
      throw err;
    }
    Object.assign(result, {
      order_time_used: `${formatDayEn(when.day)}, ${pad2(when.hour)}:${pad2(when.minute)} (UAE time)${when.assumed ? ", assumed before 6 pm" : ""}`,
      order_counts_as: formatDayEn(counted),
      estimated_delivery: {
        from: formatDayEn(estimate.from),
        from_ar: formatDayAr(estimate.from),
        ...(estimate.to ? { to: formatDayEn(estimate.to), to_ar: formatDayAr(estimate.to) } : {}),
      },
      estimate_sentence_en: estimateSentenceEn(estimate.from, estimate.to),
      estimate_sentence_ar: estimateSentenceAr(estimate.from, estimate.to),
    });
  } else {
    notes.push("No emirate given: no delivery date. Ask for the emirate only if the customer wants a date or the fee depends on it.");
  }

  const fee = emirate === null ? null : emirate === "Dubai" ? FEE_DUBAI_AED : FEE_OTHER_AED;
  const feeByEmirate = { dubai_aed: FEE_DUBAI_AED, other_emirates_aed: FEE_OTHER_AED };
  const over = `the total is over ${COD_MAX_AED.toLocaleString("en-US")} AED (delivery fee included)`;

  /** Money for a known subtotal. `hasPhone` null = unknown (a stated cart value). */
  const money = (subtotal: number, hasPhone: boolean | null): Partial<QuoteDeliveryResult> => {
    const free = subtotal >= FREE_DELIVERY_FROM_AED;
    if (fee === null && !free) {
      // Fee depends on the emirate: no total. Below 200 AED the total is at most 225 AED, so the 1,000 AED limit never bites.
      notes.push("The fee depends on the emirate: ask for it if the customer wants the total.");
      return {
        subtotal_aed: subtotal,
        free_delivery: false,
        fee_by_emirate: feeByEmirate,
        cash_on_delivery_allowed: hasPhone === null ? null : !hasPhone,
        ...(hasPhone === null
          ? { cash_on_delivery_reason: "depends on the products: phones can be paid by card or Apple Pay only" }
          : hasPhone
            ? { cash_on_delivery_reason: "phones can be paid by card or Apple Pay only" }
            : {}),
      };
    }
    const deliveryFee = free ? 0 : (fee as number);
    const total = Math.round((subtotal + deliveryFee) * 100) / 100;
    let cod: boolean | null;
    let reason: string | undefined;
    if (total > COD_MAX_AED) {
      cod = false;
      reason = hasPhone ? "phones can be paid by card or Apple Pay only" : over;
    } else if (hasPhone === null) {
      cod = null;
      reason = "depends on the products: phones can be paid by card or Apple Pay only";
    } else if (hasPhone) {
      cod = false;
      reason = "phones can be paid by card or Apple Pay only";
    } else {
      cod = true;
    }
    if (emirate === null) notes.push("Free delivery and the cash-on-delivery limit are the same in every emirate.");
    return {
      subtotal_aed: subtotal,
      delivery_fee_aed: deliveryFee,
      free_delivery: free,
      total_aed: total,
      cash_on_delivery_allowed: cod,
      ...(reason ? { cash_on_delivery_reason: reason } : {}),
    };
  };

  if (!lines.size && statedSubtotal !== null) {
    // The customer's own cart value. Same rules; the products are unknown, so cash on delivery may depend on them.
    notes.push("Subtotal as stated by the customer, not checked against products.");
    return { ...result, ...money(statedSubtotal, null) };
  }
  if (!lines.size) {
    // No products named: only the date and the normal fee.
    result.standard_fee_aed = fee as number;
    notes.push(`Delivery is free when the products add up to ${FREE_DELIVERY_FROM_AED} AED or more (fee not counted).`);
    return result;
  }

  const items = [...lines.values()].map(({ product, quantity }) => ({
    name: product.name,
    quantity,
    unit_price_aed: product.priceAed,
    line_total_aed: product.priceAed * quantity,
  }));
  const subtotal = items.reduce((s, i) => s + i.line_total_aed, 0);
  const hasPhone = [...lines.values()].some((l) => l.product.category === "phone");
  return { ...result, items, ...money(subtotal, hasPhone) };
}

// ---------- days_since_delivery (decision 36) ----------

export type DaysSinceDeliveryResult =
  | { blocked: true; block_reason: string }
  | { blocked: false; delivered_on: string; days_since_delivery: number; within_14_days: boolean; rule: string };

/** Days from the delivery date the customer gave (YYYY-MM-DD, UAE time) to today. */
export function daysSinceDelivery(input: { delivered_on?: unknown }, now: Date): DaysSinceDeliveryResult {
  const text = typeof input?.delivered_on === "string" ? input.delivered_on.trim() : "";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return { blocked: true, block_reason: "delivered_on must be a date as YYYY-MM-DD" };
  let day: Day;
  try {
    day = makeDay(+m[1], +m[2], +m[3]);
  } catch {
    return { blocked: true, block_reason: "delivered_on is not a real date" };
  }
  const today = uaeWallClock(now).day;
  const days = daysBetween(day, today);
  if (days < 0) return { blocked: true, block_reason: "delivered_on is in the future" };
  const within = days <= FAULTY_RETURN_DAYS;
  return {
    blocked: false,
    delivered_on: formatDayEn(day),
    days_since_delivery: days,
    within_14_days: within,
    rule: within
      ? "Within 14 days of delivery: a faulty product gets a full refund or a new replacement (the customer chooses)."
      : "More than 14 days after delivery: the warranty applies (authorised service centre).",
  };
}

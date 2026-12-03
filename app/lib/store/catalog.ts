import { asc } from "drizzle-orm";
import { getReadOnlyDb } from "../chat/db.ts";
import { products } from "../chat/schema.ts";

// Read-only product queries. Everything here goes through the read-only connection.

export type CatalogProduct = {
  id: string;
  name: string;
  aliases: string[];
  category: "phone" | "accessory";
  priceAed: number;
  /** Internal only. Never put this in a tool result or on a page. */
  stockCount: number;
  warranty: string;
};

/** All active products, in a fixed order (by price, high to low, like the store page). */
export async function listProducts(): Promise<CatalogProduct[]> {
  const rows = await getReadOnlyDb().select().from(products).orderBy(asc(products.id));
  return rows
    .filter((r) => r.active)
    .map((r) => ({
      id: r.id,
      name: r.name,
      aliases: safeAliases(r.aliases),
      category: r.category,
      priceAed: r.priceAed,
      stockCount: r.stockCount,
      warranty: r.warranty,
    }))
    .sort((a, b) => b.priceAed - a.priceAed);
}

function safeAliases(json: string): string[] {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Every current product price (AED check). */
export async function allPricesAed(): Promise<number[]> {
  return (await listProducts()).map((p) => p.priceAed);
}

// ---------- Name matching (code decides which product is meant; Sam cannot invent one) ----------

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

/** Arabic-Indic / Persian digits -> 0-9. */
export function asciiDigits(text: string): string {
  return text.replace(/[٠-٩۰-۹]/g, (c) => {
    const i = ARABIC_DIGITS.indexOf(c);
    return String(i >= 0 ? i : PERSIAN_DIGITS.indexOf(c));
  });
}

/**
 * Lower case, NFKC, Arabic letter variants unified (أ إ آ -> ا, ة -> ه, ى -> ي), diacritics and tatweel removed,
 * "10,000" -> "10000", "256gb" -> "256 gb", "iphone17" -> "iphone 17", punctuation -> space.
 */
export function normaliseName(text: string): string {
  return asciiDigits(text.normalize("NFKC").toLowerCase())
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "") // harakat, superscript alef, tatweel
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/(\d),(\d{3})/g, "$1$2")
    .replace(/(\d)([a-z\u0600-\u06FF])/g, "$1 $2")
    .replace(/([a-z])(\d)/g, "$1 $2")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\b(?:the|a|an|new|one|pcs|pieces?|x)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The product a name means, or null ("not sold"). Exact match on the name or an alias after normalising. */
export function matchProduct(name: string, catalog: CatalogProduct[]): CatalogProduct | null {
  const key = normaliseName(name);
  if (!key) return null;
  for (const p of catalog) {
    if (normaliseName(p.name) === key) return p;
    if (p.aliases.some((a) => normaliseName(a) === key)) return p;
  }
  return null;
}

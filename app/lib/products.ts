import fs from "node:fs";
import path from "node:path";
import { DOCS_DIR } from "./sam/paths.ts";
import { listProducts } from "./store/catalog.ts";

export type Product = { name: string; price: string; warranty: string; info: string };

/** Short info per product, taken from business/docs/specs.md (first line of each section). */
function specLines(): Map<string, string> {
  const text = fs.readFileSync(path.join(DOCS_DIR, "specs.md"), "utf8");
  const map = new Map<string, string>();
  for (const part of text.split(/^## /m).slice(1)) {
    const [head, ...rest] = part.split("\n");
    const name = head.split(" — ")[0].trim();
    const first = rest.find((l) => l.startsWith("- "));
    if (first) map.set(name, first.slice(2).trim());
  }
  return map;
}

/**
 * The store page's products. Name, price and warranty come from the database (read-only connection,
 * decision 29), so the page and Sam always show the same price. The notes still come from products.md.
 * Stock is not shown on the page.
 */
export async function getProducts(): Promise<{ products: Product[]; notes: string[] }> {
  const specs = specLines();
  const products: Product[] = (await listProducts()).map((p) => ({
    name: p.name,
    price: p.priceAed.toLocaleString("en-US"),
    warranty: p.warranty,
    info: specs.get(p.name) ?? "",
  }));
  const notes = fs
    .readFileSync(path.join(DOCS_DIR, "products.md"), "utf8")
    .split("\n")
    .filter((l) => l.startsWith("- "))
    .map((l) => l.slice(2).trim());
  return { products, notes };
}

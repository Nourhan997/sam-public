// Docs vs database vs code (offline). node --test lib/store/docs.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.SAM_DB_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sam-docs-")), "store.sqlite");

import { DOCS_DIR } from "../sam/paths.ts";
import { DOC_TOPICS } from "../sam/docs.ts";
import { allPricesAed } from "./catalog.ts";
import { loadHolidays } from "./dates.ts";
import { COD_MAX_AED, FAULTY_RETURN_DAYS, FEE_DUBAI_AED, FEE_OTHER_AED, FREE_DELIVERY_FROM_AED, MAX_PER_PRODUCT } from "./rules.ts";

const doc = (name: string) => fs.readFileSync(path.join(DOCS_DIR, name), "utf8");

test("decision 29: no product price appears anywhere in business/docs/", async () => {
  const found: string[] = [];
  for (const price of await allPricesAed()) {
    const variants = [String(price), price.toLocaleString("en-US")];
    for (const f of fs.readdirSync(DOCS_DIR).filter((x) => x.endsWith(".md"))) {
      for (const [i, line] of doc(f).split("\n").entries()) {
        for (const v of new Set(variants)) {
          // Whole number only: "79" must not match "1979" or "79.5"; dates like "29 May" do not contain a price.
          if (new RegExp(`(?<![\\d,.])${v.replace(/,/g, ",")}(?![\\d]|,\\d)`).test(line)) found.push(`${f}:${i + 1}: ${v} -> ${line.trim()}`);
        }
      }
    }
  }
  assert.deepEqual(found, [], `Product prices still in the docs (they live only in the database):\n${found.join("\n")}`);
});

test("code rule numbers still match the docs", () => {
  const delivery = doc("delivery.md");
  assert.match(delivery, new RegExp(`\\| Dubai \\| next working day \\| ${FEE_DUBAI_AED} AED \\|`));
  assert.match(delivery, new RegExp(`\\| Other emirates \\| 1–2 working days \\| ${FEE_OTHER_AED} AED \\|`));
  assert.match(delivery, new RegExp(`add up to ${FREE_DELIVERY_FROM_AED} AED or more\\. The delivery fee does not count`));
  assert.match(delivery, /at or after 6 pm, on a Sunday or on a public holiday count as the next working day/);
  assert.match(delivery, /Working days are Monday to Saturday\. No delivery on Sundays or public holidays\./);
  assert.match(doc("payment.md"), new RegExp(`up to ${COD_MAX_AED.toLocaleString("en-US")} AED.*including the delivery fee`, "s"));
  assert.match(doc("payment.md"), /phones can be paid by card or Apple Pay only/);
  assert.match(doc("terms.md"), new RegExp(`Maximum ${MAX_PER_PRODUCT} pieces of each product per order`));
  assert.match(doc("returns.md"), new RegExp(`faulty within ${FAULTY_RETURN_DAYS} days of delivery`));
});

test("holidays.md parses (weekdays checked) and is a doc topic", () => {
  const h = loadHolidays();
  assert.ok(h.years.has(2026) && h.years.has(2027));
  assert.equal(h.days.get("2026-12-02"), "National Day");
  assert.equal(h.days.get("2027-01-01"), "New Year's Day");
  assert.equal(h.days.get("2026-03-22"), "Eid al-Fitr");
  assert.ok(DOC_TOPICS.includes("holidays"));
});

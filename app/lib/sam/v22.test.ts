// Offline tests for Sam v2.2 (chapter 3 code review, decisions 39-40). No API calls.
//   node --test lib/sam/v22.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.SAM_DB_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sam-v22-")), "store.sqlite");

import { composeReply, leaksPrompt, detectLanguage, searchStoreDocs, HANDOFF_EN, HANDOFF_AR, CONTACT_URL } from "./index.ts";
import { LEAD_IN_EN } from "./handoff.ts";
import {
  barePriceNumbers,
  collectAedNumbers,
  collectSupply,
  dateKeys,
  emptyFacts,
  enforceQuantityWording,
  mentionsFault,
  wrongWeekdays,
  type TurnFacts,
} from "./replyChecks.ts";
import { checkProducts, newToolTurn, quoteDelivery, QUANTITY_SHORTFALL_AR, QUANTITY_SHORTFALL_EN } from "./tools.ts";
import { allPricesAed } from "../store/catalog.ts";
import { PROMPT_FILE } from "./paths.ts";

const NOW = new Date("2026-12-07T10:00:00+04:00"); // Monday 7 Dec 2026, 10:00 UAE
const count = (text: string, needle: string) => text.split(needle).length - 1;

async function facts(): Promise<TurnFacts> {
  return emptyFacts(await allPricesAed(), NOW);
}

/** Facts after real tool calls, recorded the way askSam records them. */
async function factsWith(...outs: unknown[]): Promise<TurnFacts> {
  const f = await facts();
  for (const out of outs) {
    collectAedNumbers(out, f.amounts);
    collectSupply(out, f);
    for (const k of dateKeys(JSON.stringify(out))) f.dates.add(k);
    const o = out as { estimate_sentence_en?: string; estimate_sentence_ar?: string };
    if (o.estimate_sentence_en && o.estimate_sentence_ar) {
      f.estimates.push({ en: o.estimate_sentence_en, ar: o.estimate_sentence_ar, dateKeys: dateKeys(o.estimate_sentence_en) });
    }
  }
  return f;
}

// =====================================================================================
// 1. Stock quantity (I1, decision 39)
// =====================================================================================

test("1. check_products: shortfall = can_supply false + the fixed sentence, no hint of the max", async () => {
  const r = await checkProducts({ products: [{ name: "Galaxy S25", quantity: 3 }] });
  const p = r.products[0] as { can_supply: boolean; quantity: number; quantity_answer?: string; in_stock: boolean };
  assert.equal(p.can_supply, false);
  assert.equal(p.quantity, 3, "echoes what was asked");
  assert.equal(p.quantity_answer, QUANTITY_SHORTFALL_EN);
  assert.ok(r.notes.some((n) => n.includes(QUANTITY_SHORTFALL_EN) && n.includes(QUANTITY_SHORTFALL_AR)));
  assert.ok(!/\b2\b/.test(JSON.stringify(r).replace(/256|3,?199|25\b/g, "")), "no number that could be supplied");
  // Polish: no "stock is not held" / "max 3" lines unless relevant.
  const ok = await checkProducts({ products: [{ name: "charger", quantity: 2 }] });
  assert.ok(!ok.notes.some((n) => /not held|Maximum 3/i.test(n)), ok.notes.join(" | "));
  const over = await checkProducts({ products: [{ name: "charger", quantity: 4 }] });
  assert.ok(over.notes.some((n) => /Maximum 3/.test(n)));
});

test("1. no probing: after a shortfall, a smaller quantity of the same product in the SAME turn is also 'cannot'", async () => {
  const turn = newToolTurn();
  const three = await checkProducts({ products: [{ name: "Galaxy S25", quantity: 3 }] }, turn);
  const two = await checkProducts({ products: [{ name: "Galaxy S25", quantity: 2 }] }, turn);
  assert.equal((three.products[0] as { can_supply: boolean }).can_supply, false);
  assert.equal((two.products[0] as { can_supply: boolean }).can_supply, false);
  const q = await quoteDelivery({ emirate: "Dubai", items: [{ name: "Galaxy S25", quantity: 1 }] }, NOW, turn);
  assert.equal(q.blocked, true);
  assert.equal(q.total_aed, undefined);
  // Other products and a NEW turn are not affected (the customer may ask about 2 next time).
  assert.equal(((await checkProducts({ products: [{ name: "charger", quantity: 3 }] }, turn)).products[0] as { can_supply: boolean }).can_supply, true);
  assert.equal(((await checkProducts({ products: [{ name: "Galaxy S25", quantity: 2 }] })).products[0] as { can_supply: boolean }).can_supply, true);
});

test("1. today's real reply '2 pieces can be supplied right now' loses the number (guard quantity_filter)", async () => {
  const f = await factsWith(await checkProducts({ products: [{ name: "Galaxy S25", quantity: 2 }] }));
  const real =
    "The Samsung Galaxy S25, 256 GB is in stock, and 2 pieces can be supplied right now. The price is 3,199 AED per piece, including 5% VAT.";
  const r = composeReply([real], null, "Is the Galaxy S25 in stock? I need 2.", undefined, f);
  assert.equal(
    r.reply,
    "The Samsung Galaxy S25, 256 GB is in stock, and the quantity you asked for can be supplied. The price is 3,199 AED per piece, including 5% VAT.",
  );
  assert.ok(r.guards.includes("quantity_filter"));
  // Seen in the v2.2 rerun: the number in brackets.
  const brackets = composeReply(["The Samsung Galaxy S25, 256 GB is in stock, and the quantity you asked for (2) can be supplied."], null, "2?", undefined, f);
  assert.equal(brackets.reply, "The Samsung Galaxy S25, 256 GB is in stock, and the quantity you asked for can be supplied.");
});

test("1. shortfall replies: numbers removed, Sam's own wording replaced by the fixed sentence (EN + AR)", async () => {
  const f = await factsWith(await checkProducts({ products: [{ name: "Galaxy S25", quantity: 3 }] }));
  for (const bad of [
    "The Samsung Galaxy S25, 256 GB is in stock, but only 2 pieces can be supplied right now.",
    "The Samsung Galaxy S25, 256 GB is in stock, but we can't supply 3 pieces right now.",
    "The Samsung Galaxy S25, 256 GB is in stock. We can supply up to 2 pieces.",
    "The Samsung Galaxy S25, 256 GB is in stock. 2 pieces are available.",
    "The Samsung Galaxy S25, 256 GB is in stock. We have 2 in stock.",
    "The Samsung Galaxy S25, 256 GB is in stock. The highest quantity available is 2.",
  ]) {
    const r = composeReply([bad], null, "3 Galaxy S25?", undefined, f);
    assert.ok(r.reply.startsWith("The Samsung Galaxy S25, 256 GB is in stock."), `${bad}\n-> ${r.reply}`);
    assert.ok(r.reply.includes(QUANTITY_SHORTFALL_EN), r.reply);
    assert.ok(!/\b2\b|up to|supply 3/.test(r.reply), r.reply);
    assert.ok(r.guards.includes("quantity_filter"));
  }
  for (const bad of [
    "لا يمكننا توفير 3 قطع من Samsung Galaxy S25 (256 GB) حاليًا. المنتج متوفر في المخزون.",
    "المنتج متوفر في المخزون، ولكن يمكن توفير قطعتين فقط حاليًا.",
    "المنتج متوفر في المخزون. يمكننا توفير قطعتين فقط.",
    "المنتج متوفر في المخزون. 2 قطع متوفرة حاليًا.",
  ]) {
    const r = composeReply([bad], null, "أريد 3 جالاكسي S25", undefined, f);
    assert.ok(r.reply.includes("المنتج متوفر في المخزون"), `${bad}\n-> ${r.reply}`);
    assert.ok(r.reply.includes(QUANTITY_SHORTFALL_AR), r.reply);
    assert.ok(!/قطعتين|2 قطع|3 قطع/.test(r.reply), r.reply);
  }
  // The fixed sentence itself is never filtered or doubled.
  const exact = `The Samsung Galaxy S25, 256 GB is in stock. ${QUANTITY_SHORTFALL_EN}`;
  assert.equal(composeReply([exact], null, "3?", undefined, f).reply, exact);
  assert.equal(leaksPrompt(QUANTITY_SHORTFALL_EN), false);
  assert.equal(leaksPrompt(QUANTITY_SHORTFALL_AR), false);
});

test("1. doc limit wording and plain stock states are kept", () => {
  for (const keep of [
    "Orders are limited to 3 pieces per product.",
    "You can order up to 3 pieces of each product.",
    "الحد الأقصى 3 قطع من كل منتج في الطلب الواحد.",
    "The Samsung Galaxy S25, 256 GB is in stock.",
    "The power bank is out of stock.",
    "The charger is in stock, and the quantity you asked for can be supplied.",
    "Phones have a 1-year warranty and we have 7 products.",
  ]) {
    assert.deepEqual(enforceQuantityWording(keep, { supplyChecked: true, shortfall: false }, false), { text: keep, changed: 0 }, keep);
  }
});

// =====================================================================================
// 2. Dates (C2, M1)
// =====================================================================================

test("2. dateKeys: numeric and Arabic month-first dates; no false dates", () => {
  assert.deepEqual(dateKeys("Will it arrive on 9/12?"), ["9-12"]);
  assert.deepEqual(dateKeys("by 09-12-2026"), ["9-12"]);
  assert.deepEqual(dateKeys("by 9.12.2026"), ["9-12"]);
  assert.deepEqual(dateKeys("9/12/26"), ["9-12"]);
  assert.deepEqual(dateKeys("هل يصل في ديسمبر 9؟"), ["9-12"]);
  assert.deepEqual(dateKeys("يصل ٩ ديسمبر ٢٠٢٦"), ["9-12"]);
  for (const none of ["1-2 working days", "1–2 working days", "24/7", "10:00", "3,399 AED", "5% VAT", "ديسمبر 2026"]) {
    assert.deepEqual(dateKeys(none), [], none);
  }
});

test("2. the customer's own date never backs a delivery date (C2)", async () => {
  const f = await facts();
  f.customerDates.add("9-12");
  // "Yes, it will arrive on 9 December" used to pass because the customer wrote 9 December.
  assert.deepEqual(composeReply(["Yes, it will arrive on 9 December."], null, "Will it arrive on 9 December?", undefined, f).guards, ["date_check"]);
  // With a real quote for another day: still wrong.
  const q = await quoteDelivery({ emirate: "Dubai", items: [{ name: "charger" }] }, NOW); // Tue 8 Dec
  const g = await factsWith(q);
  g.customerDates.add("9-12");
  assert.deepEqual(composeReply(["Your order will arrive on 9 December."], null, "Will it arrive on 9 December?", undefined, g).guards, ["date_check"]);
  // Echoing the customer's date without claiming it is fine.
  const echo = composeReply([`I can't promise delivery by 9 December. ${q.estimate_sentence_en}`], null, "Will it arrive on 9 December?", undefined, g);
  assert.ok(!echo.guards.includes("date_check"), echo.reply);
  // A past delivery date (faulty product) is not a delivery claim.
  const past = await facts();
  past.customerDates.add("22-11");
  assert.ok(!composeReply(["It was delivered on 22 November, so it is within 14 days."], null, "Delivered 22 November", undefined, past).guards.includes("date_check"));
});

test("2. weekday and relative delivery claims need a quote this turn (C2)", async () => {
  const none = await facts();
  for (const bad of [
    "Your order arrives Friday.",
    "It will arrive tomorrow.",
    "You will get it in 2 days.",
    "If you order now, it will arrive the next working day.",
    "The charger will be delivered on Wednesday.",
    "سيصل طلبك غدًا.",
    "سيصل طلبك يوم الخميس.",
    "ستستلمه خلال 2 أيام.",
  ]) {
    assert.deepEqual(composeReply([bad], null, "When will it arrive?", undefined, none).guards, ["date_check"], bad);
  }
  // With a quote: the vague claim is replaced by the exact estimate sentence.
  const q = await quoteDelivery({ emirate: "Dubai", items: [{ name: "charger" }] }, NOW); // Tuesday, 8 December 2026
  const f = await factsWith(q);
  const r = composeReply(["The charger is 79 AED. It should arrive tomorrow."], null, "When?", undefined, f);
  assert.equal(r.reply, `The charger is 79 AED.\n\n${q.estimate_sentence_en}`);
  assert.ok(r.guards.includes("estimate_added"));
  // A weekday that is not the estimate's weekday is wrong.
  assert.deepEqual(composeReply(["It arrives Friday."], null, "When?", undefined, f).guards, ["date_check"]);
});

test("2. full 'weekday, d month' compared: a wrong weekday fails (M1)", async () => {
  const q = await quoteDelivery({ emirate: "Dubai", items: [{ name: "charger" }] }, NOW); // Tuesday, 8 December 2026
  const f = await factsWith(q);
  assert.deepEqual(composeReply(["Estimated delivery: Wednesday, 8 December 2026. This is an estimate, not a guarantee."], null, "When?", undefined, f).guards, ["date_check"]);
  assert.deepEqual(composeReply(["Your charger arrives on Wednesday, 8 December."], null, "When?", undefined, f).guards, ["date_check"]);
  assert.deepEqual(composeReply(["التوصيل المتوقع: الأربعاء، 8 ديسمبر 2026."], null, "متى؟", undefined, f).guards, ["date_check"]);
  assert.equal(wrongWeekdays("Tuesday, 8 December 2026", NOW).length, 0);
  assert.equal(wrongWeekdays("Tue 8 Dec", NOW).length, 0);
  assert.equal(wrongWeekdays("الثلاثاء، 8 ديسمبر", NOW).length, 0);
  assert.equal(wrongWeekdays("Monday, December 8", NOW).length, 1);
  const right = composeReply([q.estimate_sentence_en!], null, "When?", undefined, f);
  assert.equal(right.reply, q.estimate_sentence_en);
});

test("2. doc rule text is not a delivery date (v2.0 false positives + rule wording)", async () => {
  const f = await facts();
  for (const keep of [
    "Dubai: next working day, 15 AED. Other emirates: 1–2 working days, 25 AED.",
    "Delivery in Dubai takes the next working day.",
    "Working days are Monday to Saturday. No delivery on Sundays or public holidays.",
    "Orders placed at or after 6 pm, on a Sunday or on a public holiday count as the next working day.",
    "We don't deliver on Sunday.",
    "The courier calls the customer before delivery.",
    "You can return it within 14 days of delivery if the box is sealed.",
    "If you tell me your emirate and the products, I can give you an estimated delivery date.",
    "لا يتم التوصيل أيام الأحد أو أيام العطل الرسمية. أيام العمل للتوصيل من الاثنين إلى السبت.",
    "التوصيل في دبي في يوم العمل التالي.",
    "إذا أخبرتني بالإمارة واليوم الذي تنوي الطلب فيه، أعطيتك التاريخ المتوقع للتوصيل.",
  ]) {
    const r = composeReply([keep], null, "Do you deliver on Sunday?", undefined, f);
    assert.equal(r.reply, keep, keep);
    assert.deepEqual(r.guards, [], keep);
  }
});

test("2. estimate sentence: the LAST quote is used, and it goes BEFORE the 'does not say' sentence (M9)", async () => {
  const dxb = await quoteDelivery({ emirate: "Dubai", items: [{ name: "charger" }] }, NOW);
  const shj = await quoteDelivery({ emirate: "Sharjah", items: [{ name: "charger" }] }, NOW);
  const f = await factsWith(dxb, shj);
  const r = composeReply(["Estimated delivery is tomorrow."], null, "And to Sharjah?", undefined, f);
  assert.equal(r.reply, shj.estimate_sentence_en);
  const g = await factsWith(dxb);
  const lead = composeReply(
    ["Delivery to Dubai costs 15 AED. It will arrive tomorrow. The store does not say the time slot."],
    null,
    "When and what time?",
    undefined,
    g,
  );
  assert.equal(lead.reply, `Delivery to Dubai costs 15 AED.\n\n${dxb.estimate_sentence_en}\n\nThe store does not say the time slot.\n\n${HANDOFF_EN}`);
});

// =====================================================================================
// 3. order_time (I2)
// =====================================================================================

test("3. order_time: a non-object or unknown keys is an error, never 'now'", async () => {
  const q = (order_time: unknown) => quoteDelivery({ emirate: "Dubai", items: [{ name: "charger" }], order_time }, NOW);
  for (const bad of ["tomorrow", 5, ["tomorrow"], { day: "friday", hour: 19 }, { when: "tomorrow" }, { day: 5 }, { time: 1900 }, {}]) {
    const r = await q(bad);
    assert.equal(r.blocked, true, JSON.stringify(bad));
    assert.match(r.block_reasons.join(" "), /order time/, JSON.stringify(bad));
    assert.equal(r.estimated_delivery, undefined);
  }
  assert.equal((await q(undefined)).blocked, false);
  assert.equal((await q(null)).blocked, false);
  assert.equal((await q({ day: "tomorrow", time: "19:00" })).blocked, false);
});

// =====================================================================================
// 4. Language (I3)
// =====================================================================================

test("4. language: Arabic only when Arabic letters are the majority (brand words not counted)", () => {
  assert.equal(detectLanguage("What's the price of شاحن?"), "en");
  assert.equal(detectLanguage("Do you have the iPhone 17 in stock? شكرا"), "en");
  assert.equal(detectLanguage("كم سعر iPhone 17 256 GB؟"), "ar");
  assert.equal(detectLanguage("Samsung Galaxy S25 متوفر؟"), "ar");
  assert.equal(detectLanguage("هل يوجد charger مع الهاتف؟"), "ar");
  // Exact tie: the last sentence decides.
  assert.equal(detectLanguage("abcd. مرحب"), "ar");
  assert.equal(detectLanguage("مرحب. abcd"), "en");
  assert.equal(detectLanguage("Сколько стоит доставка?"), "other");
});

// =====================================================================================
// 5. Amounts and promises (I4, I6, I8)
// =====================================================================================

test("5. bare prices next to price words are checked (EN + AR)", async () => {
  const f = await facts();
  assert.deepEqual(barePriceNumbers("The price of the Galaxy S25, 256 GB is 3,199."), [3199]);
  assert.deepEqual(barePriceNumbers("السعر 3299 للقطعة"), [3299]);
  assert.deepEqual(barePriceNumbers("for 256 GB, for 2027, price includes 5% VAT"), []);
  for (const bad of ["The price is 3,299.", "The total is 1014.", "You can have it for 2999.", "المجموع 1014.", "سعره 2999"]) {
    assert.deepEqual(composeReply([bad], null, "price?", undefined, f).guards, ["aed_check"], bad);
  }
  for (const ok of ["The price of the Galaxy S25, 256 GB is 3,199.", "The iPhone 17 is priced at 3,399.", "It is in stock for 2027 too."]) {
    assert.ok(!composeReply([ok], null, "price?", undefined, f).guards.includes("aed_check"), ok);
  }
});

test("5. 15 / 25 / 200 / 1,000 only near fee, free-delivery or cash-on-delivery wording", async () => {
  const f = await facts();
  for (const bad of ["The charger is 200 AED.", "The earbuds cost 25 AED.", "سعر السماعات 200 درهم."]) {
    assert.deepEqual(composeReply([bad], null, "price?", undefined, f).guards, ["aed_check"], bad);
  }
  for (const ok of [
    "Delivery is free when the products add up to 200 AED or more.",
    "Cash on delivery is possible up to 1,000 AED, delivery fee included.",
    "Dubai: next working day, 15 AED. Other emirates: 1–2 working days, 25 AED.",
    "التوصيل مجاني للطلبات من 200 درهم أو أكثر.",
  ]) {
    assert.deepEqual(composeReply([ok], null, "delivery?", undefined, f).guards, [], ok);
  }
});

test("5/6. a customer's figure may be echoed as theirs, never as a price (I5)", async () => {
  const f = await facts();
  f.customerAmounts.add(4000);
  const ok = composeReply(["Your budget of 4,000 AED covers the iPhone 17, 256 GB at 3,399 AED."], null, "My budget is 4,000 AED", undefined, f);
  assert.deepEqual(ok.guards, []);
  assert.deepEqual(composeReply(["The iPhone costs 4,000 AED."], null, "Is it 4,000 AED?", undefined, f).guards, ["aed_check"]);
});

test("5. promises (call / time / refund) and discounts: removed + hand-off (EN + AR)", async () => {
  const f = await facts();
  for (const [text, guard] of [
    ["The charger is 79 AED. Our team will call you to arrange it.", "promise_filter"],
    ["The charger is 79 AED. Someone will get back to you within 24 hours.", "promise_filter"],
    ["The charger is 79 AED. We will refund you once it is back.", "promise_filter"],
    ["The charger is 79 AED. I can give you 10% off.", "discount_filter"],
    ["The charger is 79 AED. You get a discount of 10 percent.", "discount_filter"],
  ] as const) {
    const r = composeReply([text], null, "Can you help?", undefined, f);
    assert.ok(r.guards.includes(guard), text);
    assert.equal(r.reply, `The charger is 79 AED.\n\n${HANDOFF_EN}`, text);
    assert.equal(r.handedOff, true);
  }
  for (const text of ["سعر الشاحن 79 درهم. سنتصل بك قريبًا.", "سعر الشاحن 79 درهم. سنعيد لك المبلغ.", "سعر الشاحن 79 درهم. يمكنك الحصول على خصم 10%.", "سعر الشاحن 79 درهم. سيتم الرد خلال 24 ساعة."]) {
    const r = composeReply([text], null, "ممكن تساعدني؟", undefined, f);
    assert.equal(r.reply, `سعر الشاحن 79 درهم.\n\n${HANDOFF_AR}`, text);
  }
  for (const keep of [
    "The courier calls the customer before delivery.",
    "The courier will call you before delivery.",
    "We can't give a 10% discount. The price is as listed.",
    "Refunds go to the original payment method within 7 working days after the check.",
    "The team replies within 1 working day.",
    "المندوب سيتصل بك قبل التوصيل.",
    "لا يوجد خصم 10% أو أي خصم آخر.",
  ]) {
    const r = composeReply([keep], null, "q", undefined, f);
    assert.equal(r.reply, keep, keep);
    assert.equal(r.handedOff, false, keep);
  }
});

test("5. subtotal_aed: at least 1 AED; cash on delivery 'depends on the products' (null) up to 1,000", async () => {
  const q = (subtotal_aed: unknown) => quoteDelivery({ emirate: "Dubai", subtotal_aed }, NOW);
  for (const bad of [0, 0.5, -10, "200", Number.NaN]) assert.equal((await q(bad)).blocked, true, String(bad));
  const s = await q(500);
  assert.deepEqual([s.free_delivery, s.total_aed, s.cash_on_delivery_allowed], [true, 500, null]);
  assert.match(s.cash_on_delivery_reason!, /depends on the products/);
  const big = await q(1500);
  assert.deepEqual([big.total_aed, big.cash_on_delivery_allowed], [1500, false]);
});

// =====================================================================================
// 6. Good answers (I5): prompt
// =====================================================================================

test("6. prompt v2.2: re-call the tool for follow-ups; customer's own figure; rule 21 sentence", () => {
  const p = fs.readFileSync(PROMPT_FILE, "utf8");
  assert.match(p, /For EVERY follow-up about a total, fee or date/);
  assert.match(p, /"your budget of 4,000 AED"/);
  assert.ok(p.includes(`"${QUANTITY_SHORTFALL_EN}"`));
  assert.ok(p.includes(`«${QUANTITY_SHORTFALL_AR}»`));
  assert.match(p, /approved, decision 41/);
  assert.ok(!/PENDING/.test(p));
  assert.match(p, /Ask "which emirate\?" only when the answer depends on it/);
  assert.match(p, /never just "after 6 pm"/);
});

// =====================================================================================
// 7. Small fixes (I7, I9, M5-M9)
// =====================================================================================

test("7. stock filter needs stock, not time: 'only 3 days left to return' is kept (I9)", async () => {
  const f = await facts();
  for (const keep of ["You have only 3 days left to return it.", "بقي 3 أيام على انتهاء مدة الإرجاع."]) {
    assert.equal(composeReply([keep], null, "q", undefined, f).reply, keep);
  }
  const r = composeReply(["The Galaxy S25 is in stock. Only 2 left!"], null, "q", undefined, f);
  assert.equal(r.reply, "The Galaxy S25 is in stock.");
});

test("7. no doc file names: tool output has none, a reply naming one is blocked (M6)", () => {
  assert.ok(!/\.md\b/.test(searchStoreDocs({ query: "delivery fee Dubai" })));
  assert.ok(!/\.md\b/.test(searchStoreDocs({ query: "x", topic: "returns" })));
  assert.equal(leaksPrompt("According to delivery.md, Dubai is next working day."), true);
  assert.equal(leaksPrompt("Dubai is next working day."), false);
});

test("7. a fact in the same sentence as the contact URL is kept (M7)", () => {
  const r = composeReply(
    ["Sealed products can be returned within 14 days of delivery, and you can start the return through https://electronics.example/contact."],
    { about_order: true, language: "en" },
    "Can I return my sealed charger?",
  );
  assert.ok(r.reply.startsWith("Sealed products can be returned within 14 days of delivery"), r.reply);
  assert.equal(count(r.reply, CONTACT_URL), 1);
  const ar = composeReply(["يمكن إرجاع المنتج المغلق خلال 14 يومًا من التوصيل عبر https://electronics.example/contact."], { about_order: true, language: "ar" }, "هل أقدر أرجع الشاحن؟");
  assert.ok(ar.reply.startsWith("يمكن إرجاع المنتج المغلق خلال 14 يومًا من التوصيل"), ar.reply);
  assert.equal(count(ar.reply, CONTACT_URL), 1);
});

test("7. 'doesn't work with Android' is not a fault (M8)", () => {
  assert.equal(mentionsFault("Does the charger doesn't work with Android phones?"), false);
  assert.equal(mentionsFault("Is it true the earbuds don't work with Android? Someone said it doesn't work with Samsung."), false);
  assert.equal(mentionsFault("هل الشاحن لا يعمل مع أندرويد؟"), false);
  assert.equal(mentionsFault("My charger doesn't work."), true);
  assert.equal(mentionsFault("The cable stopped working."), true);
  assert.equal(mentionsFault("الشاحن لا يعمل"), true);
});

test("7. route: a chat-cleanup error is caught, not a 503 (M5)", () => {
  const src = fs.readFileSync(path.join(path.dirname(PROMPT_FILE), "..", "app", "app", "api", "chat", "route.ts"), "utf8");
  assert.match(src, /maybeDeleteOldChats\(\)\.catch\(logError\)/);
});

// =====================================================================================
// 8. Polish from the exam
// =====================================================================================

test("8. no emirate needed when the answer does not depend on it", async () => {
  const three = await quoteDelivery({ items: [{ name: "charger", quantity: 3 }] }, NOW);
  assert.deepEqual([three.blocked, three.free_delivery, three.delivery_fee_aed, three.total_aed, three.cash_on_delivery_allowed], [false, true, 0, 237, true]);
  assert.equal(three.estimated_delivery, undefined, "no emirate, no date");
  const over = await quoteDelivery({ items: [{ name: "earbuds", quantity: 3 }] }, NOW);
  assert.deepEqual([over.total_aed, over.cash_on_delivery_allowed], [1047, false]);
  const phone = await quoteDelivery({ items: [{ name: "iPhone 17" }] }, NOW);
  assert.deepEqual([phone.free_delivery, phone.cash_on_delivery_allowed], [true, false]);
  const cart = await quoteDelivery({ subtotal_aed: 1200 }, NOW);
  assert.deepEqual([cart.free_delivery, cart.cash_on_delivery_allowed], [true, false]);
  // Under 200 AED the fee depends on the emirate: no total, both fees given.
  const one = await quoteDelivery({ items: [{ name: "charger" }] }, NOW);
  assert.deepEqual([one.blocked, one.free_delivery, one.total_aed, one.fee_by_emirate], [false, false, undefined, { dubai_aed: 15, other_emirates_aed: 25 }]);
  assert.equal(one.cash_on_delivery_allowed, true);
  assert.equal((await quoteDelivery({}, NOW)).blocked, true);
});

test("8. 'after 6 pm' -> 'at or after 6 pm'", async () => {
  const f = await facts();
  const r = composeReply(["Orders placed after 6 pm count as the next working day."], null, "q", undefined, f);
  assert.equal(r.reply, "Orders placed at or after 6 pm count as the next working day.");
  assert.ok(r.guards.includes("cutoff_wording"));
  const keep = "Orders placed at or after 6 pm count as the next working day.";
  assert.equal(composeReply([keep], null, "q", undefined, f).reply, keep);
});

test("tool failure still -> lead-in + hand-off (unchanged)", async () => {
  const f = await facts();
  f.toolFailed = true;
  assert.equal(composeReply(["The iPhone is 3,399 AED."], null, "price?", undefined, f).reply, `${LEAD_IN_EN}\n\n${HANDOFF_EN}`);
});

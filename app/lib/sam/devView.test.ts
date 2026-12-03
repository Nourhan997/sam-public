// Offline tests for the developer view (decision 43): the gate, and that the panel never gets secret data.
//   node --test lib/sam/devView.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { BetaMessage } from "@anthropic-ai/sdk/resources/beta";
import {
  DevTracer,
  PRICE_USD_PER_MTOK,
  costUsd,
  devViewEnabled,
  guardSteps,
  masksFired,
  safeEmit,
  summarizeToolResult,
  toolInputText,
  type DevStep,
} from "./devView.ts";
import { collectTurn } from "./askSam.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROUTE = fs.readFileSync(path.join(here, "../../app/api/chat/route.ts"), "utf8");
const PAGE = fs.readFileSync(path.join(here, "../../app/page.tsx"), "utf8");

// ---------- Gate ----------

test("gate: on ONLY with NODE_ENV=development AND SAM_DEV_VIEW=1", () => {
  assert.equal(devViewEnabled({ NODE_ENV: "development", SAM_DEV_VIEW: "1" }), true);
  for (const env of [
    {},
    { NODE_ENV: "development" },
    { SAM_DEV_VIEW: "1" },
    { NODE_ENV: "production", SAM_DEV_VIEW: "1" },
    { NODE_ENV: "test", SAM_DEV_VIEW: "1" },
    { NODE_ENV: "development", SAM_DEV_VIEW: "true" },
    { NODE_ENV: "development", SAM_DEV_VIEW: "yes" },
    { NODE_ENV: "development", SAM_DEV_VIEW: " 1" },
    { NODE_ENV: "development", SAM_DEV_VIEW: "0" },
    { NODE_ENV: "Development", SAM_DEV_VIEW: "1" },
  ]) {
    assert.equal(devViewEnabled(env), false, JSON.stringify(env));
  }
});

test("gate: off in this test process (node --test does not set development)", () => {
  assert.equal(devViewEnabled(), process.env.NODE_ENV === "development" && process.env.SAM_DEV_VIEW === "1");
  assert.equal(devViewEnabled({ ...process.env, NODE_ENV: "production" }), false);
});

test("gate: the route and the page call it with NO arguments (nothing in the request can turn it on)", () => {
  const routeCalls = ROUTE.match(/devViewEnabled\([^)]*\)/g) ?? [];
  assert.deepEqual(routeCalls, ["devViewEnabled()"]);
  const pageCalls = PAGE.match(/devViewEnabled\([^)]*\)/g) ?? [];
  assert.deepEqual(pageCalls, ["devViewEnabled()"]);
  // The env flag is not read anywhere else, and never from a header, cookie, query or body.
  assert.doesNotMatch(ROUTE, /SAM_DEV_VIEW\s*[=!]==|searchParams|headers\.get\(["'][^"']*dev/i);
  // Gate off: the JSON body is exactly today's three fields.
  assert.match(ROUTE, /return json\(\{ reply: result\.reply, handedOff: result\.handedOff, language: result\.language \}, 200, cookieHeader\);/);
  // The stream is only reached behind the gate.
  assert.match(ROUTE, /if \(devViewEnabled\(\)\) return devStream\(/);
  assert.equal((ROUTE.match(/devStream\(/g) ?? []).length, 2); // the gated call + the definition
});

// ---------- No secret data ----------

test("guards: leak block shows only 'leak check replaced the reply'; never the pre-guard text", () => {
  const steps = guardSteps(["meta_filter", "leak_block"], ["prompt window: you are sam the ai assistant of electronics", "original: SECRET TEXT"]);
  assert.deepEqual(steps, [{ name: "meta_filter" }, { name: "leak_block", detail: "leak check replaced the reply" }]);
  assert.doesNotMatch(JSON.stringify(steps), /SECRET|prompt window|original/);

  const aed = guardSteps(["aed_check"], ["aed_check: 999", "original: Sam said 999 AED"]);
  assert.deepEqual(aed, [{ name: "aed_check", detail: "999" }]);
});

test("tool summaries use an allow-list: a stock count is never shown", () => {
  const out = JSON.stringify({
    products: [
      { asked: "galaxy s25", status: "sold", name: "Samsung Galaxy S25", price_aed: 3299, in_stock: true, quantity: 2, can_supply: true, warranty: "1 year", stock_count: 47, units_left: 47 },
    ],
    notes: [],
  });
  const s = summarizeToolResult("check_products", out);
  assert.match(s, /Samsung Galaxy S25: 3,299 AED, in stock yes, asked 2, can supply yes/);
  assert.doesNotMatch(s, /47|stock_count|units/);
  assert.equal(summarizeToolResult("some_new_tool", { stock_count: 47 }), "(result hidden)");
});

test("tool summaries: quote_delivery, docs, days_since, hand_off", () => {
  const q = summarizeToolResult(
    "quote_delivery",
    JSON.stringify({ blocked: false, block_reasons: [], emirate: "Sharjah", subtotal_aed: 6598, delivery_fee_aed: 0, free_delivery: true, total_aed: 6598, cash_on_delivery_allowed: false, estimated_delivery: { from: "Thursday, 3 December 2026", to: "Friday, 4 December 2026" }, notes: [] }),
  );
  assert.match(q, /Sharjah, subtotal 6,598 AED, fee 0 AED, total 6,598 AED, free delivery yes, COD no, estimate Thursday/);
  assert.equal(summarizeToolResult("quote_delivery", JSON.stringify({ blocked: true, block_reasons: ["max 3 per product"], notes: [] })), "blocked: max 3 per product");
  assert.equal(summarizeToolResult("search_store_docs", "## Delivery fees\nx\n\n---\n\n## Delivery times\ny"), "2 section(s): Delivery fees · Delivery times");
  assert.equal(summarizeToolResult("search_store_docs", 'No store doc matches "x".'), "no matching section");
  assert.equal(summarizeToolResult("days_since_delivery", JSON.stringify({ blocked: false, days_since_delivery: 12, within_14_days: true })), "12 day(s) since delivery, within 14 days yes");
  assert.equal(summarizeToolResult("hand_off", "Hand-off noted. ..."), "hand-off noted");
});

test("masks: card number and code are reported; tool input is masked", () => {
  assert.deepEqual(masksFired("my card is 4111 1111 1111 1111"), ["card number hidden"]);
  assert.deepEqual(masksFired("my OTP is 482913"), ["code hidden"]);
  assert.deepEqual(masksFired("Is the Galaxy S25 in stock?"), []);
  assert.doesNotMatch(toolInputText({ query: "card 4111 1111 1111 1111" }), /4111/);
});

test("cost: Sonnet 5.5 prices, one constant", () => {
  assert.deepEqual(PRICE_USD_PER_MTOK, { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 });
  assert.equal(costUsd({ input_tokens: 1_000_000, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }), 2);
  assert.equal(costUsd({ input_tokens: 1000, output_tokens: 200, cache_creation_input_tokens: 4000, cache_read_input_tokens: 10000 }), 0.015);
});

test("safeEmit: a throwing panel never breaks the turn; no callback = no-op", () => {
  assert.doesNotThrow(() => safeEmit(() => { throw new Error("x"); })({ type: "model_start", at: 0, call: 1 }));
  assert.doesNotThrow(() => safeEmit()({ type: "model_start", at: 0, call: 1 }));
});

// ---------- Tracer order + no effect when off ----------

function msg(content: BetaMessage["content"], stop: BetaMessage["stop_reason"]): BetaMessage {
  return {
    id: "m",
    type: "message",
    role: "assistant",
    model: "x",
    content,
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 100 },
  } as unknown as BetaMessage;
}

test("tracer: steps come in order (model -> tools -> model)", async () => {
  const steps: DevStep[] = [];
  const tr = new DevTracer((s) => steps.push(s), 6);
  async function* runner() {
    tr.modelStart();
    yield msg([{ type: "tool_use", id: "t1", name: "check_products", input: { products: [{ name: "x" }] } }] as BetaMessage["content"], "tool_use");
    await tr.tool("check_products", { products: [{ name: "x" }] }, () => JSON.stringify({ products: [], notes: [] }));
    yield msg([{ type: "text", text: "Hi", citations: null }] as BetaMessage["content"], "end_turn");
  }
  const r = await collectTurn(runner(), (m) => tr.messageDone(m));
  assert.deepEqual(steps.map((s) => s.type), ["model_start", "model_end", "tool_start", "tool_end", "model_start", "model_end"]);
  assert.equal(r.usage.api_calls, 2);
});

test("tracer off (every normal call / the exam): emits nothing, returns the tool result unchanged", async () => {
  let n = 0;
  const tr = new DevTracer(() => n++, 6, false);
  tr.modelStart();
  assert.equal(await tr.tool("hand_off", {}, () => "same"), "same");
  await assert.rejects(tr.tool("check_products", {}, () => { throw new Error("boom"); }), /boom/);
  tr.messageDone({ content: [], stop_reason: "end_turn" });
  assert.equal(n, 0);
});

test("collectTurn: same result with and without the hook", async () => {
  const make = async function* () {
    yield msg([{ type: "text", text: "A", citations: null }, { type: "tool_use", id: "t", name: "hand_off", input: { about_order: false, language: "en" } }] as BetaMessage["content"], "tool_use");
    yield msg([{ type: "text", text: "B", citations: null }] as BetaMessage["content"], "end_turn");
  };
  const a = await collectTurn(make());
  const b = await collectTurn(make(), () => {});
  assert.deepEqual(a, b);
});

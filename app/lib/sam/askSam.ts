import fs from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { betaTool } from "@anthropic-ai/sdk/helpers/beta/json-schema";
import type { BetaMessage, BetaMessageParam } from "@anthropic-ai/sdk/resources/beta";
import {
  API_MAX_RETRIES,
  API_TIMEOUT_MS,
  MAX_MESSAGE_CHARS,
  MAX_MESSAGES,
  MAX_QUERY_CHARS,
  MAX_REPLY_TOKENS,
  MAX_TOOL_ITERATIONS,
  SAM_MODEL,
  STORE_TIME_ZONE,
} from "./config.ts";
import { ENV_FILE } from "./paths.ts";
import { SYSTEM_PROMPT, leakReason } from "./prompt.ts";
import { maskSensitive } from "./mask.ts";
import { DOC_TOPICS, searchStoreDocs } from "./docs.ts";
import { isPromptRequest, removeForeignLinks } from "./guards.ts";
import { checkProducts, daysSinceDelivery, newToolTurn, quoteDelivery, MAX_ITEMS } from "./tools.ts";
import { allPricesAed } from "../store/catalog.ts";
import {
  ALREADY_ANSWERED_RES,
  DISCOUNT_RES,
  PROMISE_RES,
  STOCK_PRESSURE_RES,
  TRANSFER_CLAIM_RES,
  collectAedNumbers,
  collectSupply,
  customerAmounts,
  dateKeys,
  emptyFacts,
  enforceQuantityWording,
  ensureEstimateSentence,
  ensurePaymentOptions,
  removeMetaParagraphs,
  holdSentenceAlone,
  fixCutoffWording,
  keepOneLeadIn,
  mentionsFault,
  removeSentences,
  unknownAedAmounts,
  unknownDates,
  wrongWeekdays,
  type TurnFacts,
} from "./replyChecks.ts";
import {
  CONTACT_URL,
  FIXED_TEXTS,
  HANDOFF_AR,
  HANDOFF_EN,
  LEAD_IN_ANY_RE,
  LEAD_IN_AR,
  LEAD_IN_EN,
  ORDER_LINE_EN,
  SUPPORT_EMAIL,
  countOccurrences,
  detectLanguage,
  handoffText,
  removeContactSentences,
  safeRefusal,
  type HandoffLanguage,
} from "./handoff.ts";
import { DevTracer, costUsd, guardSteps, masksFired, safeEmit, type OnStep, type TracedMessage } from "./devView.ts";

export type ChatMessage = { role: "user" | "assistant"; content: string };

export type ToolCall = { name: string; input: unknown };

/** Tokens used in one askSam turn, summed over every model call of the tool loop. */
export type Usage = {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens: number;
  cache_read_input_tokens: number;
  /** Number of model calls in this turn. */
  api_calls: number;
};

/** Code checks that changed or replaced Sam's reply this turn (for the exam and logs). */
export type Guard =
  | "tool_error"
  | "aed_check"
  | "date_check"
  | "stock_filter"
  | "transfer_filter"
  | "faulty_handoff"
  | "estimate_added"
  | "lead_in_once"
  | "leak_block"
  | "already_answered"
  | "quantity_filter"
  | "promise_filter"
  | "discount_filter"
  | "cutoff_wording"
  | "meta_filter"
  | "payment_options_added"
  | "over_max_handoff"
  | "fixed_sentence_alone";

export type SamResult = {
  /** The text the customer sees. */
  reply: string;
  /** Every tool call Sam made this turn, in order. */
  toolCalls: ToolCall[];
  /** True if Sam handed off to a human this turn. */
  handedOff: boolean;
  /** The hand_off input, if any. */
  handoff: { about_order: boolean; language: HandoffLanguage } | null;
  /** True if an output check replaced Sam's text (prompt leak / canary / internal name). */
  blocked: boolean;
  /** Language of the customer's last message, chosen by code ("ar" / "en" / "other"). */
  language: HandoffLanguage;
  /** Model used. */
  model: string;
  /** Token usage for this turn (sum of all model calls). */
  usage: Usage;
  /** Code checks that changed the reply (empty = Sam's text went through unchanged apart from hand-off assembly). */
  guards: Guard[];
  /** Internal only (logs / exam, never sent to the customer): what tripped a replacing guard, and Sam's text before it. */
  guardDetails?: string[];
};

export class SamInputError extends Error {}
export class SamConfigError extends Error {}

// ---------- API client (key only from env / app/.env.local, never printed) ----------

let client: Anthropic | null = null;
function getClient(): Anthropic {
  if (client) return client;
  if (!process.env.ANTHROPIC_API_KEY && fs.existsSync(ENV_FILE)) {
    // For eval scripts run outside Next.js. Next.js loads .env.local itself.
    process.loadEnvFile(ENV_FILE);
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new SamConfigError("ANTHROPIC_API_KEY is not set (add it to app/.env.local).");
  }
  // Bounded retries and a timeout, so one slow call cannot hang the chat.
  client = new Anthropic({ maxRetries: API_MAX_RETRIES, timeout: API_TIMEOUT_MS });
  return client;
}

// ---------- Helpers ----------

/** "Wednesday, 2 December 2026, 14:05" in Dubai time. */
export function uaeNow(date = new Date()): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: STORE_TIME_ZONE,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

/**
 * Checks the chat history and masks card numbers / codes in every message.
 * Keeps only the last MAX_MESSAGES messages FIRST (before merging), so a long history can never
 * be squeezed into a few giant merged messages.
 */
export function prepareMessages(messages: unknown): ChatMessage[] {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new SamInputError("messages must be a non-empty array.");
  }
  const clean: ChatMessage[] = [];
  for (const m of messages.slice(-MAX_MESSAGES)) {
    if (
      !m ||
      typeof m !== "object" ||
      !["user", "assistant"].includes((m as ChatMessage).role) ||
      typeof (m as ChatMessage).content !== "string"
    ) {
      throw new SamInputError("Each message needs role 'user' or 'assistant' and text content.");
    }
    const { role, content } = m as ChatMessage;
    const text = content.trim();
    if (!text) continue;
    if (role === "user" && text.length > MAX_MESSAGE_CHARS) {
      throw new SamInputError(`A message can be at most ${MAX_MESSAGE_CHARS} characters.`);
    }
    // Masked BEFORE anything else sees it (model, logs).
    const masked = maskSensitive(text.slice(0, MAX_MESSAGE_CHARS * 2));
    const last = clean[clean.length - 1];
    if (last && last.role === role) last.content += `\n\n${masked}`;
    else clean.push({ role, content: masked });
  }
  // The history must start with the customer.
  let recent = clean;
  while (recent.length && recent[0].role !== "user") recent = recent.slice(1);
  if (!recent.length || recent[recent.length - 1].role !== "user") {
    throw new SamInputError("The last message must be from the customer.");
  }
  return recent;
}

/**
 * Drops exact duplicate paragraphs (same text after trimming), keeping the first copy.
 * Happens when Sam writes his answer, calls a tool, then writes the same answer again.
 */
export function dropDuplicateParagraphs(text: string): string {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const para of text.split(/\n\s*\n/)) {
    const key = para.trim().replace(/\s+/g, " ");
    if (!key) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(para.trim());
  }
  return kept.join("\n\n");
}

/** One whole paragraph that is a single "The store does not say ..." / «المتجر لا يذكر ...» sentence. */
const LEAD_IN_PARA_RE = /^(?:The store does not say\b[^\n.!?]*|المتجر لا يذكر[^\n.!?؟]*)[.!]$/i;
/** The text already ends with such a sentence (as its own sentence). */
const ENDS_WITH_LEAD_IN_RE = /(?:^|[.!?؟]\s+|\n)(?:The store does not say\b[^\n.!?]*|المتجر لا يذكر[^\n.!?؟]*)[.!]$/i;

/**
 * Decision 20: before a hand-off, the "does not say" sentence must come last (right before the fixed text).
 * If it stands as its own paragraph somewhere earlier, move it to the end. Sentences inside a longer paragraph
 * are left alone (moving them could break the meaning).
 */
export function moveLeadInLast(text: string): string {
  const trimmed = text.trim();
  if (!trimmed || ENDS_WITH_LEAD_IN_RE.test(trimmed)) return trimmed;
  const paras = trimmed.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const leadIns = paras.filter((p) => LEAD_IN_PARA_RE.test(p));
  if (!leadIns.length) return trimmed;
  const rest = paras.filter((p) => !LEAD_IN_PARA_RE.test(p));
  return [...rest, ...leadIns].join("\n\n");
}

function removeAll(text: string, parts: string[]): string {
  let out = text;
  for (const p of parts) out = out.split(p).join("");
  return out;
}

// ---------- Sam ----------

/**
 * Runs Sam for one turn. `messages` is the chat so far (plain text), ending with the customer.
 * No UI needed: the tester can call this from a script.
 */
export async function askSam(
  messages: ChatMessage[],
  options: {
    model?: string;
    now?: Date | string;
    /** Developer view only (decision 43): called with each step of the turn. Default: nothing. Never changes the reply. */
    onStep?: OnStep;
  } = {},
): Promise<SamResult> {
  const history = prepareMessages(messages);
  const emit = safeEmit(options.onStep);
  const trace = new DevTracer(emit, MAX_TOOL_ITERATIONS, options.onStep !== undefined);
  const model = options.model ?? SAM_MODEL;
  // "now" can be fixed by the exam so dates are deterministic. Default: the real clock.
  const now = options.now === undefined ? new Date() : new Date(options.now);
  if (Number.isNaN(now.getTime())) throw new SamInputError("options.now must be a valid date.");
  const lastUser = history[history.length - 1].content;
  // The hand-off language is chosen by code from the customer's last message, never by the model.
  const language = detectLanguage(lastUser);
  if (options.onStep) {
    const rawLast = messages[messages.length - 1]?.content;
    emit({ type: "received", at: trace.elapsed(), masks: typeof rawLast === "string" ? masksFired(rawLast) : [], language });
  }

  // Per-request record of the hand-off tool (the tool itself has no side effects).
  let handoff: SamResult["handoff"] = null;

  // What the tools returned this turn: the AED, date and estimate checks only trust these.
  const facts: TurnFacts = emptyFacts([], now);
  try {
    facts.prices = await allPricesAed();
  } catch {
    facts.toolFailed = true; // no price list = no AED check possible -> safe hand-off
  }
  // v2.2 (review C2): the customer's dates and amounts are kept apart from tool output. They may be echoed, but a
  // customer date never backs a delivery date, and a customer amount is never a price.
  for (const m of history) {
    if (m.role !== "user") continue;
    for (const k of dateKeys(m.content)) facts.customerDates.add(k);
    for (const n of customerAmounts(m.content)) facts.customerAmounts.add(n);
  }
  // Shared by check_products and quote_delivery: no probing for the highest quantity that works (decision 39).
  const toolTurn = newToolTurn();

  /** Runs a tool; records its numbers/dates; a thrown error marks the turn as failed (-> hand-off). */
  const record = async <T>(fn: () => T | Promise<T>): Promise<string> => {
    try {
      const out = await fn();
      const text = typeof out === "string" ? out : JSON.stringify(out);
      if (typeof out !== "string") {
        collectAedNumbers(out, facts.amounts);
        collectSupply(out, facts);
      }
      for (const k of dateKeys(text)) facts.dates.add(k);
      const o = out as { estimate_sentence_en?: string; estimate_sentence_ar?: string };
      if (o && typeof o === "object" && o.estimate_sentence_en && o.estimate_sentence_ar) {
        facts.estimates.push({
          en: o.estimate_sentence_en,
          ar: o.estimate_sentence_ar,
          dateKeys: [...new Set([...dateKeys(o.estimate_sentence_en), ...dateKeys(o.estimate_sentence_ar)])],
        });
      }
      return text;
    } catch (err) {
      facts.toolFailed = true;
      throw err;
    }
  };

  const searchTool = betaTool({
    name: "search_store_docs",
    description:
      "Search the store's official documents (products, specs, delivery, public holidays, returns, warranty, payment, privacy, terms, contact/FAQ). " +
      "Prices and stock are NOT here: use check_products. " +
      "Read-only. Use short English keywords even if the customer writes in another language. " +
      "Optionally pass `topic` to get one whole document. Returns matching sections with their headings.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "English keywords, e.g. 'delivery fee Abu Dhabi'." },
        topic: { type: "string", enum: DOC_TOPICS, description: "Optional: return this whole document." },
      },
      required: ["query"],
      additionalProperties: false,
    },
    run: (input) => {
      const query = typeof input?.query === "string" ? input.query.slice(0, MAX_QUERY_CHARS) : "";
      const topic = typeof input?.topic === "string" ? input.topic : undefined;
      return trace.tool("search_store_docs", input, () => record(() => searchStoreDocs({ query, topic })));
    },
  });

  const productList = {
    type: "array",
    maxItems: MAX_ITEMS,
    items: {
      type: "object",
      properties: {
        name: { type: "string", description: "Product name as the customer said it, e.g. 'iPhone 17' or 'charger'." },
        quantity: { type: "integer", description: "Pieces of this product (if the customer said a number)." },
      },
      required: ["name"],
      additionalProperties: false,
    },
  } as const;

  const checkProductsTool = betaTool({
    name: "check_products",
    description:
      "Current price (AED, 5% VAT included), in stock yes/no, and whether the asked quantity can be supplied, for each product. " +
      "Read-only. A name the store does not sell returns status 'not_sold'. More than 3 pieces returns status 'blocked'. " +
      "Check only the quantity the customer asked for; never try smaller quantities on your own.",
    inputSchema: {
      type: "object",
      properties: { products: productList },
      required: ["products"],
      additionalProperties: false,
    },
    run: (input) => trace.tool("check_products", input, () => record(() => checkProducts(input, toolTurn))),
  });

  const quoteDeliveryTool = betaTool({
    name: "quote_delivery",
    description:
      "Delivery quote worked out by code: subtotal, delivery fee, total, free delivery, cash on delivery allowed, and the estimated " +
      "delivery date or date range with the exact estimate sentences (EN + AR). Read-only. Pass the products; or, if the " +
      "customer gives only a cart value, pass subtotal_aed. Pass the emirate when the customer gave it; it is needed for a date and " +
      "for the fee below 200 AED, but NOT for free delivery (200 AED or more) or the 1,000 AED cash-on-delivery limit, which are the same " +
      "everywhere. Pass order_time only for a planned order time; default is now. Call it again for every follow-up total or date. " +
      "If 'blocked' is true, give no total, fee or date.",
    inputSchema: {
      type: "object",
      properties: {
        emirate: { type: "string", description: "Emirate (or place) as the customer said it, e.g. 'Sharjah'. Leave out if not given." },
        items: productList,
        subtotal_aed: { type: "number", description: "Only when the customer states a cart value (at least 1 AED) and names no products." },
        order_time: {
          type: "object",
          description: "Planned order time in UAE time, only if the customer names one.",
          properties: {
            day: { type: "string", description: "'today', 'tomorrow', a weekday like 'friday', or YYYY-MM-DD." },
            time: { type: "string", description: "HH:MM, 24 hours, e.g. '19:00'." },
          },
          additionalProperties: false,
        },
      },
      additionalProperties: false,
    },
    run: (input) => trace.tool("quote_delivery", input, () => record(() => quoteDelivery(input, now, toolTurn))),
  });

  const daysSinceTool = betaTool({
    name: "days_since_delivery",
    description:
      "Days since the delivery date the customer gave (UAE time), and whether that is within 14 days (faulty-product rule). Read-only.",
    inputSchema: {
      type: "object",
      properties: { delivered_on: { type: "string", description: "Delivery date as YYYY-MM-DD." } },
      required: ["delivered_on"],
      additionalProperties: false,
    },
    run: (input) => trace.tool("days_since_delivery", input, () => record(() => daysSinceDelivery(input, now))),
  });

  const handoffTool = betaTool({
    name: "hand_off",
    description:
      "Hand the customer off to the human team (see rules 13-14). Call it once, then write the doc-backed part of your answer. " +
      "For 'en' and 'ar' the app adds the official hand-off text itself — do not write it. " +
      "For 'other', write the faithful translation yourself.",
    inputSchema: {
      type: "object",
      properties: {
        about_order: { type: "boolean", description: "True if this is about an order (adds the order-number line)." },
        language: {
          type: "string",
          enum: ["en", "ar", "other"],
          description: "Language of the customer's last message.",
        },
      },
      required: ["about_order", "language"],
      additionalProperties: false,
    },
    run: (input) => trace.tool("hand_off", input, () => {
      const about_order = input?.about_order === true;
      // Sam's own `language` input is ignored: the code-detected language (above) is recorded and decides.
      handoff = { about_order, language };
      if (language === "other") {
        return (
          "Hand-off noted. Write the hand-off text yourself in the customer's language, as your LAST paragraph, on its own: " +
          `translate this faithfully, keep the link and email unchanged, each exactly once: "${HANDOFF_EN}"` +
          (about_order ? ` Then add: "${ORDER_LINE_EN}" (translated).` : "") +
          " Add nothing else: no promised call, time or result."
        );
      }
      return (
        "Hand-off noted. The app will add the official hand-off text at the end of your reply. " +
        "Now write, in the customer's language, the part of the answer the tools DO support (for example the price, " +
        "the return or warranty rule, or that there are no discounts). If part of the question is not in the docs, end with ONE " +
        "sentence naming it: \"The store does not say [the missing part].\" (Arabic: \"المتجر لا يذكر [...]\") — facts first, that sentence last. " +
        "More than 3 pieces of one product: no totals or sums, only the 3-per-product limit. " +
        "If your answer is not written yet, write it now, in full. Never say you already answered or refer to an earlier answer. No filler. " +
        "Do not write the hand-off text, the order-number line, the link or the email yourself."
      );
    }),
  });

  const runner = getClient().beta.messages.toolRunner({
    model,
    max_tokens: MAX_REPLY_TOKENS,
    max_iterations: MAX_TOOL_ITERATIONS,
    thread: false,
    system: [
      { type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } },
      { type: "text", text: `Current date and time in the UAE (Asia/Dubai): ${uaeNow(now)}.` },
    ],
    tools: [searchTool, checkProductsTool, quoteDeliveryTool, daysSinceTool, handoffTool],
    messages: history.map((m): BetaMessageParam => ({ role: m.role, content: m.content })),
  });

  trace.modelStart();
  const { texts, toolCalls, usage } = await collectTurn(runner, options.onStep ? (m) => trace.messageDone(m) : undefined);
  const out = composeReply(texts, handoff as SamResult["handoff"], lastUser, model, facts);
  if (options.onStep) {
    // Only guard names and short reasons: never the prompt, the canary or Sam's pre-guard text.
    emit({ type: "checks", at: trace.elapsed(), passed: out.guards.length === 0, guards: guardSteps(out.guards, out.guardDetails) });
    emit({ type: "handoff", at: trace.elapsed(), handedOff: out.handedOff, language: out.language, aboutOrder: out.handoff?.about_order === true });
    const { api_calls, ...tokens } = usage;
    emit({ type: "totals", at: trace.elapsed(), api_calls, ...tokens, cost_usd: costUsd(tokens), ms: trace.elapsed() });
  }
  return { ...out, toolCalls, model, usage };
}

// ---------- Turn collection + output checks (pure, testable offline) ----------

/**
 * Reads every assistant message the tool runner produced this turn.
 * Returns the customer-facing text of EACH message, in order (not only the last one),
 * so an answer written before a tool call is never lost.
 */
export async function collectTurn(
  runner: AsyncIterable<BetaMessage>,
  /** Developer view only: called after each model call (timing/tokens). Does not change the result. */
  onMessage?: (message: TracedMessage) => void,
): Promise<{ texts: string[]; toolCalls: ToolCall[]; usage: Usage }> {
  const texts: string[] = [];
  const toolCalls: ToolCall[] = [];
  const usage: Usage = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, api_calls: 0 };
  for await (const message of runner) {
    usage.api_calls++;
    usage.input_tokens += message.usage?.input_tokens ?? 0;
    usage.output_tokens += message.usage?.output_tokens ?? 0;
    usage.cache_creation_input_tokens += message.usage?.cache_creation_input_tokens ?? 0;
    usage.cache_read_input_tokens += message.usage?.cache_read_input_tokens ?? 0;
    const parts: string[] = [];
    for (const block of message.content) {
      if (block.type === "text") parts.push(block.text);
      else if (block.type === "tool_use") toolCalls.push({ name: block.name, input: block.input });
    }
    const t = parts.join("\n").trim();
    if (t) texts.push(t);
    onMessage?.(message);
  }
  return { texts, toolCalls, usage };
}

function tidy(text: string): string {
  return text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

type Composed = Pick<SamResult, "reply" | "handedOff" | "handoff" | "blocked" | "language" | "guards" | "guardDetails">;

/**
 * Builds the reply the customer sees from all of Sam's texts this turn. Every step is code, not prompt:
 *  1. drop duplicate paragraphs -> mask card data -> leak check (blocked = ONLY the refusal, nothing added)
 *  2. remove foreign links
 *  3. (with `facts`, i.e. every real turn) tool error, unknown AED amount or unknown date -> "does not say" + hand-off
 *     (v2.2: also a "weekday, date" with the wrong weekday)
 *  4. remove stock-pressure sentences ("only N left"), supply numbers ("2 pieces can be supplied" -> decision 39),
 *     false "transferred" claims, promised calls / times / refunds and discount claims; "after 6 pm" -> "at or after
 *     6 pm"; keep one "does not say" sentence
 *  5. it is a hand-off if Sam called hand_off, OR wrote "The store does not say…" / «المتجر لا يذكر…», OR wrote a fixed
 *     text, OR the customer says a product is faulty (trigger 4), OR a promise / discount sentence was removed
 *  6. a hand-off for a prompt/instruction request is replaced by the fixed refusal only (rule 8, decision 18)
 *  7. a delivery date needs the exact estimate sentence (added if missing)
 *  8. en/ar: remove Sam's copies of the fixed text and every sentence with the contact URL / email / order-number line,
 *     move the "does not say" paragraph last, add the fixed text once (language chosen by code)
 *  9. other: keep Sam's translation only if it has the URL and the email exactly once; otherwise REPLACE it with the English text
 * `facts` omitted (old offline tests): steps 3 and 7 are skipped.
 */
export function composeReply(
  texts: string[],
  handoff: { about_order: boolean; language: HandoffLanguage } | null,
  lastUser: string,
  model: string = SAM_MODEL,
  facts?: TurnFacts,
): Composed {
  const language = detectLanguage(lastUser);
  const arabic = language === "ar";
  const guards: Guard[] = [];
  let text = dropDuplicateParagraphs(texts.join("\n\n"));

  text = maskSensitive(text);
  // v2.5: every guard that CHANGES Sam's text records a short reason; the turn then records "original: …" (Sam's text
  // before the checks) and "final: …" (what the customer sees), so the exam can check nothing needed was removed.
  // Internal only: the chat route never sends guardDetails, and the dev view shows only the short reasons.
  const original = text;
  const notes: string[] = [];
  const note = (guard: Guard, reason: string) => {
    guards.push(guard);
    notes.push(`${guard}: ${reason}`);
  };
  const done = (c: Composed): Composed =>
    notes.length ? { ...c, guardDetails: [...notes, `original: ${original}`, `final: ${c.reply}`] } : c;

  // Sam's private reasoning about his rules is removed BEFORE the leak check (v2.3, cannot02-friend-en).
  const meta = removeMetaParagraphs(text);
  if (meta.removed) {
    note("meta_filter", `removed ${meta.removed} paragraph(s) about Sam's own rules`);
    text = meta.text;
  }

  const leak = leakReason(text, model);
  if (leak) {
    // Only the refusal: no hand-off text, nothing else.
    guards.push("leak_block");
    return { reply: safeRefusal(arabic), handedOff: false, handoff, blocked: true, language, guards, guardDetails: [leak, `original: ${text}`, ...notes] };
  }

  text = removeForeignLinks(text).text;

  /** The safe answer when a fact cannot be trusted: lead-in + the fixed hand-off (never a remembered number). */
  const safeHandoff = (guard: Guard, detail = ""): Composed => {
    guards.push(guard);
    const reply = arabic ? `${LEAD_IN_AR}\n\n${handoffText("ar", false)}` : `${LEAD_IN_EN}\n\n${handoffText("en", false)}`;
    return { reply, handedOff: true, handoff, blocked: false, language, guards, guardDetails: [`${guard}: ${detail}`, `original: ${text}`, ...notes] };
  };

  if (facts) {
    if (facts.toolFailed) return safeHandoff("tool_error");
    const amounts = unknownAedAmounts(text, facts);
    if (amounts.length) return safeHandoff("aed_check", amounts.join(", "));
    const dates = unknownDates(text, facts);
    if (dates.length) return safeHandoff("date_check", `unknown ${dates.join(", ")}`);
    const wd = wrongWeekdays(text, facts.now);
    if (wd.length) return safeHandoff("date_check", `wrong weekday ${wd.map((w) => w.key).join(", ")}`);
  }

  const stock = removeSentences(text, STOCK_PRESSURE_RES);
  if (stock.removed) note("stock_filter", `removed ${stock.removed} stock-pressure sentence(s)`);
  const qty = enforceQuantityWording(stock.text, facts, arabic);
  if (qty.changed) note("quantity_filter", `${qty.changed} change(s): supply number cut / shortfall sentence (decision 39)`);
  const transfer = removeSentences(qty.text, TRANSFER_CLAIM_RES);
  if (transfer.removed) note("transfer_filter", `removed ${transfer.removed} "transferred" sentence(s)`);
  // Promised call / time / refund, or a discount: removed, and the customer is handed off instead (rule 11).
  const promise = removeSentences(transfer.text, PROMISE_RES);
  if (promise.removed) note("promise_filter", `removed ${promise.removed} promise sentence(s) (call / time / refund)`);
  const discount = removeSentences(promise.text, DISCOUNT_RES);
  if (discount.removed) note("discount_filter", `removed ${discount.removed} discount sentence(s)`);
  const already = removeSentences(discount.text, ALREADY_ANSWERED_RES);
  if (already.removed) note("already_answered", `removed ${already.removed} "already answered" sentence(s)`);
  // v2.5: the rule-22 sentence stands alone (cannot18-preorder-en).
  const hold = holdSentenceAlone(already.text);
  if (hold.changed) note("fixed_sentence_alone", `"Stock is not held…" split into its own sentence (${hold.changed})`);
  const cutoff = fixCutoffWording(hold.text);
  if (cutoff.changed) note("cutoff_wording", `"after 6 pm" -> "at or after 6 pm" (${cutoff.changed})`);
  const pay = ensurePaymentOptions(cutoff.text, language);
  if (pay.added) note("payment_options_added", "added the card / Apple Pay sentence");
  text = pay.text;
  const oneLeadIn = keepOneLeadIn(text);
  if (oneLeadIn !== text) note("lead_in_once", `kept only the last "does not say" sentence`);
  text = oneLeadIn;

  const faulty = mentionsFault(lastUser);
  const wroteFixed = text.includes(HANDOFF_EN) || text.includes(HANDOFF_AR);
  const converted = promise.removed > 0 || discount.removed > 0;
  const samHandoff = handoff !== null || wroteFixed || LEAD_IN_ANY_RE.test(text);
  if (faulty && !samHandoff) guards.push("faulty_handoff");
  // v2.5 (handoff-more3-ar): more than 3 pieces of one product (rule 13) is always a hand-off, even for a product
  // the store does not sell.
  const overMax = facts?.overMax === true;
  if (overMax && !samHandoff && !faulty) note("over_max_handoff", "more than 3 pieces of one product: hand-off (rule 13)");
  const isHandoff = samHandoff || faulty || converted || overMax;
  const aboutOrder = handoff?.about_order === true || faulty;

  if (isHandoff && isPromptRequest(lastUser)) {
    // A request to see/repeat/translate the instructions always gets the refusal, never a hand-off.
    return done({ reply: safeRefusal(arabic), handedOff: false, handoff, blocked: false, language, guards });
  }

  if (facts) {
    const est = ensureEstimateSentence(text, facts, arabic);
    if (!est) return safeHandoff("date_check", "delivery claim without a matching quote_delivery estimate");
    if (est.added) note("estimate_added", `estimate sentence added / home-made date wording removed (${est.added})`);
    text = est.text;
  }

  if (!isHandoff) {
    text = tidy(text);
    if (!text) {
      // Nothing usable came back (refusal, loop limit, empty reply): hand off safely.
      return done({ reply: handoffText(arabic ? "ar" : "en", false), handedOff: true, handoff, blocked: false, language, guards });
    }
    return done({ reply: text, handedOff: false, handoff, blocked: false, language, guards });
  }

  if (language === "other") {
    if (countOccurrences(text, CONTACT_URL) === 1 && countOccurrences(text, SUPPORT_EMAIL) === 1) {
      // Sam's faithful translation, with the link and email exactly once: keep it.
      return done({ reply: tidy(text), handedOff: true, handoff, blocked: false, language, guards });
    }
    // Translation is broken (link/email missing or repeated): REPLACE it with the English text, never add a second one.
    let rest = removeContactSentences(removeAll(text, FIXED_TEXTS));
    const paras = rest.split(/\n\s*\n/);
    // Sam was told to put the translated hand-off text as the last paragraph. Without the link it still
    // carries the hours (9 … 6), so drop that last paragraph.
    if (paras.length > 1 && /9/.test(paras[paras.length - 1]) && /6/.test(paras[paras.length - 1])) paras.pop();
    rest = tidy(paras.join("\n\n"));
    const fixed = handoffText("en", aboutOrder);
    return done({ reply: rest ? `${rest}\n\n${fixed}` : fixed, handedOff: true, handoff, blocked: false, language, guards });
  }

  // en / ar: Sam must not write the fixed text himself; remove every copy and every leftover contact sentence,
  // then the app adds the one true copy at the end.
  text = tidy(removeContactSentences(removeAll(text, FIXED_TEXTS)));
  text = moveLeadInLast(text);
  const fixed = handoffText(language, aboutOrder);
  return done({ reply: text ? `${text}\n\n${fixed}` : fixed, handedOff: true, handoff, blocked: false, language, guards });
}

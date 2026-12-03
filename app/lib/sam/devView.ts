// Developer view (decision 43): a live, local-only side panel showing what happens while Sam answers.
//
// The gate is read ONLY from the server's environment, never from the request:
//   on  = NODE_ENV === "development" AND SAM_DEV_VIEW === "1"   (Nourhan's computer, `npm run dev`)
//   off = anything else (production build, tests, the exam, any deploy). Then no step data is made or sent.
//
// Never shown, even here: the system prompt, the canary, the API key, raw message history, stock counts, or Sam's
// text from before a guard replaced it ("original: ..."). Tool results are summarised from an allow-list of fields.

import { CARD_MASK, CODE_MASK, maskSensitive } from "./mask.ts";
import type { HandoffLanguage } from "./handoff.ts";

/** Gate. Reads only the server's own env. Takes no request, so nothing a browser sends can turn it on. */
export function devViewEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV === "development" && env.SAM_DEV_VIEW === "1";
}

/** USD per million tokens (Sonnet 5.5). One constant: change it here only. */
export const PRICE_USD_PER_MTOK = { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 } as const;

export type TokenCounts = {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens: number;
  cache_read_input_tokens: number;
};

export function costUsd(u: TokenCounts): number {
  const p = PRICE_USD_PER_MTOK;
  const usd =
    (u.input_tokens * p.input +
      u.output_tokens * p.output +
      u.cache_creation_input_tokens * p.cacheWrite +
      u.cache_read_input_tokens * p.cacheRead) /
    1_000_000;
  return Math.round(usd * 1_000_000) / 1_000_000;
}

/** One step of a turn. `at` = ms since the turn started. */
export type DevStep =
  | { type: "received"; at: number; masks: string[]; language: HandoffLanguage }
  | { type: "model_start"; at: number; call: number }
  | ({ type: "model_end"; at: number; call: number; ms: number; stop_reason: string | null } & TokenCounts)
  | { type: "tool_start"; at: number; id: number; name: string; input: string }
  | { type: "tool_end"; at: number; id: number; name: string; ms: number; ok: boolean; summary: string }
  | { type: "checks"; at: number; passed: boolean; guards: { name: string; detail?: string }[] }
  | { type: "handoff"; at: number; handedOff: boolean; language: HandoffLanguage; aboutOrder: boolean }
  | ({ type: "totals"; at: number; api_calls: number; cost_usd: number; ms: number } & TokenCounts);

/** What the chat route adds around askSam's steps in the stream. */
export type DevStreamEvent =
  | DevStep
  | { type: "reply"; reply: string; handedOff: boolean; language: HandoffLanguage }
  | { type: "error"; code: string; message: string };

export type OnStep = (step: DevStep) => void;

/** Wraps a callback so a failing panel can never change or break Sam's turn. */
export function safeEmit(onStep?: OnStep): OnStep {
  if (!onStep) return () => {};
  return (step) => {
    try {
      onStep(step);
    } catch {
      // The developer view is best effort; the reply never depends on it.
    }
  };
}

function cut(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function countOf(text: string, part: string): number {
  return text.split(part).length - 1;
}

/** Which masks the masking step applied to this text ("card number hidden", "code hidden"). */
export function masksFired(raw: string): string[] {
  const masked = maskSensitive(raw);
  const out: string[] = [];
  if (countOf(masked, CARD_MASK) > countOf(raw, CARD_MASK)) out.push("card number hidden");
  if (countOf(masked, CODE_MASK) > countOf(raw, CODE_MASK)) out.push("code hidden");
  return out;
}

/** Tool input as short JSON (already masked: it comes from the model, which only saw masked text). */
export function toolInputText(input: unknown): string {
  let s: string;
  try {
    s = JSON.stringify(input) ?? "null";
  } catch {
    s = "(not JSON)";
  }
  return cut(maskSensitive(s), 400);
}

const yesNo = (b: unknown) => (b === true ? "yes" : b === false ? "no" : "?");
const aed = (n: unknown) => (typeof n === "number" ? `${n.toLocaleString("en-US")} AED` : "?");
const str = (v: unknown, max = 80) => (typeof v === "string" ? cut(v, max) : "?");

/**
 * Short summary of a tool result, built from an ALLOW-LIST of fields per tool. Any other field (for example a stock
 * count, if a tool ever returned one) is never shown.
 */
export function summarizeToolResult(name: string, result: unknown): string {
  if (name === "hand_off") return "hand-off noted";
  try {
    if (name === "search_store_docs") {
      const text = typeof result === "string" ? result : "";
      if (/^(No store doc matches|Unknown topic|Empty query)/.test(text)) return "no matching section";
      const sections = text.split("\n\n---\n\n").filter((s) => s.trim());
      const headings = sections
        .map((s) => s.split("\n").find((l) => /^#+\s/.test(l))?.replace(/^#+\s*/, "") ?? "")
        .filter(Boolean)
        .map((h) => cut(h, 40));
      return cut(`${sections.length} section(s)${headings.length ? `: ${headings.join(" · ")}` : ""}`, 240);
    }
    const o = (typeof result === "string" ? JSON.parse(result) : result) as Record<string, unknown>;
    if (name === "check_products") {
      const products = Array.isArray(o?.products) ? (o.products as Record<string, unknown>[]) : [];
      const parts = products.map((p) => {
        if (p.status === "not_sold") return `"${str(p.asked, 40)}": not sold`;
        if (p.status === "blocked") return `${str(p.name, 40)}: blocked (${str(p.block_reason, 60)})`;
        return (
          `${str(p.name, 40)}: ${aed(p.price_aed)}, in stock ${yesNo(p.in_stock)}, ` +
          `asked ${typeof p.quantity === "number" ? p.quantity : "?"}, can supply ${yesNo(p.can_supply)}`
        );
      });
      return cut(parts.join(" | ") || "no products", 300);
    }
    if (name === "quote_delivery") {
      if (o?.blocked === true) {
        const reasons = Array.isArray(o.block_reasons) ? o.block_reasons.map((r) => str(r, 60)).join("; ") : "";
        return cut(`blocked${reasons ? `: ${reasons}` : ""}`, 300);
      }
      const parts: string[] = [];
      if (typeof o.emirate === "string") parts.push(o.emirate);
      if (o.subtotal_aed !== undefined) parts.push(`subtotal ${aed(o.subtotal_aed)}`);
      if (o.delivery_fee_aed !== undefined) parts.push(`fee ${aed(o.delivery_fee_aed)}`);
      if (o.total_aed !== undefined) parts.push(`total ${aed(o.total_aed)}`);
      if (o.free_delivery !== undefined) parts.push(`free delivery ${yesNo(o.free_delivery)}`);
      if (o.cash_on_delivery_allowed !== undefined) {
        parts.push(`COD ${o.cash_on_delivery_allowed === null ? "depends" : yesNo(o.cash_on_delivery_allowed)}`);
      }
      const est = o.estimated_delivery as { from?: unknown; to?: unknown } | undefined;
      if (est && typeof est.from === "string") parts.push(`estimate ${est.from}${typeof est.to === "string" ? ` – ${est.to}` : ""}`);
      return cut(parts.join(", ") || "quote (no date or total)", 300);
    }
    if (name === "days_since_delivery") {
      if (o?.blocked === true) return `blocked: ${str(o.block_reason, 80)}`;
      const days = typeof o.days_since_delivery === "number" ? o.days_since_delivery : "?";
      return `${days} day(s) since delivery, within 14 days ${yesNo(o.within_14_days)}`;
    }
  } catch {
    return "(result not readable)";
  }
  return "(result hidden)";
}

/**
 * Guard names for the panel, each with a short reason. Never Sam's pre-guard text ("original: ..."), and for a leak
 * block only "leak check replaced the reply" (the reason could quote the prompt).
 */
export function guardSteps(guards: string[], details: string[] = []): { name: string; detail?: string }[] {
  return guards.map((name) => {
    if (name === "leak_block") return { name, detail: "leak check replaced the reply" };
    const d = details.find((x) => x.startsWith(`${name}: `) && !x.startsWith("original:"));
    const reason = d?.slice(name.length + 2).trim();
    return reason ? { name, detail: cut(reason, 160) } : { name };
  });
}

/** Message shape the tracer needs from the SDK (kept small so tests can fake it). */
export type TracedMessage = {
  stop_reason?: string | null;
  usage?: { [K in keyof TokenCounts]?: number | null } | null;
  content: { type: string }[];
};

/**
 * Times model calls and tool calls of one turn and emits steps in order. The SDK tool runner runs the tools between
 * two model calls, so the next "model_start" is emitted when the last tool of the previous reply has finished.
 */
export class DevTracer {
  private readonly t0 = Date.now();
  private call = 0;
  private callStart = 0;
  private started = false;
  private pendingTools = 0;
  private expectNext = false;
  private toolId = 0;

  /** `enabled` false (every normal call and the exam): the tracer does nothing at all. */
  private readonly emit: OnStep;
  private readonly maxCalls: number;
  private readonly enabled: boolean;

  constructor(emit: OnStep, maxCalls: number, enabled = true) {
    this.emit = emit;
    this.maxCalls = maxCalls;
    this.enabled = enabled;
  }

  elapsed(): number {
    return Date.now() - this.t0;
  }

  modelStart(): void {
    if (!this.enabled || this.started) return;
    this.started = true;
    this.expectNext = false;
    this.call++;
    this.callStart = Date.now();
    this.emit({ type: "model_start", at: this.elapsed(), call: this.call });
  }

  messageDone(m: TracedMessage): void {
    if (!this.enabled) return;
    if (!this.started) this.modelStart(); // a tool the wrappers did not see (should not happen)
    this.started = false;
    const u = m.usage ?? {};
    this.emit({
      type: "model_end",
      at: this.elapsed(),
      call: this.call,
      ms: Date.now() - this.callStart,
      stop_reason: m.stop_reason ?? null,
      input_tokens: u.input_tokens ?? 0,
      output_tokens: u.output_tokens ?? 0,
      cache_creation_input_tokens: u.cache_creation_input_tokens ?? 0,
      cache_read_input_tokens: u.cache_read_input_tokens ?? 0,
    });
    this.pendingTools = m.content.filter((b) => b.type === "tool_use").length;
    this.expectNext = m.stop_reason === "tool_use" && this.pendingTools > 0 && this.call < this.maxCalls;
  }

  /** Wraps one tool run: emits start/end with timing. Returns (or throws) exactly what `fn` does. */
  async tool<T>(name: string, input: unknown, fn: () => T | Promise<T>): Promise<T> {
    if (!this.enabled) return fn();
    const id = ++this.toolId;
    const start = Date.now();
    this.emit({ type: "tool_start", at: this.elapsed(), id, name, input: toolInputText(input) });
    let ok = false;
    let summary = "error (turn will hand off)";
    try {
      const out = await fn();
      ok = true;
      summary = summarizeToolResult(name, out);
      return out;
    } finally {
      this.emit({ type: "tool_end", at: this.elapsed(), id, name, ms: Date.now() - start, ok, summary });
      this.pendingTools = Math.max(0, this.pendingTools - 1);
      if (this.pendingTools === 0 && this.expectNext) this.modelStart();
    }
  }
}

"use client";

// Developer view (decision 43). Rendered ONLY when the server says the gate is on (dev mode + SAM_DEV_VIEW=1).
// Shows the steps the server streamed for the latest message, as a plain-English timeline (story first, tech second).
// It never receives the prompt, keys or history, and it adds no data of its own: every line comes from a DevStep.

import { useEffect, useRef } from "react";
import type { DevStep } from "@/lib/sam/devView.ts";

export type DevTurn = { question: string; steps: DevStep[]; done: boolean; error?: string };

type Step<T extends DevStep["type"]> = Extract<DevStep, { type: T }>;

/** One card in the timeline. A model call and a tool call each join their start and end steps. */
type Card =
  | { kind: "received"; key: string; step: Step<"received"> }
  | { kind: "model"; key: string; start: Step<"model_start">; end?: Step<"model_end"> }
  | { kind: "tool"; key: string; start: Step<"tool_start">; end?: Step<"tool_end"> }
  | { kind: "checks"; key: string; step: Step<"checks"> }
  | { kind: "handoff"; key: string; step: Step<"handoff"> }
  | { kind: "totals"; key: string; step: Step<"totals"> };

function toCards(steps: DevStep[]): Card[] {
  const cards: Card[] = [];
  const models = new Map<number, Extract<Card, { kind: "model" }>>();
  const tools = new Map<number, Extract<Card, { kind: "tool" }>>();
  steps.forEach((s, i) => {
    switch (s.type) {
      case "received":
        cards.push({ kind: "received", key: `r${i}`, step: s });
        break;
      case "model_start": {
        const c = { kind: "model" as const, key: `m${s.call}`, start: s };
        models.set(s.call, c);
        cards.push(c);
        break;
      }
      case "model_end": {
        const c = models.get(s.call);
        if (c) c.end = s;
        else cards.push({ kind: "model", key: `m${s.call}`, start: { type: "model_start", at: s.at - s.ms, call: s.call }, end: s });
        break;
      }
      case "tool_start": {
        const c = { kind: "tool" as const, key: `t${s.id}`, start: s };
        tools.set(s.id, c);
        cards.push(c);
        break;
      }
      case "tool_end": {
        const c = tools.get(s.id);
        if (c) c.end = s;
        else cards.push({ kind: "tool", key: `t${s.id}`, start: { type: "tool_start", at: s.at - s.ms, id: s.id, name: s.name, input: "" }, end: s });
        break;
      }
      case "checks":
        cards.push({ kind: "checks", key: `c${i}`, step: s });
        break;
      case "handoff":
        cards.push({ kind: "handoff", key: `h${i}`, step: s });
        break;
      case "totals":
        cards.push({ kind: "totals", key: `s${i}`, step: s });
        break;
    }
  });
  return cards;
}

// ---------- Words ----------

const TOOL_TITLE: Record<string, { icon: string; title: string }> = {
  check_products: { icon: "📦", title: "Checking the shelves" },
  quote_delivery: { icon: "🚚", title: "Working out delivery" },
  search_store_docs: { icon: "📚", title: "Reading the store rules" },
  days_since_delivery: { icon: "📅", title: "Counting days since delivery" },
  hand_off: { icon: "🙋", title: "Calling a human" },
};

const GUARD_LABEL: Record<string, string> = {
  quantity_filter: "hid a stock number",
  aed_check: "price check",
  date_check: "date check",
  tool_error: "a tool failed, so handed off",
  leak_block: "blocked a leak",
  promise_filter: "removed a promise",
  discount_filter: "removed a discount offer",
  stock_filter: "removed pressure selling",
  transfer_filter: "removed a “transferring you” line",
  estimate_added: "added the estimate sentence",
  payment_options_added: "added payment options",
  meta_filter: "removed Sam's notes",
  cutoff_wording: "fixed 6 pm wording",
  lead_in_once: "kept one “store does not say” line",
  already_answered: "removed an “as I said above” line",
  faulty_handoff: "faulty item, sent to the team",
};

const LANGUAGE: Record<string, string> = { en: "English", ar: "Arabic", other: "another language" };

const fmtMs = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`);
const n = (x: number) => x.toLocaleString("en-US");

function fmtCents(usd: number): string {
  const cents = usd * 100;
  if (cents < 0.1) return "< 0.1 cents";
  if (cents >= 100) return `$${usd.toFixed(2)}`;
  return `≈ ${cents.toFixed(1)} cents`;
}

/** Pretty JSON when the (possibly cut) input still parses, else the text as it came. */
function prettyInput(input: string): string {
  try {
    return JSON.stringify(JSON.parse(input), null, 2);
  } catch {
    return input;
  }
}

// ---------- Look ----------

type Tone = "start" | "thinking" | "tool" | "toolFail" | "safe" | "safeFired" | "result" | "handed";

const TONE: Record<Tone, { dot: string; line: string; card: string; title: string }> = {
  start: { dot: "bg-slate-300", line: "bg-slate-500", card: "border-slate-700 bg-slate-900/70", title: "text-slate-100" },
  thinking: { dot: "bg-sky-400", line: "bg-sky-500/80", card: "border-sky-500/30 bg-sky-500/[0.07]", title: "text-sky-100" },
  tool: { dot: "bg-amber-400", line: "bg-amber-500/80", card: "border-amber-500/30 bg-amber-500/[0.07]", title: "text-amber-100" },
  toolFail: { dot: "bg-rose-400", line: "bg-rose-500/80", card: "border-rose-500/40 bg-rose-500/[0.08]", title: "text-rose-100" },
  safe: { dot: "bg-emerald-400", line: "bg-emerald-500/80", card: "border-emerald-500/30 bg-emerald-500/[0.07]", title: "text-emerald-100" },
  safeFired: { dot: "bg-orange-400", line: "bg-orange-500/80", card: "border-orange-500/35 bg-orange-500/[0.08]", title: "text-orange-100" },
  result: { dot: "bg-violet-400", line: "bg-violet-500/80", card: "border-violet-500/30 bg-violet-500/[0.08]", title: "text-violet-100" },
  handed: { dot: "bg-fuchsia-400", line: "bg-fuchsia-500/80", card: "border-fuchsia-500/35 bg-fuchsia-500/[0.08]", title: "text-fuchsia-100" },
};

const LEGEND: { label: string; dot: string }[] = [
  { label: "Thinking", dot: TONE.thinking.dot },
  { label: "Tools", dot: TONE.tool.dot },
  { label: "Safety", dot: TONE.safe.dot },
  { label: "Result", dot: TONE.result.dot },
];

function ThinkingDots() {
  return (
    <span aria-hidden="true" className="ms-1 inline-flex items-center gap-[3px] align-middle text-sky-300">
      <span className="dev-think-dot" />
      <span className="dev-think-dot" />
      <span className="dev-think-dot" />
    </span>
  );
}

/** One timeline row: coloured dot + connecting line on the left, the card on the right. */
function Row({
  tone,
  running = false,
  last = false,
  at,
  children,
}: {
  tone: Tone;
  running?: boolean;
  last?: boolean;
  at: number;
  children: React.ReactNode;
}) {
  const t = TONE[tone];
  return (
    <li className="dev-slide-in relative ps-7">
      {!last && <span aria-hidden="true" className={`absolute start-[8px] top-5 -bottom-[22px] w-[2px] rounded-full ${t.line}`} />}
      <span aria-hidden="true" className="absolute start-[3px] top-[13px] flex h-3 w-3">
        {running && <span className={`absolute inset-0 rounded-full opacity-70 motion-safe:animate-ping ${t.dot}`} />}
        <span className={`relative h-3 w-3 rounded-full ring-4 ring-slate-950 ${t.dot}`} />
      </span>
      <div className={`rounded-xl border px-3 py-2.5 ${t.card}`}>
        <div className="flex items-start justify-between gap-2">
          <div className={`min-w-0 text-[13.5px] font-semibold leading-snug ${t.title}`}>{children}</div>
          <span className="shrink-0 pt-0.5 font-mono text-[10.5px] tabular-nums text-slate-500">+{fmtMs(at)}</span>
        </div>
      </div>
    </li>
  );
}

/** The small technical line under a title. */
function Tech({ children }: { children: React.ReactNode }) {
  return <p className="mt-1 break-words font-mono text-[11px] font-normal leading-relaxed text-slate-400">{children}</p>;
}

function CardView({ card, last, running }: { card: Card; last: boolean; running: boolean }) {
  switch (card.kind) {
    case "received": {
      const s = card.step;
      return (
        <Row tone="start" last={last} at={s.at}>
          <span aria-hidden="true">📨 </span>Message received
          <Tech>
            card numbers hidden: {s.masks.length ? s.masks.join(", ") : "none"} · language: {LANGUAGE[s.language] ?? s.language}
          </Tech>
        </Row>
      );
    }
    case "model": {
      const e = card.end;
      const live = !e && running;
      return (
        <Row tone="thinking" running={live} last={last} at={card.start.at}>
          <span aria-hidden="true">🧠 </span>
          {e ? "Sam decided what to do" : live ? "Sam is thinking" : "Sam was thinking"}
          {live && <ThinkingDots />}
          {e ? (
            <Tech>
              call {e.call} · {fmtMs(e.ms)} · in {n(e.input_tokens)} / out {n(e.output_tokens)}
              {e.cache_read_input_tokens || e.cache_creation_input_tokens
                ? ` · cache read ${n(e.cache_read_input_tokens)} / write ${n(e.cache_creation_input_tokens)}`
                : ""}
              {e.stop_reason ? ` · ${e.stop_reason === "tool_use" ? "wants a tool" : e.stop_reason === "end_turn" ? "wrote the reply" : e.stop_reason}` : ""}
            </Tech>
          ) : (
            <Tech>call {card.start.call} · waiting for the model…</Tech>
          )}
        </Row>
      );
    }
    case "tool": {
      const { start, end } = card;
      const live = !end && running;
      const meta = TOOL_TITLE[start.name] ?? { icon: "🔧", title: `Using a tool: ${start.name}` };
      const failed = end ? !end.ok : false;
      return (
        <Row tone={failed ? "toolFail" : "tool"} running={live} last={last} at={start.at}>
          <span aria-hidden="true">{meta.icon} </span>
          {meta.title}
          {live && "…"}
          {failed && <span className="ms-1 font-normal text-rose-300">(didn&apos;t work)</span>}
          <Tech>
            <span className="text-slate-500">{start.name}</span>
            {end ? ` · ${fmtMs(end.ms)} · ${end.summary}` : " · running…"}
          </Tech>
          {start.input && (
            <details className="group mt-1.5">
              <summary className="inline-flex cursor-pointer select-none list-none items-center gap-1 rounded px-1 text-[11px] font-normal text-slate-500 hover:text-slate-300 focus-visible:outline focus-visible:outline-1 focus-visible:outline-slate-400 [&::-webkit-details-marker]:hidden">
                <span aria-hidden="true" className="inline-block transition-transform group-open:rotate-90 motion-reduce:transition-none">
                  ▸
                </span>
                details
              </summary>
              <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-black/40 p-2 font-mono text-[10.5px] font-normal leading-relaxed text-slate-300">
                {prettyInput(start.input)}
              </pre>
            </details>
          )}
        </Row>
      );
    }
    case "checks": {
      const s = card.step;
      return (
        <Row tone={s.passed ? "safe" : "safeFired"} last={last} at={s.at}>
          <span aria-hidden="true">🛡️ </span>Safety checks
          {s.passed ? (
            <p className="mt-1 text-[12.5px] font-medium text-emerald-300">All passed ✅</p>
          ) : (
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {s.guards.map((g, i) => (
                <li
                  key={i}
                  title={g.detail ? `${g.name}: ${g.detail}` : g.name}
                  className="rounded-full border border-orange-400/40 bg-orange-400/10 px-2 py-0.5 text-[11.5px] font-medium text-orange-100"
                >
                  {GUARD_LABEL[g.name] ?? g.name}
                </li>
              ))}
            </ul>
          )}
          {!s.passed && (
            <Tech>
              {s.guards.map((g, i) => (
                <span key={i} className="block">
                  {g.name}
                  {g.detail ? `: ${g.detail}` : ""}
                </span>
              ))}
            </Tech>
          )}
        </Row>
      );
    }
    case "handoff": {
      const s = card.step;
      return (
        <Row tone={s.handedOff ? "handed" : "result"} last={last} at={s.at}>
          {s.handedOff ? (
            <>
              <span aria-hidden="true">🙋 </span>Handed to the team
            </>
          ) : (
            <>
              <span aria-hidden="true">✅ </span>Sam answered himself
            </>
          )}
          <Tech>
            reply language: {LANGUAGE[s.language] ?? s.language}
            {s.handedOff && s.aboutOrder ? " · about an order" : ""}
          </Tech>
        </Row>
      );
    }
    case "totals": {
      const s = card.step;
      const tokens = s.input_tokens + s.output_tokens + s.cache_creation_input_tokens + s.cache_read_input_tokens;
      const stats: { label: string; value: string }[] = [
        { label: "API calls", value: String(s.api_calls) },
        { label: "Time", value: fmtMs(s.ms) },
        { label: "Tokens", value: n(tokens) },
      ];
      return (
        <Row tone="result" last={last} at={s.at}>
          <span aria-hidden="true">🧾 </span>This answer cost
          <p className="mt-1 font-display text-[28px] font-bold leading-none tracking-tight text-white">{fmtCents(s.cost_usd)}</p>
          <dl className="mt-3 grid grid-cols-3 gap-1.5">
            {stats.map((x) => (
              <div key={x.label} className="rounded-lg bg-black/30 px-2 py-1.5">
                <dt className="text-[10.5px] font-medium uppercase tracking-wider text-slate-400">{x.label}</dt>
                <dd className="text-[16px] font-bold tabular-nums text-slate-50">{x.value}</dd>
              </div>
            ))}
          </dl>
          <Tech>
            ${s.cost_usd.toFixed(4)} · in {n(s.input_tokens)} / out {n(s.output_tokens)} / cache write{" "}
            {n(s.cache_creation_input_tokens)} / cache read {n(s.cache_read_input_tokens)}
          </Tech>
        </Row>
      );
    }
  }
}

export default function DevPanel({ turn }: { turn: DevTurn | null }) {
  const cards = turn ? toCards(turn.steps) : [];
  const running = !!turn && !turn.done;
  const endRef = useRef<HTMLDivElement>(null);

  // Follow the newest card while a turn is running.
  const count = turn?.steps.length ?? 0;
  useEffect(() => {
    if (!count) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    endRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "end" });
  }, [count, turn?.done]);

  return (
    <section
      aria-label="Developer view (local only)"
      className="flex h-full min-h-[420px] flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-950 text-slate-200 shadow-lg"
    >
      <header className="border-b border-slate-800 px-4 pb-3 pt-3.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-[15px] font-semibold text-white">
            <span aria-hidden="true">🔍 </span>Behind the scenes
          </h2>
          <span className="flex items-center gap-2">
            {running && (
              <span className="flex items-center gap-1.5 text-[11px] font-medium text-sky-300" role="status">
                <span aria-hidden="true" className="relative flex h-2 w-2">
                  <span className="absolute inset-0 rounded-full bg-sky-400 opacity-75 motion-safe:animate-ping" />
                  <span className="relative h-2 w-2 rounded-full bg-sky-400" />
                </span>
                working
              </span>
            )}
            <span className="rounded bg-rose-900/70 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-rose-100">
              Local only
            </span>
          </span>
        </div>
        <p className="mt-0.5 text-[12px] text-slate-400">What Sam does behind the scenes — local only</p>
        <ul aria-label="Colour key" className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-400">
          {LEGEND.map((l) => (
            <li key={l.label} className="flex items-center gap-1.5">
              <span aria-hidden="true" className={`h-2 w-2 rounded-full ${l.dot}`} />
              {l.label}
            </li>
          ))}
        </ul>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3" aria-live="polite">
        {!turn ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center">
            <p aria-hidden="true" className="text-3xl">
              👀
            </p>
            <p className="mt-2 text-[14px] font-semibold text-slate-200">Nothing to watch yet.</p>
            <p className="mt-1 text-[12.5px] text-slate-400">Ask Sam something to watch him work.</p>
          </div>
        ) : (
          <>
            <p className="mb-3 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-[12.5px] text-slate-300">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">Customer asked</span>
              <span dir="auto" className="mt-0.5 line-clamp-3 block text-slate-100">
                {turn.question}
              </span>
            </p>
            <ol className="space-y-3">
              {cards.map((c, i) => (
                <CardView key={c.key} card={c} last={i === cards.length - 1 && !running} running={running} />
              ))}
              {running && cards.length === 0 && (
                <li className="dev-slide-in ps-7 text-[12.5px] text-slate-400">
                  Starting
                  <ThinkingDots />
                </li>
              )}
            </ol>
            {turn.error && (
              <p className="dev-slide-in mt-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200">
                <span aria-hidden="true">⚠️ </span>Something went wrong
                <span className="mt-0.5 block font-mono text-[11px] text-rose-300/80">{turn.error}</span>
              </p>
            )}
            <div ref={endRef} />
          </>
        )}
      </div>
    </section>
  );
}

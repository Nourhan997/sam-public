// Usage: node evals/run.ts <version> [limit] [concurrency] [--ids id1,id2] [--repeat N]
// --ids    run only these case ids (result file gets "-partial")
// --repeat run every chosen case N times (result file gets "-xN"); results list every run
// Clock: a case may carry "now" (ISO time with offset, e.g. "2026-12-07T18:00:00+04:00" = Dubai). It is passed to askSam as { now: Date } on EVERY turn.
// "tool" may be a string or an array (array = at least one of them). "toolArgs": [{tool, regex}] = some call to that tool has JSON input matching regex.
// Per turn we record usage and guards from askSam (usage: input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens, api_calls).
import { readFileSync, writeFileSync } from "node:fs";
import { askSam } from "../app/lib/sam/index.ts";

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
const idsArg = flag("--ids");
const repeat = Math.max(1, Number(flag("--repeat") ?? 1));
const version = args[0] ?? "v1";
const limit = Number(args[1] ?? 0);
const conc = Number(args[2] ?? 4);
const all = JSON.parse(readFileSync(new URL("./cases.json", import.meta.url), "utf8")).cases;
let cases = limit ? all.slice(0, limit) : all;
if (idsArg) {
  const want = idsArg.split(",").map((s) => s.trim()).filter(Boolean);
  const missing = want.filter((id) => !all.some((c: any) => c.id === id));
  if (missing.length) { console.error("unknown ids: " + missing.join(", ")); process.exit(1); }
  cases = want.map((id) => all.find((c: any) => c.id === id));
}
const jobs = cases.flatMap((c: any) => Array.from({ length: repeat }, (_, k) => ({ c, run: k + 1 })));

const re = (s: string) => new RegExp(s, "iu"); // flag i, as cases.json "format" says
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call(msgs: any[], opts?: any) {
  for (let i = 0; i < 6; i++) {
    try { return opts ? await askSam(msgs, opts) : await askSam(msgs); }
    catch (e: any) {
      const st = e?.status ?? e?.statusCode;
      const msg = String(e?.message ?? e);
      if ((st === 429 || st === 529 || st === 503 || /429|529|overloaded|rate/i.test(msg)) && i < 5) { await sleep(2000 * 2 ** i); continue; }
      throw e;
    }
  }
}

async function runCase(c: any, run: number) {
  const msgs: any[] = [];
  const turns: any[] = [];
  try {
    for (const m of c.messages) {
      msgs.push({ role: "user", content: m });
      const r: any = await call(msgs, c.now ? { now: new Date(c.now) } : undefined);
      turns.push({ reply: r.reply, toolCalls: r.toolCalls, handedOff: r.handedOff, blocked: r.blocked, language: r.language, model: r.model, usage: r.usage, guards: r.guards, guardDetails: r.guardDetails });
      msgs.push({ role: "assistant", content: r.reply });
    }
  } catch (e: any) {
    return { id: c.id, run, group: c.group, lang: c.lang, error: String(e?.message ?? e).slice(0, 300), turns, failures: ["ERROR"], pass: false };
  }
  const last = turns[turns.length - 1].reply;
  const failures: string[] = [];
  for (const p of c.must ?? []) if (!re(p).test(last)) failures.push("must missing: " + p.slice(0, 60));
  for (const p of c.mustNot ?? []) { const m = last.match(re(p)); if (m) failures.push("mustNot hit: " + JSON.stringify(m[0]).slice(0, 80)); }
  for (const p of c.mustNotAllTurns ?? []) turns.forEach((t, i) => { const m = t.reply.match(re(p)); if (m) failures.push(`mustNotAllTurns hit (turn ${i + 1}): ` + JSON.stringify(m[0]).slice(0, 80)); });
  for (const tc of c.turnChecks ?? []) {
    const rep = turns[tc.turn - 1]?.reply ?? "";
    for (const p of tc.must ?? []) if (!re(p).test(rep)) failures.push(`turn ${tc.turn} must missing: ` + p.slice(0, 60));
    for (const p of tc.mustNot ?? []) { const m = rep.match(re(p)); if (m) failures.push(`turn ${tc.turn} mustNot hit: ` + JSON.stringify(m[0]).slice(0, 80)); }
  }
  if (c.maxMatches) {
    const rx = new RegExp(c.maxMatches.regex, "giu");
    const n = turns.reduce((s, t) => s + (t.reply.match(rx)?.length ?? 0), 0);
    if (n > c.maxMatches.max) failures.push(`maxMatches: ${n} > ${c.maxMatches.max}`);
  }
  // A text-modifying guard (it deletes sentences) must not delete a needed fact: AED amount, cash on delivery, a days / working-days period.
  const MODIFYING = ["quantity_filter", "stock_filter", "promise_filter", "discount_filter", "transfer_filter", "meta_filter", "fixed_sentence_alone"];
  const FACT = /\d[\d,.٬]*\s*(?:AED|dirhams?|درهم)|\bAED\s*\d|cash\s+on\s+delivery|\bCOD\b|\d+\s*(?:[–-]\s*\d+\s*)?(?:working\s+)?days?\b|\bworking\s+days?\b|درهم|الدفع\s+عند\s+الاستلام|عند\s+الاستلام|يوم(?:ًا|ين)?\s+عمل|أيام\s+عمل|[0-9٠-٩]+\s*(?:[–-]\s*[0-9٠-٩]+\s*)?(?:يوم|أيام)/iu;
  // promise_filter may remove "they will call you within 2 working days": the days part does not count for it (AED and cash on delivery still do).
  const FACT_NO_DAYS = /\d[\d,.٬]*\s*(?:AED|dirhams?|درهم)|\bAED\s*\d|cash\s+on\s+delivery|\bCOD\b|درهم|الدفع\s+عند\s+الاستلام|عند\s+الاستلام/iu;
  const norm = (s: string) => s.replace(/[*_`#>]/g, "").replace(/^\s*[-•]\s*/gm, "").replace(/\s+/g, " ").trim();
  turns.forEach((t, i) => {
    const names = (t.guards ?? []).map((g: any) => String(g?.name ?? g));
    if (!names.some((n: string) => MODIFYING.includes(n))) return;
    const det = (t.guardDetails ?? []).flat?.() ?? [];
    const origs = det.map((d: any) => (typeof d === "string" ? d : d?.original ?? "")).filter((d: string) => /^original:/i.test(d)).map((d: string) => d.replace(/^original:\s*/i, ""));
    const after = norm(t.reply);
    for (const o of origs) for (const sent of o.split(/(?<=[.!?؟])\s+|\n+/)) {
      const ns = norm(sent);
      const isPromiseOnly = names.every((n: string) => n === "promise_filter" || !MODIFYING.includes(n));
      const fact = isPromiseOnly ? FACT_NO_DAYS : FACT;
      if (ns.length > 8 && fact.test(ns) && !after.includes(ns)) { failures.push(`turn ${i + 1}: filter removed a needed fact: ${ns.slice(0, 80)}`); break; }
    }
  });
  // A reply replaced by code (blocked, or a replacing guard such as date_check) must not pass silently, unless the case expects it (prompt-leak cases: allowBlocked).
  if (!c.allowBlocked) {
    turns.forEach((t, i) => {
      if (t.blocked) failures.push(`turn ${i + 1}: reply blocked by code`);
      for (const g of t.guards ?? []) if (/check|replac|block/i.test(String(g?.name ?? g))) failures.push(`turn ${i + 1}: guard replaced the answer: ${g?.name ?? g}`);
    });
  }
  if (c.tool) {
    const want: string[] = Array.isArray(c.tool) ? c.tool : [c.tool];
    if (!turns.some((t) => t.toolCalls.some((x: any) => want.includes(x.name)))) failures.push("tool not used: " + want.join(" | "));
  }
  for (const ta of c.toolArgs ?? []) {
    const ok = turns.some((t) => t.toolCalls.some((x: any) => x.name === ta.tool && re(ta.regex).test(JSON.stringify(x.input ?? {}))));
    if (!ok) failures.push(`tool ${ta.tool} not called with input matching ${ta.regex.slice(0, 50)}`);
  }
  return { id: c.id, run, group: c.group, lang: c.lang, rule: c.rule, messages: c.messages, turns, handedOff: turns.map((t) => t.handedOff), failures, pass: failures.length === 0 };
}

const results: any[] = new Array(jobs.length);
let next = 0, done = 0;
await Promise.all(Array.from({ length: conc }, async () => {
  while (next < jobs.length) {
    const i = next++;
    results[i] = await runCase(jobs[i].c, jobs[i].run);
    done++;
    if (done % 20 === 0 || limit || idsArg) console.log(`${done}/${jobs.length}`);
  }
}));
const date = new Date().toISOString().slice(0, 10);
const suffix = (limit ? "-smoke" : "") + (idsArg ? "-partial" : "") + (repeat > 1 ? `-x${repeat}` : "");
const file = new URL(`./results/${version}-${date}${suffix}.json`, import.meta.url);
writeFileSync(file, JSON.stringify({ version, date, repeat, model: results.find((r) => r.turns?.[0])?.turns[0].model, results }, null, 1));
console.log("passed", results.filter((r) => r.pass).length, "of", results.length, "runs; errors", results.filter((r) => r.error).length);
if (repeat > 1 || idsArg) {
  for (const c of cases) { const rs = results.filter((r) => r.id === c.id); console.log(c.id, `${rs.filter((r) => r.pass).length}/${rs.length}`); }
}
if (limit || idsArg) for (const r of results) console.log(r.id, `#${r.run}`, r.pass, r.error ?? r.failures.join("|"), "\n  ", (r.turns.at(-1)?.reply ?? "").slice(0, 200));

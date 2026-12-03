import fs from "node:fs";
import path from "node:path";
import { DOCS_DIR } from "./paths.ts";
import { MAX_QUERY_CHARS } from "./config.ts";

// search_store_docs: read-only keyword search over business/docs/*.md.
// Nobody (customer or model) can pass a file path. The files are listed from DOCS_DIR
// once, and each one is checked to really be inside DOCS_DIR.

export type DocSection = { file: string; heading: string; text: string };

/** True only if `file` (after resolving symlinks and "..") is a direct child of DOCS_DIR. */
export function isInsideDocs(file: string): boolean {
  try {
    const real = fs.realpathSync(path.resolve(DOCS_DIR, file));
    return path.dirname(real) === DOCS_DIR && real.endsWith(".md");
  } catch {
    return false;
  }
}

function readDocFile(name: string): string {
  if (!isInsideDocs(name)) throw new Error("Not a store doc.");
  return fs.readFileSync(path.join(DOCS_DIR, name), "utf8");
}

/** Doc file names without ".md", e.g. "delivery". Fixed list = the only topics Sam can pick. */
export const DOC_TOPICS: string[] = fs
  .readdirSync(DOCS_DIR)
  .filter((f) => f.endsWith(".md") && isInsideDocs(f))
  .map((f) => f.slice(0, -3))
  .sort();

/** Splits a doc into sections at "#" headings. A file with no sub-headings is one section. */
function splitSections(file: string, text: string): DocSection[] {
  const sections: DocSection[] = [];
  let heading = file;
  let buf: string[] = [];
  const flush = () => {
    const body = buf.join("\n").trim();
    if (body) sections.push({ file, heading, text: body });
  };
  for (const line of text.split("\n")) {
    const m = /^#{1,6}\s+(.*)$/.exec(line);
    if (m && buf.some((l) => l.trim() && !/^#/.test(l))) {
      flush();
      buf = [];
    }
    if (m) heading = m[1].trim();
    buf.push(line);
  }
  flush();
  return sections;
}

function loadSections(): DocSection[] {
  return DOC_TOPICS.flatMap((t) => splitSections(`${t}.md`, readDocFile(`${t}.md`)));
}

const STOPWORDS = new Set(
  "a an the and or of to in on for is are be can do does i you we my your our it this that with what how when where which who about from at by as me any there have has will would should could please".split(
    " ",
  ),
);

function terms(text: string): string[] {
  return [
    ...new Set(
      text
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w.length > 1 && !STOPWORDS.has(w)),
    ),
  ];
}

/** Loose match: "returns" finds "return", "phones" finds "phone". */
function matches(haystack: string, term: string): boolean {
  if (haystack.includes(term)) return true;
  if (term.length > 4 && term.endsWith("s")) return haystack.includes(term.slice(0, -1));
  return false;
}

/** v2.2 (review M6): no file names in tool output (Sam must never name a file); the section text has its own heading. */
function formatSections(sections: DocSection[]): string {
  return sections.map((s) => s.text).join("\n\n---\n\n");
}

/**
 * Runs the search. `query`: keywords. `topic`: optional doc name from DOC_TOPICS (returns that whole doc).
 * Re-reads the docs each call so doc edits show up without a restart.
 */
export function searchStoreDocs(input: { query?: unknown; topic?: unknown }): string {
  const sections = loadSections();
  const topic = typeof input.topic === "string" ? input.topic.trim().toLowerCase() : "";
  if (topic) {
    if (!DOC_TOPICS.includes(topic)) {
      return `Unknown topic. Allowed topics: ${DOC_TOPICS.join(", ")}.`;
    }
    return formatSections(sections.filter((s) => s.file === `${topic}.md`));
  }
  const query = typeof input.query === "string" ? input.query.slice(0, MAX_QUERY_CHARS) : "";
  const qTerms = terms(query);
  if (qTerms.length === 0) {
    return `Empty query. Search with English keywords, or pick a topic: ${DOC_TOPICS.join(", ")}.`;
  }
  const scored = sections
    .map((s) => {
      const hay = `${s.file} ${s.heading} ${s.text}`.toLowerCase();
      const score = qTerms.filter((t) => matches(hay, t)).length;
      return { s, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);
  if (scored.length === 0) {
    return `No store doc matches "${query}". Try other English keywords or a topic (${DOC_TOPICS.join(", ")}). If still nothing, the store does not say.`;
  }
  return formatSections(scored.map((x) => x.s));
}

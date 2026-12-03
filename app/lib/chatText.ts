import { CONTACT_URL, SUPPORT_EMAIL } from "./sam/handoff.ts";

// How the chat UI splits a message: paragraphs, and inside them plain text vs links.
// Pure functions (no React), so they can be tested with plain node.

export type Segment =
  | { kind: "text"; text: string }
  | { kind: "ltr"; text: string } // a URL/email that is NOT ours: shown left-to-right, not clickable
  | { kind: "link"; text: string; href: string }; // our contact page or support email: clickable

// ASCII only, so an Arabic word right after a link is not part of it.
const LINK_RE = /(https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&*+;=%]+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;

export function paragraphs(content: string): string[] {
  return content
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

export function segments(paragraph: string): Segment[] {
  const out: Segment[] = [];
  paragraph.split(LINK_RE).forEach((part, i) => {
    if (i % 2 === 0) {
      if (part) out.push({ kind: "text", text: part });
      return;
    }
    const m = /^(.*?)([.,;:!?)\]]*)$/s.exec(part)!;
    const [core, tail] = [m[1], m[2]];
    if (core === CONTACT_URL || core === `${CONTACT_URL}/`) out.push({ kind: "link", text: core, href: CONTACT_URL });
    else if (core.toLowerCase() === SUPPORT_EMAIL) out.push({ kind: "link", text: core, href: `mailto:${SUPPORT_EMAIL}` });
    else out.push({ kind: "ltr", text: core });
    if (tail) out.push({ kind: "text", text: tail });
  });
  return out;
}

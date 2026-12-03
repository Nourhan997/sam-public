import { Fragment, type ReactNode } from "react";
import { paragraphs, segments } from "@/lib/chatText.ts";

// Shows one chat message. Sam's words are never changed: this file only adds typography.
// - Each paragraph is its own element with dir="auto" (Arabic right-to-left, English left-to-right).
// - Lines Sam writes as a list ("- ", "• ", "1. ") become a real list; "Label: value" puts the value in bold.
// - The estimate sentence ("Estimated delivery: …" / «التوصيل المتوقع: …») gets a highlighted box.
// - Amounts like "125 AED" / "3399 درهم" and Sam's own **bold** are shown in bold.
// - Only the store's contact page and support email are clickable (see lib/chatText.ts).

const BULLET_RE = /^\s*(?:[-•*]|\d{1,2}[.)])\s+/;
const ESTIMATE_RE = /^(?:Estimated delivery:|التوصيل المتوقع:)/;
// "125 AED", "3,399 AED", "AED 125", "3399 درهم"
const AMOUNT_RE = /(\d[\d,٬.]*\s?(?:AED|درهم[\u0600-\u06FF]*)|AED\s?\d[\d,.]*)/g;
const BOLD_RE = /\*\*([^*\n]+)\*\*/g;

function emphasise(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  text.split(BOLD_RE).forEach((part, i) => {
    if (!part) return;
    if (i % 2 === 1) {
      out.push(
        <strong key={`${key}b${i}`} className="font-semibold">
          {part}
        </strong>,
      );
      return;
    }
    part.split(AMOUNT_RE).forEach((p, j) => {
      if (!p) return;
      out.push(
        j % 2 === 1 ? (
          <strong key={`${key}a${i}.${j}`} className="font-semibold tabular-nums whitespace-nowrap">
            {p}
          </strong>
        ) : (
          <Fragment key={`${key}t${i}.${j}`}>{p}</Fragment>
        ),
      );
    });
  });
  return out;
}

/** Links are wrapped in <bdi dir="ltr"> so they read left-to-right inside Arabic. Only the store's two are clickable. */
function renderInline(text: string, key = ""): ReactNode[] {
  return segments(text).map((s, i) => {
    if (s.kind === "text") return <Fragment key={`${key}${i}`}>{emphasise(s.text, `${key}${i}`)}</Fragment>;
    return (
      <bdi key={`${key}${i}`} dir="ltr">
        {s.kind === "link" ? (
          <a
            href={s.href}
            {...(s.href.startsWith("http") ? { target: "_blank", rel: "noopener noreferrer" } : {})}
            className="font-medium text-[var(--teal)] underline decoration-[var(--teal)]/40 underline-offset-2 hover:decoration-[var(--teal)]"
          >
            {s.text}
          </a>
        ) : (
          s.text
        )}
      </bdi>
    );
  });
}

/** A list line "Label: value" -> label, then the value in bold. The text stays exactly the same. */
function ListItem({ line, k }: { line: string; k: string }) {
  const at = line.indexOf(": ");
  const label = at > 0 && at <= 48 && !/https?$/i.test(line.slice(0, at)) ? line.slice(0, at) : null;
  return (
    <li dir="auto" className="ps-1">
      {label ? (
        <>
          <span className="text-[var(--muted)]">{renderInline(label, `${k}l`)}: </span>
          <span className="font-semibold text-[var(--ink)]">{renderInline(line.slice(at + 2), `${k}v`)}</span>
        </>
      ) : (
        renderInline(line, k)
      )}
    </li>
  );
}

type Block = { kind: "text"; lines: string[] } | { kind: "list"; ordered: boolean; items: string[] };

function blocks(paragraph: string): Block[] {
  const out: Block[] = [];
  for (const line of paragraph.split("\n")) {
    const m = BULLET_RE.exec(line);
    const last = out[out.length - 1];
    if (m) {
      const item = line.slice(m[0].length);
      if (last?.kind === "list") last.items.push(item);
      else out.push({ kind: "list", ordered: /\d/.test(m[0]), items: [item] });
    } else if (last?.kind === "text") last.lines.push(line);
    else out.push({ kind: "text", lines: [line] });
  }
  return out;
}

function Paragraph({ text, k }: { text: string; k: string }) {
  if (ESTIMATE_RE.test(text)) {
    return (
      <p
        dir="auto"
        className="whitespace-pre-wrap rounded-xl border border-[var(--line)] bg-[var(--sand)] px-3 py-2 [border-inline-start:3px_solid_var(--saffron)]"
      >
        <span aria-hidden="true" className="me-1.5 inline-block align-[-2px]">
          <CalendarIcon />
        </span>
        {renderInline(text, k)}
      </p>
    );
  }
  const parts = blocks(text);
  if (parts.length === 1 && parts[0].kind === "text") {
    return (
      <p dir="auto" className="whitespace-pre-wrap">
        {renderInline(text, k)}
      </p>
    );
  }
  return (
    <div dir="auto" className="space-y-1.5">
      {parts.map((b, i) => {
        if (b.kind === "text") {
          return (
            <p key={i} dir="auto" className="whitespace-pre-wrap">
              {renderInline(b.lines.join("\n"), `${k}.${i}`)}
            </p>
          );
        }
        const List = b.ordered ? "ol" : "ul";
        return (
          <List
            key={i}
            dir="auto"
            className={`space-y-1 ps-5 marker:text-[var(--saffron)] ${b.ordered ? "list-decimal" : "list-disc"}`}
          >
            {b.items.map((item, j) => (
              <ListItem key={j} line={item} k={`${k}.${i}.${j}`} />
            ))}
          </List>
        );
      })}
    </div>
  );
}

export default function MessageBody({ content, plain = false }: { content: string; plain?: boolean }) {
  return (
    <>
      {paragraphs(content).map((p, i) =>
        plain ? (
          <p key={i} dir="auto" className="whitespace-pre-wrap">
            {renderInline(p, `${i}`)}
          </p>
        ) : (
          <Paragraph key={i} text={p} k={`${i}`} />
        ),
      )}
    </>
  );
}

function CalendarIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <rect x="2" y="3" width="12" height="11" rx="2" />
      <path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3" strokeLinecap="round" />
    </svg>
  );
}

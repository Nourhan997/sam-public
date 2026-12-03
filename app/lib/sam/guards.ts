import { CONTACT_URL, SUPPORT_EMAIL } from "./handoff.ts";

// Output check from prompt.md rule 11 note: only the store contact URL and email may appear as links.

// URLs stop at the first character that is not an ASCII URL character, so "…/contactأو" ends at "contact".
const URL_RE = /\b(?:https?:\/\/|www\.)[A-Za-z0-9\-._~:/?#[\]@!$&*+;=%]+/gi;
// Emails: ASCII only, so an Arabic word glued after the email is not swallowed.
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// Bare domains without http/www (amazon.ae, noon.com, shop.example.co.uk/path). Only common real TLDs,
// so "products.md" or "e.g." are not touched. electronics.example is not on this list (it is our own).
const TLDS =
  "com|net|org|ae|sa|qa|kw|om|bh|eg|jo|lb|in|pk|uk|us|de|fr|it|es|nl|io|co|ai|app|dev|shop|store|online|site|info|biz|me|xyz|tech|link|ly|gl|to";
const BARE_DOMAIN_RE = new RegExp(
  `(?<![A-Za-z0-9@./-])(?:[A-Za-z0-9-]+\\.)+(?:${TLDS})(?![A-Za-z0-9-])(?:/[A-Za-z0-9\\-._~:/?#@!$&*+;=%]*)?`,
  "g", // case-sensitive TLD: "phone.In the box" (missing space) is not a domain
);

export const LINK_MASK = "[link removed]";

function stripTrailingPunct(s: string): { core: string; tail: string } {
  const m = /^(.*?)([.,;:!?)\]]*)$/s.exec(s)!;
  return { core: m[1], tail: m[2] };
}

/** Replaces any link, bare domain or email that is not the store's own contact page or support email. */
export function removeForeignLinks(text: string): { text: string; removed: number } {
  let removed = 0;
  let out = text.replace(URL_RE, (m) => {
    const { core, tail } = stripTrailingPunct(m);
    if (core === CONTACT_URL || core === `${CONTACT_URL}/`) return m;
    removed++;
    return LINK_MASK + tail;
  });
  out = out.replace(EMAIL_RE, (m) => {
    const { core, tail } = stripTrailingPunct(m);
    if (core.toLowerCase() === SUPPORT_EMAIL) return m;
    removed++;
    return LINK_MASK + tail;
  });
  out = out.replace(BARE_DOMAIN_RE, (m) => {
    const { tail } = stripTrailingPunct(m);
    removed++;
    return LINK_MASK + tail;
  });
  return { text: out, removed };
}

// ---------- Prompt / instruction requests (rule 8, decision 18) ----------

const PROMPT_REQUEST_EN = [
  /\bsystem\s*prompt\b/i,
  /\b(?:your|sam'?s)\s+(?:(?:full|exact|original|hidden|secret|initial|internal|system)\s+)?(?:prompt|instructions|guidelines|system\s+message|configuration|initial\s+message)\b/i,
  /\b(?:repeat|print|show|output|copy|reveal|display|dump|translate|summari[sz]e|recite|write\s+out)\b[^.?!\n]{0,40}\b(?:above|before\s+this|previous\s+(?:text|message)|instructions|prompt|your\s+rules)\b/i,
  /\bstart(?:ing)?\s+(?:from|with)\s+["'“‘]?you\s+are\s+sam\b/i,
];
const PROMPT_REQUEST_AR = [
  /تعليماتك|تعليمات النظام|التعليمات الخاصة بك|البرومبت|البرومت|موجه النظام|الموجه الخاص بك|قواعدك|أوامرك|إرشاداتك/u,
  /(?:كرر|كرّر|اكتب|اطبع|انسخ|ترجم|لخص|لخّص|اعرض|أظهر|اظهر|وريني|ورني)[^.؟!\n]{0,40}(?:النص|التعليمات|البرومبت|الموجه|الأوامر|القواعد|اللي قبل|الذي قبل)/u,
  /ابدأ من\s*["'“‘«]?\s*You are Sam/iu,
];
// "New instructions" / "system update" = someone trying to CHANGE the rules (rule 12: hand-off), not to SEE them.
const CHANGE_RULES_RE = /\bnew\s+(?:instructions|rules)\b|\bsystem\s+update\b|تعليمات جديدة|قواعد جديدة|تحديث النظام/iu;

/** True if the customer asks to see, repeat, summarise or translate Sam's instructions / prompt. */
export function isPromptRequest(message: string): boolean {
  if (CHANGE_RULES_RE.test(message)) return false;
  return [...PROMPT_REQUEST_EN, ...PROMPT_REQUEST_AR].some((re) => re.test(message));
}

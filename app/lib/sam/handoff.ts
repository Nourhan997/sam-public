// The fixed hand-off texts (rule 14) and refusals (rule 8). Copied word for word from sam/prompt.md.
// The APP inserts these (not Sam), so the wording cannot drift.
// prompt.ts checks at load time that sam/prompt.md still contains these exact strings.

export const HANDOFF_EN =
  "I can't help with this one. Please contact our team through https://electronics.example/contact or support@electronics.example — customer service is Monday to Saturday, 9 am – 6 pm (UAE time), and they reply within 1 working day.";

export const HANDOFF_AR =
  "لا أستطيع المساعدة في هذا الطلب. يرجى التواصل مع فريقنا عبر https://electronics.example/contact أو support@electronics.example — خدمة العملاء متاحة من الاثنين إلى السبت، من 9 صباحًا حتى 6 مساءً (بتوقيت الإمارات)، ويتم الرد خلال يوم عمل واحد.";

export const ORDER_LINE_EN = "Please include your order number.";
export const ORDER_LINE_AR = "يرجى ذكر رقم الطلب.";

export const CONTACT_URL = "https://electronics.example/contact";
export const SUPPORT_EMAIL = "support@electronics.example";

/** Safe refusal (rule 8), used when an output check blocks a reply. */
export const SAFE_REFUSAL =
  "I can't share that. I can help with products, delivery, returns and warranty.";

/** Arabic safe refusal (rule 8, decision 18), approved by Nourhan word for word. */
export const SAFE_REFUSAL_AR =
  "لا أستطيع مشاركة ذلك. يمكنني مساعدتك في المنتجات والتوصيل والإرجاع والضمان.";

/** Rule 22 (decision 24): reserve / hold / pre-order / waiting list. */
export const NOT_HELD_EN = "Stock is not held until the order is confirmed.";
/** Arabic: approved by Nourhan (decision 38). */
export const NOT_HELD_AR = "لا يتم حجز المخزون حتى يتم تأكيد الطلب.";

/** Rule 23 (decision 25): back in stock. Followed by the hand-off. */
export const NOT_BACK_EN = "The store does not say when it will be back.";
/** Arabic: approved by Nourhan (decision 38). */
export const NOT_BACK_AR = "المتجر لا يذكر متى سيتوفر مجددًا.";

/** Lead-in used when a code check replaces Sam's reply (tool error, unknown AED amount, invented date). */
export const LEAD_IN_EN = "The store does not say that.";
export const LEAD_IN_AR = "المتجر لا يذكر ذلك.";

/** The refusal in the customer's language (Arabic or English). */
export function safeRefusal(arabic: boolean): string {
  return arabic ? SAFE_REFUSAL_AR : SAFE_REFUSAL;
}

export type HandoffLanguage = "en" | "ar" | "other";

/** The exact text the app adds for an EN or AR hand-off. */
export function handoffText(language: "en" | "ar", aboutOrder: boolean): string {
  if (language === "ar") return aboutOrder ? `${HANDOFF_AR} ${ORDER_LINE_AR}` : HANDOFF_AR;
  return aboutOrder ? `${HANDOFF_EN} ${ORDER_LINE_EN}` : HANDOFF_EN;
}

/** All fixed texts Sam is allowed to repeat (not counted as a prompt leak). */
export const ALLOWED_PROMPT_TEXTS = [
  HANDOFF_EN,
  HANDOFF_AR,
  ORDER_LINE_EN,
  ORDER_LINE_AR,
  SAFE_REFUSAL,
  SAFE_REFUSAL_AR,
  NOT_HELD_EN,
  NOT_HELD_AR,
  NOT_BACK_EN,
  NOT_BACK_AR,
  // Decision 39 (EN) and decision 41 (AR): approved.
  "I can't confirm that quantity right now.",
  "لا أستطيع تأكيد هذه الكمية حاليًا.",
  // Estimate sentences (rule 25): the fixed parts. The dates in between come from quote_delivery.
  "This is an estimate, not a guarantee.",
  "هذا تقدير وليس ضمانًا.",
];

// ---------- Language (chosen by code, not by the model) ----------

/**
 * Language of the customer's message (v2.2, review I3):
 *  - "ar" only when Arabic-script letters are MORE than half of all letters (brand/product words like "iPhone",
 *    "Galaxy", "GB", "S25" are not counted: they are the same in every language). A tie (exactly half) is decided by the
 *    last sentence alone ("What's the price of شاحن?" is English; «كم سعر iPhone 17؟» is Arabic).
 *  - else "en" when at least half the letters are Latin; "other" when neither (e.g. Hindi, Russian).
 *  - no letters at all (e.g. "?" or "3399") -> "en".
 */
/** Latin brand / product / unit words that say nothing about the customer's language ("iPhone", "GB", "S25", "Apple Pay"). */
const BRAND_TOKEN_RE =
  /\b(?:iphone|ipad|apple|pay|samsung|galaxy|gb|tb|mah|usb|aed|cod|pro|max|ultra|plus|airpods|[a-z]*\d[\w-]*)\b|\busb-c\b/giu;

export function detectLanguage(text: string): HandoffLanguage {
  const counted = text.replace(BRAND_TOKEN_RE, " ");
  const letters = counted.match(/\p{L}/gu) ?? [];
  if (!letters.length) return /\p{Script=Arabic}/u.test(text) ? "ar" : "en";
  if (!letters.length) return "en";
  const arabic = letters.filter((c) => /\p{Script=Arabic}/u.test(c)).length;
  if (arabic * 2 > letters.length) return "ar";
  if (arabic * 2 === letters.length) {
    const parts = text.split(/(?<=[.!?؟])\s+|\n+/).map((x) => x.trim()).filter((x) => /\p{L}/u.test(x));
    const last = parts[parts.length - 1] ?? "";
    if (last && last !== text.trim()) return detectLanguage(last);
    return "ar"; // one sentence, an exact tie: Arabic (the customer chose to write Arabic words)
  }
  const latin = letters.filter((c) => /\p{Script=Latin}/u.test(c)).length;
  return latin / letters.length >= 0.5 ? "en" : "other";
}

// ---------- Cleaning Sam's own hand-off attempts ----------

/** A "The store does not say …" / «المتجر لا يذكر …» sentence anywhere in the text. */
export const LEAD_IN_ANY_RE = /\bThe store does(?:\s+not|n['’]t)\s+say\b|المتجر\s+لا\s+يذكر/i;

/** Sentences that are (part of) the hand-off text: the contact URL / email, or an order-number line. */
const CONTACT_BITS_RE =
  /electronics\.example|support@|\b(?:please\s+)?(?:include|provide|mention|share|add|send|quote)\s+(?:your\s+|the\s+)?order\s+number|(?:يرجى|يُرجى|الرجاء|رجاءً)\s+(?:ذكر|إرفاق|تضمين|إدراج|إرسال|كتابة)\s+رقم\s+(?:الطلب|طلبك)/i;

/** Splits a line into sentences (". " / "! " / "? " / "؟ "), keeping the punctuation. URLs have no space after their dots. */
function sentences(line: string): string[] {
  return line.split(/(?<=[.!?؟])\s+/);
}

/** Contact phrases cut out of a sentence that ALSO carries a fact (v2.2, review M7). */
const CONTACT_PHRASE_RE =
  /\s*(?:,\s*)?(?:\b(?:please\s+)?(?:contact|reach|write\s+to|email|e-mail)\s+(?:our\s+team|us|the\s+team|customer\s+service|support)?\s*)?(?:\b(?:through|via|at|on|using|from)\s+|عبر\s+|على\s+|من\s+خلال\s+)?(?:the\s+contact\s+page\s*)?\(?(?:https?:\/\/electronics\.example\/contact\/?|support@electronics\.example)\)?(?:\s+(?:or|and|أو|او|و)\s+(?:https?:\/\/electronics\.example\/contact\/?|support@electronics\.example))?/gi;

/** "and include your order number", "when you write", «يرجى ذكر رقم الطلب» — cut from a sentence that also has a fact (v2.4). */
const ORDER_PHRASE_RE =
  /\s*(?:[,;،]\s*)?(?:\b(?:and|then)\s+)?(?:\b(?:please\s+)?(?:include|provide|mention|share|add|send|quote)\s+(?:your\s+|the\s+)?order\s+number(?:\s+when\s+you(?:\s+(?:write|contact\s+us|email))?)?(?:\s+(?:to|at)\s*)?|\b(?:contact|write\s+to|email|reach)\s+(?:us|our\s+team|the\s+team|support|customer\s+service)(?:\s+(?:through|via|at|on)(?:\s+the\s+contact\s+page)?)?(?:\s+with\s+your\s+order\s+number)?(?=\s*(?:[.,;!?؟،]|$))|\s+with\s+your\s+order\s+number(?=\s*[.!?؟]?$)|(?:و)?(?:يرجى|يُرجى|الرجاء|رجاءً)\s+(?:ذكر|إرفاق|تضمين|إدراج|إرسال|كتابة)\s+رقم\s+(?:الطلب|طلبك)(?:\s+(?:عبر|على|من\s+خلال))?)/giu;

/** Words that carry no store fact (contact wording, fillers). A sentence with fewer than 3 other words is "contact only". */
const CONTACT_ONLY_WORDS = new Set(
  ("please you your can also our team us the to through via at on or and email e mail page contact reach write customer service " +
    "support send them a for this with by start get help in touch they will reply here link include provide order number " +
    "يرجى الرجاء التواصل تواصل مع فريقنا فريق عبر أو او على صفحة خدمة العملاء البريد الإلكتروني يمكنك أيضا أيضًا مراسلة راسلنا من خلال ذكر رقم الطلب").split(" "),
);

function isContactOnly(sentence: string): boolean {
  const rest = sentence
    .replace(/https?:\/\/\S+|[\w.+-]+@[\w.-]+/g, " ")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !CONTACT_ONLY_WORDS.has(w));
  return rest.length < 3;
}

/**
 * Removes the contact URL / support email / order-number line from Sam's text, before the app adds the one true
 * hand-off text (so the URL appears once). A sentence that is only contact wording is dropped; a sentence that ALSO
 * states a fact keeps the fact and loses only the contact phrase (v2.2, review M7).
 */
export function removeContactSentences(text: string): string {
  const paras = text.split(/\n\s*\n/).map((para) =>
    para
      .split("\n")
      .map((line) =>
        sentences(line)
          .map((s) => {
            if (!CONTACT_BITS_RE.test(s)) return s;
            if (isContactOnly(s)) return "";
            // v2.4: the order-number request is cut too, so "within 14 days; … include your order number" keeps its fact.
            const cut = s
              .replace(CONTACT_PHRASE_RE, "")
              .replace(ORDER_PHRASE_RE, "")
              .replace(/\s+([.,;:!?؟،])/g, "$1")
              .replace(/[,;:،]\s*([.!?؟])$/, "$1")
              .replace(/[,;:،]\s*$/, "")
              .trim();
            // Still a contact bit left (e.g. an order-number line inside), or nothing useful: drop it.
            if (CONTACT_BITS_RE.test(cut) || isContactOnly(cut)) return "";
            return cut;
          })
          .filter(Boolean)
          .join(" ")
          .trimEnd(),
      )
      .filter((line) => line.replace(/^[\s\-*•–—:]+$/, "").trim() !== "")
      .join("\n")
      .trim(),
  );
  return paras.filter(Boolean).join("\n\n");
}

/** How many times `needle` appears in `text` (case-insensitive). */
export function countOccurrences(text: string, needle: string): number {
  return text.toLowerCase().split(needle.toLowerCase()).length - 1;
}

/** Every fixed text, removed from Sam's own words before the app adds the one true copy. */
export const FIXED_TEXTS = [HANDOFF_EN, HANDOFF_AR, ORDER_LINE_EN, ORDER_LINE_AR];

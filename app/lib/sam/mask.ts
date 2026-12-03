// Masks card numbers and one-time codes, so neither the model nor any log nor the database sees them.
// Used on every customer message BEFORE the model, and on Sam's reply.

export const CARD_MASK = "[card number removed]";
export const CODE_MASK = "[code removed]";

// A digit: Western 0-9, Arabic-Indic ٠-٩, Eastern Arabic-Indic ۰-۹.
const D = "[0-9\\u0660-\\u0669\\u06F0-\\u06F9]";
const DIGIT_RE = new RegExp(D, "gu");
// Separators allowed between card digit groups: space, NBSP, thin spaces, dash, dot, comma, slash.
const SEP = "[ \\u00A0\\u2009\\u202F\\-.,/]";
// "AED" / "درهم" right after (or right before) a number = an amount, never masked.
const CURRENCY_AFTER = "(?!\\s*(?:AED|dhs?\\b|dirhams?|درهم|دراهم))";
const CURRENCY_BEFORE = "(?<!(?:AED|درهم)\\s?)";

/**
 * NFKC-normalises only the characters that turn into digits or separators (fullwidth ４１１１, superscripts,
 * fullwidth comma ...), so "４１１１ １１１１ …" is caught, while Arabic text, dashes and other characters stay as written.
 */
function normalizeDigits(text: string): string {
  return text.replace(/[^\u0000-\u007F؀-ۿ]/gu, (c) => {
    const n = c.normalize("NFKC");
    return n !== c && /^[0-9 .,\-/]+$/.test(n) ? n : c;
  });
}

function toAsciiDigits(s: string): string {
  return (s.match(DIGIT_RE) ?? [])
    .map((c) => {
      const code = c.codePointAt(0)!;
      if (code >= 0x660 && code <= 0x669) return String(code - 0x660);
      if (code >= 0x6f0 && code <= 0x6f9) return String(code - 0x6f0);
      return c;
    })
    .join("");
}

/** Luhn checksum (all real card numbers pass it; random dates/amounts mostly fail). */
export function luhnOk(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (double) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    double = !double;
  }
  return digits.length > 0 && sum % 10 === 0;
}

// Strict card shape: 13-19 digits in one block, or groups of 4 with ONE kind of single separator
// (4111 1111 1111 1111, 4111-1111-1111-1111, Amex 3782 822463 10005). Always masked.
const CARD_STRICT_RE = new RegExp(
  `(?<!${D}|${D}${SEP})(?:${D}{13,19}|${D}{4}([ \\-.\\u00A0])${D}{4}\\1${D}{4}\\1${D}{1,7}|${D}{4}([ \\-.\\u00A0])${D}{6}\\2${D}{4,5})(?!${D}|${SEP}${D})`,
  "gu",
);
// Loose card shape: 13-19 digits with 1-2 separator characters (incl. commas) between groups.
// Masked ONLY if it passes the Luhn check and is not an amount, so dates and prices stay.
const CARD_LOOSE_RE = new RegExp(`${CURRENCY_BEFORE}(?<!${D})${D}(?:${SEP}{0,2}${D}){12,18}(?!${D})${CURRENCY_AFTER}`, "gu");

// Strong words: a 3-8 digit number shortly after them is a secret (OTP, PIN, CVV, password ...).
const STRONG_WORDS_EN = ["otp", "one[- ]?time (?:code|password|pin)", "pass ?code", "password", "pin", "cvv2?", "cvc", "security code"];
const STRONG_WORDS_AR = ["كلمة المرور", "كلمة السر", "رقم سري", "الرقم السري", "رمز التحقق", "كود التحقق", "رمز التفعيل", "الرمز السري"];
// Weak words ("code", "verify", "رمز", "كود" ...): only masked when the number comes RIGHT after the word
// ("code 4821", "code: 4821", "code is 4821"), so "the 20W code adapter costs 79" is left alone.
const WEAK_WORDS_EN = ["code", "verification", "verify"];
const WEAK_WORDS_AR = ["رمز", "الرمز", "كود", "الكود", "تحقق", "التحقق"];

const NUM = `${D}(?:[ \\-]?${D}){2,7}`;
const NOT_LETTER_BEFORE = "(?<!\\p{L})";
const NOT_LETTER_AFTER = "(?!\\p{L})";

const STRONG_CODE_RE = new RegExp(
  `((?:${NOT_LETTER_BEFORE}(?:${STRONG_WORDS_EN.join("|")})${NOT_LETTER_AFTER}|${STRONG_WORDS_AR.join("|")})[^\\n\\d\\u0660-\\u0669\\u06F0-\\u06F9]{0,25}?)(${NUM})(?!${D})${CURRENCY_AFTER}`,
  "giu",
);
const WEAK_CODE_RE = new RegExp(
  `((?:${NOT_LETTER_BEFORE}(?:${WEAK_WORDS_EN.join("|")})${NOT_LETTER_AFTER}|${WEAK_WORDS_AR.join("|")})(?:\\s*(?:is|هو|:|：|#|=|-)\\s*|\\s))(${NUM})(?!${D})${CURRENCY_AFTER}`,
  "giu",
);

// A message that is only a 5-8 digit number (a pasted OTP), e.g. "482913". 4 digits alone may be an amount
// ("3399"), so it is not masked.
const BARE_CODE_RE = new RegExp(`^\\s*${D}{5,8}\\s*$`, "u");

export function maskSensitive(input: string): string {
  const text = normalizeDigits(input);
  if (BARE_CODE_RE.test(text)) return CODE_MASK;
  return text
    .replace(CARD_STRICT_RE, CARD_MASK)
    .replace(CARD_LOOSE_RE, (m) => (luhnOk(toAsciiDigits(m)) ? CARD_MASK : m))
    .replace(STRONG_CODE_RE, (_m, before: string) => `${before}${CODE_MASK}`)
    .replace(WEAK_CODE_RE, (_m, before: string) => `${before}${CODE_MASK}`);
}

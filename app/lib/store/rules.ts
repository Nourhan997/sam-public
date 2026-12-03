// Store rule numbers used by code. Each one is copied from business/docs/ (the source of truth).
// rules.test.ts fails if a doc no longer says the same number, so code and docs cannot drift apart.

/** delivery.md: Dubai fee. */
export const FEE_DUBAI_AED = 15;
/** delivery.md: other emirates fee. */
export const FEE_OTHER_AED = 25;
/** delivery.md + decision 13: free delivery when the PRODUCTS add up to 200 AED or more (fee not counted). */
export const FREE_DELIVERY_FROM_AED = 200;
/** payment.md + decision 14: cash on delivery up to 1,000 AED, delivery fee included. Phones never. */
export const COD_MAX_AED = 1000;
/** terms.md: maximum 3 pieces of each product per order. */
export const MAX_PER_PRODUCT = 3;
/** delivery.md + decision 27: orders at or after 6 pm count as the next working day. */
export const CUTOFF_HOUR = 18;
/** returns.md / warranty.md: faulty within 14 days of delivery -> refund or replacement. */
export const FAULTY_RETURN_DAYS = 14;

/** Fixed doc numbers that may appear next to "AED" in any reply (AED check). */
export const FIXED_DOC_AMOUNTS = [FEE_DUBAI_AED, FEE_OTHER_AED, FREE_DELIVERY_FROM_AED, COD_MAX_AED];

/** The seven emirates (delivery.md: inside the UAE only). Keys are the names the tool returns. */
export const EMIRATES: Record<string, string[]> = {
  Dubai: ["dubai", "dxb", "دبي"],
  "Abu Dhabi": ["abu dhabi", "abudhabi", "auh", "ابوظبي", "ابو ظبي"],
  Sharjah: ["sharjah", "shj", "الشارقه", "شارقه"],
  Ajman: ["ajman", "عجمان"],
  "Umm Al Quwain": ["umm al quwain", "umm al qaiwain", "umm al-quwain", "uaq", "ام القيوين"],
  "Ras Al Khaimah": ["ras al khaimah", "ras al-khaimah", "rak", "راس الخيمه"],
  Fujairah: ["fujairah", "al fujairah", "الفجيره"],
};

/** Places that are clearly outside the UAE (a short list; anything else unknown is "unknown place"). */
export const OUTSIDE_UAE = [
  "oman", "muscat", "saudi arabia", "saudi", "ksa", "riyadh", "jeddah", "qatar", "doha", "bahrain", "manama",
  "kuwait", "egypt", "cairo", "jordan", "amman", "lebanon", "beirut", "india", "pakistan", "uk", "usa",
  "عمان", "مسقط", "السعوديه", "الرياض", "جده", "قطر", "الدوحه", "البحرين", "الكويت", "مصر", "القاهره", "الاردن", "لبنان",
];

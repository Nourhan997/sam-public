// Drawn product illustrations (inline SVG, no photos, no brand logos). One per kind of product.

export type ArtKind = "phone-black" | "phone-navy" | "earbuds" | "headphones" | "charger" | "cable" | "powerbank" | "generic";

/** Which drawing a product gets, from its database id (fallback: words in the name). */
export function artKind(id: string, name: string): ArtKind {
  const key = `${id} ${name}`.toLowerCase();
  if (key.includes("iphone")) return "phone-black";
  if (key.includes("galaxy")) return "phone-navy";
  if (key.includes("earbud")) return "earbuds";
  if (key.includes("headphone")) return "headphones";
  if (key.includes("charger")) return "charger";
  if (key.includes("cable")) return "cable";
  if (key.includes("power")) return "powerbank";
  return "generic";
}

const INK = "#14201E";

export default function ProductArt({ kind, className }: { kind: ArtKind; className?: string }) {
  return (
    <svg viewBox="0 0 160 120" className={className} aria-hidden="true" fill="none">
      {/* soft floor shadow */}
      <ellipse cx="80" cy="108" rx="46" ry="5" fill={INK} opacity="0.08" />
      {DRAWINGS[kind]}
    </svg>
  );
}

const DRAWINGS: Record<ArtKind, React.ReactNode> = {
  // Phone, back side: black body, square camera island with two lenses.
  "phone-black": (
    <g>
      <rect x="56" y="10" width="50" height="94" rx="11" fill="#1B2120" />
      <rect x="56" y="10" width="50" height="94" rx="11" stroke="#3A4442" strokeWidth="1.5" />
      <path d="M62 16h20" stroke="#FFFFFF" strokeOpacity="0.12" strokeWidth="2" strokeLinecap="round" />
      <rect x="62" y="17" width="22" height="22" rx="6" fill="#2A3231" stroke="#46514F" />
      <circle cx="68.5" cy="23.5" r="4" fill="#0B0F0E" stroke="#5A6664" />
      <circle cx="77.5" cy="32.5" r="4" fill="#0B0F0E" stroke="#5A6664" />
      <circle cx="78" cy="22.5" r="1.4" fill="#D9C9A8" />
      <rect x="54" y="34" width="2" height="9" rx="1" fill="#3A4442" />
    </g>
  ),
  // Phone, back side: navy body, three lenses in a column.
  "phone-navy": (
    <g>
      <rect x="56" y="10" width="50" height="94" rx="10" fill="#1F2B4D" />
      <rect x="56" y="10" width="50" height="94" rx="10" stroke="#34436E" strokeWidth="1.5" />
      <path d="M62 16h20" stroke="#FFFFFF" strokeOpacity="0.14" strokeWidth="2" strokeLinecap="round" />
      <circle cx="67" cy="22" r="4.2" fill="#0E1528" stroke="#4A5B8C" />
      <circle cx="67" cy="33" r="4.2" fill="#0E1528" stroke="#4A5B8C" />
      <circle cx="67" cy="44" r="4.2" fill="#0E1528" stroke="#4A5B8C" />
      <circle cx="75" cy="22" r="1.4" fill="#D9C9A8" />
      <rect x="106" y="30" width="2" height="12" rx="1" fill="#34436E" />
    </g>
  ),
  earbuds: (
    <g>
      {/* charging case */}
      <rect x="44" y="58" width="72" height="44" rx="20" fill="#FFFDF9" stroke={INK} strokeWidth="2" />
      <path d="M46 72h68" stroke={INK} strokeOpacity="0.25" strokeWidth="1.5" />
      <circle cx="80" cy="88" r="2" fill="#2E9D6A" />
      {/* two buds */}
      <g transform="rotate(-14 58 36)">
        <ellipse cx="58" cy="34" rx="12" ry="11" fill="#FFFDF9" stroke={INK} strokeWidth="2" />
        <rect x="53" y="40" width="9" height="22" rx="4.5" fill="#FFFDF9" stroke={INK} strokeWidth="2" />
        <ellipse cx="55" cy="31" rx="4" ry="3.5" fill="#0F4C45" />
      </g>
      <g transform="rotate(14 102 36)">
        <ellipse cx="102" cy="34" rx="12" ry="11" fill="#FFFDF9" stroke={INK} strokeWidth="2" />
        <rect x="98" y="40" width="9" height="22" rx="4.5" fill="#FFFDF9" stroke={INK} strokeWidth="2" />
        <ellipse cx="105" cy="31" rx="4" ry="3.5" fill="#0F4C45" />
      </g>
    </g>
  ),
  headphones: (
    <g>
      <path d="M42 70V58a38 38 0 0 1 76 0v12" stroke={INK} strokeWidth="7" strokeLinecap="round" />
      <path d="M42 70V58a38 38 0 0 1 76 0v12" stroke="#C9B48F" strokeWidth="3" strokeLinecap="round" />
      <rect x="30" y="62" width="26" height="38" rx="12" fill="#0F4C45" stroke={INK} strokeWidth="2" />
      <rect x="104" y="62" width="26" height="38" rx="12" fill="#0F4C45" stroke={INK} strokeWidth="2" />
      <rect x="48" y="68" width="8" height="26" rx="4" fill="#1A6B61" />
      <rect x="104" y="68" width="8" height="26" rx="4" fill="#1A6B61" />
    </g>
  ),
  // Wall charger with a three-pin plug (UAE type) and one USB-C port.
  charger: (
    <g>
      <rect x="66" y="10" width="7" height="18" rx="1.5" fill="#8C969B" />
      <rect x="87" y="10" width="7" height="18" rx="1.5" fill="#8C969B" />
      <rect x="76.5" y="4" width="7" height="18" rx="1.5" fill="#8C969B" />
      <rect x="52" y="26" width="56" height="74" rx="14" fill="#FFFDF9" stroke={INK} strokeWidth="2" />
      <rect x="71" y="78" width="18" height="7" rx="3.5" fill={INK} />
      <text x="80" y="60" textAnchor="middle" fontSize="13" fontWeight="600" fill={INK} opacity="0.55" fontFamily="inherit">
        20W
      </text>
    </g>
  ),
  cable: (
    <g>
      <path
        d="M36 40c26-22 64 22 88 0M36 40c-10 30 22 46 44 32s56-4 44 24"
        stroke={INK}
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path
        d="M36 40c26-22 64 22 88 0M36 40c-10 30 22 46 44 32s56-4 44 24"
        stroke="#FFFDF9"
        strokeWidth="1.5"
        strokeLinecap="round"
        opacity="0.6"
      />
      <rect x="114" y="20" width="16" height="24" rx="4" transform="rotate(30 122 32)" fill="#FFFDF9" stroke={INK} strokeWidth="2" />
      <rect x="116" y="88" width="16" height="24" rx="4" transform="rotate(-20 124 100)" fill="#FFFDF9" stroke={INK} strokeWidth="2" />
      <rect x="119" y="14" width="6" height="6" rx="1.5" transform="rotate(30 122 32)" fill={INK} />
    </g>
  ),
  powerbank: (
    <g>
      <rect x="40" y="22" width="80" height="82" rx="16" fill="#FFFDF9" stroke={INK} strokeWidth="2" />
      <rect x="62" y="16" width="14" height="6" rx="2" fill={INK} />
      <rect x="84" y="16" width="18" height="6" rx="1" fill={INK} opacity="0.7" />
      <path d="M84 48l-10 16h9l-5 14 13-19h-9l5-11z" fill="#D9822B" />
      <g fill="#0F4C45">
        <circle cx="66" cy="92" r="2.5" />
        <circle cx="75" cy="92" r="2.5" />
        <circle cx="84" cy="92" r="2.5" opacity="0.35" />
        <circle cx="93" cy="92" r="2.5" opacity="0.35" />
      </g>
    </g>
  ),
  generic: (
    <g>
      <rect x="48" y="24" width="64" height="76" rx="14" fill="#FFFDF9" stroke={INK} strokeWidth="2" />
      <circle cx="80" cy="62" r="12" stroke={INK} strokeWidth="2" />
    </g>
  ),
};

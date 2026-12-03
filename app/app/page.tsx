import { Suspense } from "react";
import { connection } from "next/server";
import { getProducts } from "@/lib/products.ts";
import { listProducts } from "@/lib/store/catalog.ts";
import { devViewEnabled } from "@/lib/sam/devView.ts";
import ProductArt, { artKind } from "./ProductArt";
import SamChat from "./SamChat";

// Read-only store page. Name, price, warranty and stock state come from the database (read at request time, so a
// change shows at once); the info line from business/docs/specs.md, the notes from products.md.
// Stock: only "in stock" / "out of stock" (count > 0, the same rule as Sam's check_products). The count itself
// stays on the server and never reaches the page.
export default function Home() {
  // Decision 43: decided once, by the server's env only (dev mode + SAM_DEV_VIEW=1).
  const devView = devViewEnabled();
  return (
    <div className="flex flex-1 flex-col">
      <header className="sticky top-0 z-40 border-b border-[var(--line)] bg-[var(--sand)]/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-4 px-5 lg:px-8">
          <div className="flex items-center gap-3">
            <LogoMark />
            <div className="leading-tight">
              <p className="font-display text-xl font-bold tracking-tight text-[var(--ink)]">Electronics</p>
              <p className="text-xs text-[var(--muted)]">Online store · UAE</p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="hidden rounded-full border border-[var(--line)] bg-[var(--paper)] px-3 py-1.5 font-medium text-[var(--ink)] sm:inline">
              Prices in AED · 5% VAT included
            </span>
            <span className="rounded-full bg-[#F4E3C8] px-3 py-1.5 font-semibold text-[#7A4A12]">Demo store — not real</span>
          </div>
        </div>
      </header>

      <div
        className={`mx-auto grid w-full flex-1 gap-6 px-5 py-6 lg:gap-8 lg:px-8 ${
          devView
            ? "max-w-[1800px] lg:grid-cols-[minmax(0,1fr)_minmax(860px,920px)]"
            : "max-w-[1440px] lg:grid-cols-[minmax(0,1fr)_minmax(460px,520px)]"
        }`}
      >
        <main className="min-w-0">
          <section className="hero-glow relative mb-6 overflow-hidden rounded-[28px] border border-[var(--line)] bg-[var(--paper)] px-6 py-6 lg:px-8">
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-[var(--saffron-deep)]">
              Phones &amp; accessories
            </p>
            <h1 className="font-display max-w-[30ch] text-[28px] font-semibold leading-[1.1] tracking-tight text-[var(--ink)] lg:text-[34px]">
              New phones and the things that go with them, delivered across the UAE.
            </h1>
            <ul className="mt-4 flex flex-wrap gap-2 text-[13px] text-[var(--ink)]">
              <Fact icon="truck">Free delivery from 200 AED</Fact>
              <Fact icon="clock">Dubai next working day · other emirates <span className="whitespace-nowrap">1–2 working days</span></Fact>
              <Fact icon="card">Cards, Apple Pay, cash on delivery up to 1,000 AED</Fact>
            </ul>
          </section>

          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="font-display text-lg font-semibold text-[var(--ink)]">All products</h2>
            <p className="text-xs text-[var(--muted)]">New and original products only</p>
          </div>
          <Suspense fallback={<p className="text-sm text-[var(--muted)]">Loading products…</p>}>
            <ProductList />
          </Suspense>
        </main>

        <aside id="sam" className="scroll-mt-20 h-[85svh] min-h-[520px] lg:sticky lg:top-[88px] lg:h-[calc(100svh-112px)]">
          {/* Decision 43: the developer view is decided by the server's env only (dev mode + SAM_DEV_VIEW=1). */}
          <SamChat devView={devView} />
        </aside>
      </div>

      {/* Mobile: jump to the chat */}
      <a
        href="#sam"
        className="fixed bottom-4 right-4 z-50 inline-flex items-center gap-2 rounded-full bg-[var(--teal)] px-5 py-3 text-sm font-semibold text-white shadow-lg lg:hidden"
      >
        Chat with Sam — AI assistant
      </a>
    </div>
  );
}

async function ProductList() {
  await connection(); // per request: prices and stock live in the database
  const [{ products, notes }, catalog] = await Promise.all([getProducts(), listProducts()]);
  const byName = new Map(catalog.map((c) => [c.name, { id: c.id, inStock: c.stockCount > 0 }]));

  return (
    <>
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {products.map((p) => {
          const row = byName.get(p.name);
          const inStock = row?.inStock ?? false;
          const kind = artKind(row?.id ?? "", p.name);
          const tint = kind.startsWith("phone") ? "bg-[var(--teal-soft)]" : "bg-[var(--sand-deep)]";
          return (
            <li
              key={p.name}
              className="product-card group flex flex-col overflow-hidden rounded-[22px] border border-[var(--line)] bg-[var(--paper)]"
            >
              <div className={`relative grid h-[128px] place-items-center pt-5 ${tint}`}>
                <ProductArt
                  kind={kind}
                  className={`h-[100px] w-auto motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:-translate-y-0.5 ${inStock ? "" : "opacity-55 grayscale"}`}
                />
                <StockBadge inStock={inStock} />
              </div>
              <div className="flex flex-1 flex-col px-4 pb-4 pt-3">
                <h3 className="font-display text-[15.5px] font-semibold leading-snug text-[var(--ink)]">{p.name}</h3>
                {p.info && <p className="mt-1 line-clamp-2 text-[12.5px] leading-snug text-[var(--muted)]">{p.info}</p>}
                <div className="mt-auto flex items-end justify-between gap-2 pt-3">
                  <p className="font-display text-[22px] font-bold leading-none tabular-nums text-[var(--ink)]">
                    {p.price}
                    <span className="ms-1 text-[12px] font-semibold text-[var(--muted)]">AED</span>
                  </p>
                  <p className="text-[11.5px] text-[var(--muted)]">Warranty: {p.warranty}</p>
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      {notes.length > 0 && (
        <div className="mt-5 rounded-[22px] border border-dashed border-[var(--line)] px-5 py-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.12em] text-[var(--muted)]">Good to know</p>
          <ul className="grid gap-x-6 gap-y-1.5 text-[13px] text-[var(--ink)]/85 md:grid-cols-2">
            {notes.map((n) => (
              <li key={n} className="flex gap-2">
                <span aria-hidden="true" className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--saffron)]" />
                {n}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function StockBadge({ inStock }: { inStock: boolean }) {
  return (
    <span
      className={`absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${
        inStock ? "bg-[#DDF0E4] text-[#1B5E3B]" : "bg-[#F6E4DF] text-[#8A2F22]"
      }`}
    >
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${inStock ? "bg-[#2E9D6A]" : "bg-[#C2513F]"}`} />
      {inStock ? "In stock" : "Out of stock"}
    </span>
  );
}

function Fact({ icon, children }: { icon: "truck" | "clock" | "card"; children: React.ReactNode }) {
  const paths = {
    truck: "M1.5 4.5h8v6h-8zM9.5 7h3l2 2v1.5h-5M4 12.5a1.2 1.2 0 1 0 0-.01M12 12.5a1.2 1.2 0 1 0 0-.01",
    clock: "M8 14.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM8 4.5V8l2.5 1.5",
    card: "M1.5 4h13v8.5h-13zM1.5 6.8h13M4 10.2h3",
  };
  return (
    <li className="inline-flex items-center gap-2 rounded-full bg-[var(--sand)] px-3 py-1.5">
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="var(--teal)" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={paths[icon]} />
      </svg>
      <span>{children}</span>
    </li>
  );
}

/** Store mark: a simple drawn shape (no brand logo). */
function LogoMark() {
  return (
    <svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
      <rect width="36" height="36" rx="10" fill="var(--teal)" />
      <path d="M11 10h14M11 18h10M11 26h14M11 10v16" stroke="#FFF4DC" strokeWidth="3" strokeLinecap="round" />
      <circle cx="26" cy="18" r="2.2" fill="var(--saffron)" />
    </svg>
  );
}

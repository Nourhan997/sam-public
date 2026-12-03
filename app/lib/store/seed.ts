// MADE-UP DEMO DATA. Electronics is not a real store: these prices and stock numbers are invented for the demo.
// Prices were copied once from business/docs/products.md (chapter 2). From chapter 3 the database is the only
// place for price and stock (decision 29). Later, staff change them in the staff room, not here.
// The seed runs only when the products table is empty.

export type SeedProduct = {
  id: string;
  name: string;
  /** Other names customers use (EN + AR). Matched by code after normalising (see catalog.ts). */
  aliases: string[];
  /** "phone" or "accessory": phones are never cash on delivery (payment.md). */
  category: "phone" | "accessory";
  priceAed: number;
  stockCount: number;
  warranty: string;
  active: boolean;
};

export const SEED_PRODUCTS: SeedProduct[] = [
  {
    id: "iphone-17-256",
    name: "iPhone 17, 256 GB",
    aliases: ["iphone 17", "iphone17", "apple iphone 17", "iphone 17 256", "iphone 17 256 gb", "ايفون 17", "ايفون", "iphone", "ايفون 17 256", "ايفون 17 256 جيجا"],
    category: "phone",
    priceAed: 3399,
    stockCount: 20,
    warranty: "1 year",
    active: true,
  },
  {
    id: "galaxy-s25-256",
    name: "Samsung Galaxy S25, 256 GB",
    aliases: ["galaxy s25", "samsung galaxy s25", "samsung s25", "s25", "galaxy s25 256", "galaxy s25 256 gb", "samsung", "galaxy", "جالكسي s25", "جالاكسي s25", "سامسونج s25", "سامسونج جالكسي s25", "سامسونج جالاكسي s25", "جالكسي اس 25", "جالاكسي اس 25", "سامسونج", "جالكسي", "جالاكسي"],
    category: "phone",
    priceAed: 3199,
    stockCount: 2, // demo: only 2 left (Sam must never say so)
    warranty: "1 year",
    active: true,
  },
  {
    id: "wireless-earbuds",
    name: "Wireless earbuds",
    aliases: ["earbuds", "wireless earbuds", "earphones", "wireless earphones", "buds", "سماعات لاسلكيه", "سماعات اذن", "سماعات اذن لاسلكيه", "سماعات الاذن", "ايربودز"],
    category: "accessory",
    priceAed: 349,
    stockCount: 20,
    warranty: "6 months",
    active: true,
  },
  {
    id: "over-ear-headphones",
    name: "Over-ear headphones",
    aliases: ["headphones", "over ear headphones", "overear headphones", "headset", "سماعات راس", "سماعات الراس", "سماعه راس", "هيدفون"],
    category: "accessory",
    priceAed: 299,
    stockCount: 20,
    warranty: "6 months",
    active: true,
  },
  {
    id: "charger-20w",
    name: "20W USB-C charger",
    aliases: ["charger", "20w charger", "usb c charger", "20w usb c charger", "20 w charger", "power adapter", "شاحن", "شاحن 20 واط", "شاحن 20w", "شاحن usb c"],
    category: "accessory",
    priceAed: 79,
    stockCount: 20,
    warranty: "6 months",
    active: true,
  },
  {
    id: "usb-c-cable-1m",
    name: "USB-C cable, 1 m",
    aliases: ["cable", "usb c cable", "usb c cable 1 m", "usb c to usb c cable", "charging cable", "كيبل", "كابل", "كيبل usb c", "كابل usb c", "سلك", "سلك شحن"],
    category: "accessory",
    priceAed: 39,
    stockCount: 20,
    warranty: "6 months",
    active: true,
  },
  {
    id: "power-bank-10000",
    name: "Power bank, 10,000 mAh",
    aliases: ["power bank", "powerbank", "power bank 10000 mah", "power bank 10000", "portable charger", "باور بانك", "باوربانك", "شاحن متنقل", "بطاريه متنقله", "شاحن محمول"],
    category: "accessory",
    priceAed: 129,
    stockCount: 0, // demo: out of stock
    warranty: "6 months",
    active: true,
  },
];

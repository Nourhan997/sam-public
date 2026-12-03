import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// Customer chat storage. Only MASKED text is ever stored (card numbers / codes removed before saving).

export const chatSessions = sqliteTable("chat_sessions", {
  /** Random id, also stored in the customer's httpOnly cookie. */
  id: text("id").primaryKey(),
  createdAt: integer("created_at").notNull(), // ms since 1970
  lastActiveAt: integer("last_active_at").notNull(),
});

export const chatMessages = sqliteTable(
  "chat_messages",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    sessionId: text("session_id")
      .notNull()
      .references(() => chatSessions.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    content: text("content").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("chat_messages_session_idx").on(t.sessionId, t.id), index("chat_messages_created_idx").on(t.createdAt)],
);

/**
 * Store products (chapter 3, decision 29: price and stock live ONLY here).
 * Sam reads this table through a read-only connection (see db.ts getReadOnlyDb) and never sees stock_count:
 * check_products / quote_delivery turn it into in_stock / can_supply.
 */
export const products = sqliteTable("products", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /** JSON array of other names (EN + AR) used to match what the customer typed. */
  aliases: text("aliases").notNull(),
  /** "phone" | "accessory" (phones are never cash on delivery, payment.md). */
  category: text("category", { enum: ["phone", "accessory"] }).notNull(),
  priceAed: integer("price_aed").notNull(),
  stockCount: integer("stock_count").notNull(),
  warranty: text("warranty").notNull(),
  active: integer("active", { mode: "boolean" }).notNull(),
});

/** Same tables as plain SQL, run once at start-up (no migration tool needed for three tables). */
export const CREATE_TABLES_SQL = `
CREATE TABLE IF NOT EXISTS chat_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  created_at INTEGER NOT NULL,
  last_active_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_messages_session_idx ON chat_messages (session_id, id);
CREATE INDEX IF NOT EXISTS chat_messages_created_idx ON chat_messages (created_at);
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  aliases TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('phone', 'accessory')),
  price_aed INTEGER NOT NULL CHECK (price_aed > 0),
  stock_count INTEGER NOT NULL CHECK (stock_count >= 0),
  warranty TEXT NOT NULL,
  active INTEGER NOT NULL CHECK (active IN (0, 1))
);
`;

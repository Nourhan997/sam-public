import crypto from "node:crypto";
import { asc, desc, eq, lt } from "drizzle-orm";
import { CHAT_RETENTION_DAYS } from "../sam/config.ts";
import type { ChatMessage } from "../sam/askSam.ts";
import { getDb } from "./db.ts";
import { chatMessages, chatSessions } from "./schema.ts";

// Server-side chat history. The browser only holds a random session id (cookie); it never sends history.

const DAY_MS = 24 * 60 * 60 * 1000;
const SESSION_ID_RE = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes, base64url

export function newSessionId(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function isValidSessionId(id: unknown): id is string {
  return typeof id === "string" && SESSION_ID_RE.test(id);
}

/** The session id from the cookie, if it is well formed AND exists in the database; otherwise null. */
export async function findSession(cookieId: string | undefined): Promise<string | null> {
  if (!isValidSessionId(cookieId)) return null;
  const found = await getDb().select({ id: chatSessions.id }).from(chatSessions).where(eq(chatSessions.id, cookieId)).get();
  return found?.id ?? null;
}

/**
 * Returns the session for this cookie value, or creates a new one.
 * An unknown or badly formed id is never adopted: the customer gets a fresh random id instead.
 */
export async function getOrCreateSession(cookieId: string | undefined, now = Date.now()): Promise<{ id: string; isNew: boolean }> {
  const found = await findSession(cookieId);
  if (found) return { id: found, isNew: false };
  return { id: await createSession(now), isNew: true };
}

export async function createSession(now = Date.now()): Promise<string> {
  const id = newSessionId();
  await getDb().insert(chatSessions).values({ id, createdAt: now, lastActiveAt: now });
  return id;
}

/** The most recent `limit` messages of a session, oldest first. */
export async function loadHistory(sessionId: string, limit: number): Promise<ChatMessage[]> {
  const rows = await getDb()
    .select({ role: chatMessages.role, content: chatMessages.content })
    .from(chatMessages)
    .where(eq(chatMessages.sessionId, sessionId))
    .orderBy(desc(chatMessages.id))
    .limit(limit);
  return rows.reverse();
}

/** All messages of a session (for showing the chat again after a page reload). */
export async function loadAll(sessionId: string): Promise<ChatMessage[]> {
  return getDb()
    .select({ role: chatMessages.role, content: chatMessages.content })
    .from(chatMessages)
    .where(eq(chatMessages.sessionId, sessionId))
    .orderBy(asc(chatMessages.id));
}

/** Saves the customer's (already masked) message and Sam's (already checked) reply in one statement. */
export async function saveTurn(sessionId: string, userText: string, reply: string, now = Date.now()): Promise<void> {
  const db = getDb();
  await db.insert(chatMessages).values([
    { sessionId, role: "user", content: userText, createdAt: now },
    { sessionId, role: "assistant", content: reply, createdAt: now },
  ]);
  await db.update(chatSessions).set({ lastActiveAt: now }).where(eq(chatSessions.id, sessionId));
}

/** Decision 15: deletes chat messages older than 30 days, and sessions idle for 30 days. */
export async function deleteOldChats(now = Date.now()): Promise<void> {
  const cutoff = now - CHAT_RETENTION_DAYS * DAY_MS;
  const db = getDb();
  await db.delete(chatMessages).where(lt(chatMessages.createdAt, cutoff));
  await db.delete(chatSessions).where(lt(chatSessions.lastActiveAt, cutoff));
}

let lastCleanup = 0;
/** Runs deleteOldChats at most once an hour (first call = server start-up). */
export async function maybeDeleteOldChats(now = Date.now()): Promise<void> {
  if (now - lastCleanup < 60 * 60 * 1000) return;
  lastCleanup = now;
  await deleteOldChats(now);
}

// Sam's settings in one place.

/** The Claude model Sam runs on. Change it here only. */
export const SAM_MODEL = "claude-sonnet-5-5";

/** Max tokens for one Sam reply. */
export const MAX_REPLY_TOKENS = 1024;

/** Max model calls in one turn (reply -> tool -> reply ...). Stops endless tool loops. */
export const MAX_TOOL_ITERATIONS = 6;

/** Anthropic client: how often the SDK retries a failed call, and how long one call may take. */
export const API_MAX_RETRIES = 2;
export const API_TIMEOUT_MS = 60_000;

/** Input limits for the chat. */
export const MAX_MESSAGES = 20; // only the last 20 messages (customer + Sam) are sent to the model
export const MAX_MESSAGE_CHARS = 2000; // one customer message
export const MAX_QUERY_CHARS = 200; // one search_store_docs query

/** Chat route limits (customer chat only; the eval runner calls askSam directly). */
export const MAX_BODY_BYTES = 16 * 1024; // one request body
export const RATE_PER_MINUTE = 10; // messages per session and per IP
export const RATE_PER_DAY = 200; // messages per session and per IP

/** Decision 15: chats are saved 30 days, then deleted. */
export const CHAT_RETENTION_DAYS = 30;

/** Store time zone. */
export const STORE_TIME_ZONE = "Asia/Dubai";

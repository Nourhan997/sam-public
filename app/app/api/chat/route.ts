import { askSam, maskSensitive, SamConfigError, SamInputError } from "@/lib/sam/index.ts";
import { MAX_BODY_BYTES, MAX_MESSAGE_CHARS, MAX_MESSAGES } from "@/lib/sam/config.ts";
import {
  BodyTooLargeError,
  SESSION_COOKIE,
  clearSessionCookie,
  clientIp,
  readBodyLimited,
  readCookie,
  sameOrigin,
  sessionCookie,
} from "@/lib/chat/http.ts";
import { createSession, findSession, loadAll, loadHistory, maybeDeleteOldChats, saveTurn } from "@/lib/chat/store.ts";
import { takeRate } from "@/lib/chat/rateLimit.ts";
import { devViewEnabled, masksFired, type DevStep, type DevStreamEvent } from "@/lib/sam/devView.ts";

// The customer chat. The browser sends ONLY the new message text; the history lives on the server (SQLite),
// keyed by a random session id in an httpOnly cookie. There is no admin, debug or settings mode for customers.
// Developer view (decision 43): ONLY when the server runs with NODE_ENV=development AND SAM_DEV_VIEW=1, POST answers
// with a stream of steps (NDJSON, one JSON object per line) ending in { type: "reply", ... }. Nothing in the request
// can turn it on; otherwise the JSON response below is unchanged.
//
//   POST   /api/chat  body: { "message": "..." }  -> { reply, handedOff, language }
//   GET    /api/chat  -> { messages } (this session's saved chat, to show it again after a reload)
//   DELETE /api/chat  -> starts a new chat (forgets the cookie; the old chat is deleted after 30 days like any other)

type ErrorCode = "bad_request" | "too_large" | "too_long" | "empty" | "rate_limited" | "unavailable";

function isHttps(request: Request): boolean {
  return request.headers.get("x-forwarded-proto") === "https" || new URL(request.url).protocol === "https:";
}

function json(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...extraHeaders } });
}

function fail(code: ErrorCode, message: string, status: number, headers: Record<string, string> = {}): Response {
  return json({ error: message, code }, status, headers);
}

export async function POST(request: Request) {
  if (!sameOrigin(request.headers)) return fail("bad_request", "Invalid request.", 403);
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return fail("bad_request", "Invalid request.", 415);
  }

  let raw: string;
  try {
    raw = await readBodyLimited(request, MAX_BODY_BYTES);
  } catch (err) {
    if (err instanceof BodyTooLargeError) return fail("too_large", "The message is too long.", 413);
    return fail("bad_request", "Invalid request.", 400);
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail("bad_request", "Invalid request.", 400);
  }
  // Only `message` is read. Any `messages` / history / "assistant" turn in the body is ignored.
  const message = (body as { message?: unknown } | null)?.message;
  if (typeof message !== "string") return fail("bad_request", "Invalid request.", 400);
  const text = message.trim();
  if (!text) return fail("empty", "Please write a message.", 400);
  if (text.length > MAX_MESSAGE_CHARS) {
    return fail("too_long", `A message can be at most ${MAX_MESSAGE_CHARS} characters.`, 400);
  }

  const secure = isHttps(request);
  try {
    // Decision 15: chats older than 30 days are deleted. A cleanup failure must not stop the chat (review M5).
    await maybeDeleteOldChats().catch(logError);

    const existing = await findSession(readCookie(request.headers.get("cookie"), SESSION_COOKIE));
    const keys = [`ip:${clientIp(request.headers)}`];
    if (existing) keys.push(`s:${existing}`);
    const rate = takeRate(keys);
    if (!rate.ok) {
      return fail("rate_limited", "Too many messages. Please wait a moment and try again.", 429, {
        "Retry-After": String(rate.retryAfterSec),
      });
    }

    const sessionId = existing ?? (await createSession());
    const cookieHeader: Record<string, string> = existing ? {} : { "Set-Cookie": sessionCookie(sessionId, secure) };

    // Masked BEFORE it is stored or sent to the model.
    const masked = maskSensitive(text);
    const history = await loadHistory(sessionId, MAX_MESSAGES - 1);

    if (devViewEnabled()) return devStream(sessionId, text, masked, history, cookieHeader);

    try {
      const result = await askSam([...history, { role: "user", content: masked }]);
      // Store only masked text: the customer's masked message and Sam's checked (also masked) reply.
      await saveTurn(sessionId, masked, result.reply);
      return json({ reply: result.reply, handedOff: result.handedOff, language: result.language }, 200, cookieHeader);
    } catch (err) {
      if (err instanceof SamInputError) return fail("bad_request", "Invalid request.", 400, cookieHeader);
      logError(err);
      return fail("unavailable", "Sam is not available right now. Please try again later.", 503, cookieHeader);
    }
  } catch (err) {
    logError(err);
    return fail("unavailable", "Sam is not available right now. Please try again later.", 503);
  }
}

/**
 * Developer view only (the gate above is already checked). Streams Sam's steps, then the checked reply.
 * The reply is the same `result.reply` the JSON path sends: it went through every check in askSam.
 */
function devStream(
  sessionId: string,
  text: string,
  masked: string,
  history: Awaited<ReturnType<typeof loadHistory>>,
  cookieHeader: Record<string, string>,
): Response {
  const encoder = new TextEncoder();
  const routeMasks = masksFired(text); // the route masked the message before askSam saw it
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (event: DevStreamEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          open = false; // the browser went away; Sam's turn still finishes and is saved
        }
      };
      const onStep = (step: DevStep) => {
        if (step.type === "received") send({ ...step, masks: [...new Set([...routeMasks, ...step.masks])] });
        else send(step);
      };
      try {
        const result = await askSam([...history, { role: "user", content: masked }], { onStep });
        await saveTurn(sessionId, masked, result.reply);
        send({ type: "reply", reply: result.reply, handedOff: result.handedOff, language: result.language });
      } catch (err) {
        if (err instanceof SamInputError) send({ type: "error", code: "bad_request", message: "Invalid request." });
        else {
          logError(err);
          send({ type: "error", code: "unavailable", message: "Sam is not available right now. Please try again later." });
        }
      } finally {
        if (open) controller.close();
      }
    },
  });
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
      ...cookieHeader,
    },
  });
}

export async function GET(request: Request) {
  const id = await findSession(readCookie(request.headers.get("cookie"), SESSION_COOKIE)).catch(() => null);
  return json({ messages: id ? await loadAll(id) : [] });
}

export async function DELETE(request: Request) {
  if (!sameOrigin(request.headers)) return fail("bad_request", "Invalid request.", 403);
  return json({ ok: true }, 200, { "Set-Cookie": clearSessionCookie(isHttps(request)) });
}

/** Logs only the error type and status, never message content or keys. */
function logError(err: unknown) {
  const status = (err as { status?: number })?.status;
  console.error(
    "Sam error:",
    err instanceof SamConfigError ? "missing API key" : ((err as Error)?.name ?? "unknown"),
    status ?? "",
  );
}

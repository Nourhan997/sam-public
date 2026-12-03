// Small HTTP helpers for the chat route (cookie, body size, client IP). Pure functions, tested offline.

export const SESSION_COOKIE = "sam_sid";
const COOKIE_MAX_AGE_SEC = 30 * 24 * 60 * 60; // decision 15: 30 days

export function readCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i === -1) continue;
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

/** httpOnly (page scripts cannot read it), SameSite=Lax (not sent on cross-site POSTs), Secure on https. */
export function sessionCookie(id: string, secure: boolean): string {
  return `${SESSION_COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE_SEC}${secure ? "; Secure" : ""}`;
}

export function clearSessionCookie(secure: boolean): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}

export class BodyTooLargeError extends Error {}

/** Reads the request body as text, stopping as soon as it is larger than `maxBytes` (does not trust Content-Length). */
export async function readBodyLimited(request: Request, maxBytes: number): Promise<string> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new BodyTooLargeError();
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new BodyTooLargeError();
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/**
 * The client IP for rate limiting. Behind a proxy, the first X-Forwarded-For address.
 * Locally there is no proxy, so every request counts as "local" (and X-Forwarded-For can be faked —
 * fine for local use; a public demo must take the IP from its own trusted proxy).
 */
export function clientIp(headers: Headers): string {
  const xff = headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim().slice(0, 64) || "local";
  return headers.get("x-real-ip")?.trim().slice(0, 64) || "local";
}

/** Blocks cross-site requests: if the browser sends an Origin, its host must be this server's host. */
export function sameOrigin(headers: Headers): boolean {
  const origin = headers.get("origin");
  if (!origin) return true; // curl / same-origin GET
  try {
    return new URL(origin).host === headers.get("host");
  } catch {
    return false;
  }
}

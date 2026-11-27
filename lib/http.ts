import { NextResponse, type NextRequest } from "next/server";
import { cookieName, session } from "./auth.ts";
import { InputError, fail, record } from "./validate.ts";
export const privateHeaders = { "Cache-Control": "private, no-store" };
export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: privateHeaders });
}
export async function user(req: NextRequest) {
  return (
    (await session(req.cookies.get(cookieName)?.value)) ||
    fail("Sign in to your workspace.", 401)
  );
}
export function sameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (
    origin &&
    origin !== new URL(req.url).origin &&
    new URL(origin).host !== req.headers.get("host")
  )
    fail("Invalid request origin.", 403);
  if (req.headers.get("sec-fetch-site") === "cross-site")
    fail("Invalid request origin.", 403);
}
export async function body(req: Request, limit: number) {
  sameOrigin(req);
  if (!req.headers.get("content-type")?.includes("application/json"))
    fail("Expected JSON.", 415);
  if (Number(req.headers.get("content-length")) > limit)
    fail("File or request is too large.", 413);
  const reader = req.body?.getReader();
  if (!reader) fail("Missing request body.");
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      fail("File or request is too large.", 413);
    }
    parts.push(value);
  }
  try {
    return record(JSON.parse(Buffer.concat(parts).toString("utf8")));
  } catch {
    return fail("Invalid JSON.");
  }
}
export function handleError(err: unknown) {
  if (err instanceof InputError)
    return json({ error: err.message }, err.status);
  if ((err as { code?: string })?.code === "23505")
    return json({ error: "This record already exists." }, 409);
  console.error(
    "Verinance request failed",
    err instanceof Error ? err.name : "unknown",
    (err as { code?: string })?.code ?? "",
  );
  return json(
    { error: "The request could not be completed. Please try again." },
    500,
  );
}

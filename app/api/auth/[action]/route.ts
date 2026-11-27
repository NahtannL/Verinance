import { NextRequest } from "next/server";
import {
  cookieName,
  login,
  logout,
  register,
  sessionSeconds,
} from "../../../../lib/auth";
import { body, handleError, json } from "../../../../lib/http";
import { fail } from "../../../../lib/validate";
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ action: string }> },
) {
  try {
    const input = await body(req, 8192);
    const { action } = await params;
    let token = "";
    if (action === "register") token = await register(input);
    else if (action === "login") token = await login(input);
    else if (action === "logout")
      await logout(req.cookies.get(cookieName)?.value);
    else fail("Unknown action.", 404);
    const res = json({ ok: true });
    res.cookies.set(cookieName, token, {
      httpOnly: true,
      sameSite: "lax",
      secure:
        process.env.NODE_ENV === "production" ||
        req.nextUrl.protocol === "https:",
      path: "/",
      maxAge: token ? sessionSeconds : 0,
    });
    return res;
  } catch (err) {
    return handleError(err);
  }
}

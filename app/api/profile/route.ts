import type { NextRequest } from "next/server";
import { readProfile, updateProfile, cookieName } from "../../../lib/auth";
import { body, user, json, handleError } from "../../../lib/http";

export async function GET(req: NextRequest) {
  try {
    return json(await readProfile((await user(req)).id));
  } catch (error) {
    return handleError(error);
  }
}
export async function POST(req: NextRequest) {
  try {
    const account = await user(req);
    return json(
      await updateProfile(
        account.id,
        req.cookies.get(cookieName)!.value,
        await body(req, 8192),
      ),
    );
  } catch (error) {
    return handleError(error);
  }
}

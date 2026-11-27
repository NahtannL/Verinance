import { NextRequest } from "next/server";
import { body, handleError, json, user } from "../../../lib/http";
import { workspace } from "../../../lib/read";
import { mutate } from "../../../lib/operations";
export async function GET(req: NextRequest) {
  try {
    const account = await user(req);
    return json(await workspace(account.id));
  } catch (err) {
    return handleError(err);
  }
}
export async function POST(req: NextRequest) {
  try {
    const account = await user(req);
    const input = await body(req, 7_100_000);
    const id = await mutate(account.id, input);
    return json(input.action === "delete-preview" ? { preview: id } : { id });
  } catch (err) {
    return handleError(err);
  }
}

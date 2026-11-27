import { NextRequest } from "next/server";
import { handleError, privateHeaders, user } from "../../../../lib/http";
import { fail, uuid } from "../../../../lib/validate";
import { db } from "../../../../lib/db";
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const account = await user(req),
      id = uuid((await params).id);
    const [file] =
      await db()`SELECT filename,mime,content FROM invoices WHERE purchase=${id} AND owner=${account.id}`;
    if (!file) fail("Invoice unavailable.", 404);
    return new Response(new Uint8Array(file.content), {
      headers: {
        ...privateHeaders,
        "Content-Type": file.mime,
        "Content-Disposition":
          "attachment; filename*=UTF-8''" +
          encodeURIComponent(file.filename).replace(
            /['()*]/g,
            (c) => "%" + c.charCodeAt(0).toString(16),
          ),
      },
    });
  } catch (err) {
    return handleError(err);
  }
}

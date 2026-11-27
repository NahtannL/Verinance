import { redirect } from "next/navigation";
import { hasErrors, today } from "../lib/model";
import { cookies } from "next/headers";
import { session, cookieName } from "../lib/auth";
import { workspace } from "../lib/read";
import { sampleWorkspace } from "../lib/sample";
import type { Section } from "../lib/sections";
import Shell from "./Shell";
export default async function WorkspacePage({
  section,
  recordId,
}: {
  section: Section;
  recordId?: string;
}) {
  const account = await session((await cookies()).get(cookieName)?.value);
  const year = Number(today().slice(0, 4));
  const data = account ? await workspace(account.id) : sampleWorkspace(year);
  if (section === "errors" && !hasErrors(data)) redirect("/");
  const linked =
    section === "inventory"
      ? data.products.find((p) => p.id === recordId)?.id
      : data.orders.find(
          (o) =>
            o.id === recordId &&
            section === (o.kind === "purchase" ? "suppliers" : "purchasers"),
        )?.id;
  return (
    <Shell
      key={JSON.stringify([account?.id, section, linked])}
      linked={linked}
      section={section}
      initialData={data}
      name={account?.name || null}
      year={year}
    />
  );
}

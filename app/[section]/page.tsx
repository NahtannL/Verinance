import { notFound, redirect } from "next/navigation";
import WorkspacePage from "../../components/WorkspacePage";
import { sections, type Section } from "../../lib/sections";
export default async function Page({
  params,
  searchParams,
}: {
  searchParams: Promise<{ order?: string; item?: string }>;
  params: Promise<{ section: string }>;
}) {
  const { section } = await params;
  const query = await searchParams;
  const aliases: Record<string, string> = {
    stock: "inventory",
    purchases: "suppliers",
    sales: "purchasers",
  };
  if (Object.hasOwn(aliases, section)) {
    const key = section === "stock" ? "item" : "order";
    redirect(
      "/" +
        aliases[section] +
        (typeof query[key] === "string"
          ? "?" + key + "=" + encodeURIComponent(query[key])
          : ""),
    );
  }
  if (!Object.hasOwn(sections, section) || section === "dashboard") notFound();
  return (
    <WorkspacePage
      section={section as Section}
      recordId={section === "inventory" ? query.item : query.order}
    />
  );
}

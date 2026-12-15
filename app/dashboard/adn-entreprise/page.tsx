import { redirect } from "next/navigation";

// Old bookmarks open the corresponding section of the shared workspace.
export default async function BusinessProfileRedirect({ searchParams }: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const { tab } = await searchParams;
  if (tab === "analysis" || tab === "documents") redirect("/dashboard/personnalisation?section=analysis");
  if (tab === "identity" || tab === "activity" || tab === "audience" || tab === "local")
    redirect(`/dashboard/personnalisation?section=company&tab=${tab}`);
  redirect("/dashboard/personnalisation?section=company");
}

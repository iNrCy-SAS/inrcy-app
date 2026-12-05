import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createSupabaseServer } from "@/lib/supabaseServer";
import { getDirectSignupMetadata, isDirectSignupPaid } from "@/lib/directSignupPolicy";
import { loadOrRepairDirectSignupSubscription } from "@/lib/directSignupServer";
import { withBasicNavigation } from "@/lib/basicNavigation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Votre abonnement iNrCy", robots: { index: false, follow: false } };

/** Old activation and Stripe return links resume the Basic panel over the dashboard. */
export default async function ActivateAccountPage({ searchParams }: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.auth.getUser();
  const user = data.user;
  if (error || !user) redirect(withBasicNavigation("/login", true));
  if (!getDirectSignupMetadata(user.app_metadata)) redirect("/dashboard");
  const subscription = await loadOrRepairDirectSignupSubscription(user);
  if (isDirectSignupPaid(subscription)) redirect("/dashboard");
  const params = await searchParams;
  const checkout = params?.checkout === "success" || params?.checkout === "cancel" ? params.checkout : null;
  redirect(checkout ? `/dashboard?checkout=${checkout}` : "/dashboard");
}

import "server-only";

/** Call only with the verified active establishment. Never inherit another account's grant. */
export async function hasAccountAccountingAccess(accountId: string | null | undefined): Promise<boolean> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || !accountId || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(accountId)) return false;
  try {
    const endpoint = new URL("/rest/v1/accounting_access_grants", url);
    endpoint.searchParams.set("select", "account_id");
    endpoint.searchParams.set("account_id", `eq.${accountId}`);
    const response = await fetch(endpoint, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      cache: "no-store",
      signal: AbortSignal.timeout(3500),
    });
    if (!response.ok) return false;
    const grants: unknown = await response.json();
    return Array.isArray(grants) && grants.length === 1 && grants[0]?.account_id === accountId;
  } catch {
    return false;
  }
}

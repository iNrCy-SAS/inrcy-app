import type { SupabaseClient } from "@supabase/supabase-js";

export type IntegrationTokenRefreshSnapshot = {
  id?: unknown;
  access_token_enc?: unknown;
  refresh_token_enc?: unknown;
  status?: unknown;
};

export class IntegrationTokenRefreshPersistenceError extends Error {
  readonly code: "storage_unavailable" | "connection_changed";

  constructor(code: "storage_unavailable" | "connection_changed") {
    super(code === "connection_changed"
      ? "La connexion a changé pendant son renouvellement. Réessayez."
      : "Impossible de sauvegarder le renouvellement de la connexion. Réessayez.");
    this.name = "IntegrationTokenRefreshPersistenceError";
    this.code = code;
  }
}

/** Save only against the credential snapshot used for the provider request.
 * A refresh may not overwrite a newer connection, nor be reported as durable
 * when UPDATE silently matched no row. Errors deliberately omit DB details.
 */
export async function persistIntegrationTokenRefresh({
  supabase,
  userId,
  snapshot,
  patch,
  provider,
  source,
  product,
}: {
  supabase: Pick<SupabaseClient, "from">;
  userId: string;
  snapshot: IntegrationTokenRefreshSnapshot;
  patch: Record<string, unknown>;
  provider?: string;
  source?: string;
  product?: string;
}): Promise<void> {
  const id = typeof snapshot.id === "string" ? snapshot.id.trim() : "";
  if (!userId || (!id && !(provider && source && product))) {
    throw new IntegrationTokenRefreshPersistenceError("connection_changed");
  }

  try {
    let update = supabase.from("integrations").update(patch).eq("user_id", userId);
    if (id) update = update.eq("id", id);
    if (provider) update = update.eq("provider", provider);
    if (source) update = update.eq("source", source);
    if (product) update = update.eq("product", product);
    for (const column of ["access_token_enc", "refresh_token_enc"] as const) {
      const value = typeof snapshot[column] === "string" ? snapshot[column] : null;
      update = value === null ? update.is(column, null) : update.eq(column, value);
    }
    if (typeof snapshot.status === "string") update = update.eq("status", snapshot.status);
    // A competing reconnect can legitimately match zero rows. Request an
    // array so PostgREST returns [] instead of a singular-resource 406.
    const { data, error } = await update.select("id");
    if (error || !Array.isArray(data)) throw new IntegrationTokenRefreshPersistenceError("storage_unavailable");
    if (data.length === 0) throw new IntegrationTokenRefreshPersistenceError("connection_changed");
    const savedId = data[0]?.id;
    if (data.length !== 1 || typeof savedId !== "string" || !savedId.trim() || (id && savedId !== id)) {
      throw new IntegrationTokenRefreshPersistenceError("storage_unavailable");
    }
  } catch (error) {
    if (error instanceof IntegrationTokenRefreshPersistenceError) throw error;
    throw new IntegrationTokenRefreshPersistenceError("storage_unavailable");
  }
}

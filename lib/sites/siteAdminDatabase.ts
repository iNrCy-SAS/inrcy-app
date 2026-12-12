import "server-only";
import { supabaseAdmin as publicDatabase } from "@/lib/supabaseAdmin";
import { isSiteAdminPilotAccount } from "./siteAdminPilotPrincipal";

export const SITE_ADMIN_DATABASE_SCHEMA = "site_admin_pilot";
const professionalCreationRpc = new Set([
  "site_creation_draft_read","site_creation_draft_save","site_base_import_claim","site_base_project_assert","site_base_revision_authorize",
  "site_generation_journal_begin","site_generation_journal_step","site_generation_journal_complete","site_generation_journal_peek",
  "site_generation_journal_read","site_generation_journal_abandon_claim","site_generation_journal_resolve",
  "site_generation_pipeline_open","site_generation_pipeline_stage","site_generation_progress",
]);

/** Server-only routing for the new Sites modules. Shared account/media/credit
 * identifiers keep their original public client and authorization behavior. */
export function createSiteAdminDatabase<T extends { schema(name: string): unknown }>(client: T): T {
  const isolated = client.schema(SITE_ADMIN_DATABASE_SCHEMA) as object;
  return new Proxy(client, {
    get(target, property) {
      if (property === "from" || property === "rpc") {
        return (name: string, ...args: unknown[]) => {
          const accountId = (args[0] as {p_account_id?: unknown} | null)?.p_account_id;
          const professional = property === "rpc" && professionalCreationRpc.has(name) && typeof accountId === "string" && !isSiteAdminPilotAccount(accountId);
          const database = !professional && /^site_[a-z0-9_]+$/u.test(name) ? isolated : target;
          const method = Reflect.get(database, property) as (name: string, ...args: unknown[]) => unknown;
          return method.call(database, professional ? "inrcy_pro_" + name : name, ...args);
        };
      }
      const value = Reflect.get(target, property, target) as unknown;
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export const siteAdminDatabase = createSiteAdminDatabase(publicDatabase);

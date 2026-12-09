import "server-only";
import { supabaseAdmin as publicDatabase } from "@/lib/supabaseAdmin";

export const SITE_ADMIN_DATABASE_SCHEMA = "site_admin_pilot";

/** Server-only routing for the new Sites modules. Shared account/media/credit
 * identifiers keep their original public client and authorization behavior. */
export function createSiteAdminDatabase<T extends { schema(name: string): unknown }>(client: T): T {
  const isolated = client.schema(SITE_ADMIN_DATABASE_SCHEMA) as object;
  return new Proxy(client, {
    get(target, property) {
      if (property === "from" || property === "rpc") {
        return (name: string, ...args: unknown[]) => {
          const database = /^site_[a-z0-9_]+$/u.test(name) ? isolated : target;
          const method = Reflect.get(database, property) as (name: string, ...args: unknown[]) => unknown;
          return method.call(database, name, ...args);
        };
      }
      const value = Reflect.get(target, property, target) as unknown;
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export const siteAdminDatabase = createSiteAdminDatabase(publicDatabase);

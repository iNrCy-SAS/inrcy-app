import { createClient } from "@supabase/supabase-js";
import { reconcileEpidemicPublication } from "../lib/epidemicReplay.ts";

const [userId, publicationId, channel, flag, ...rest] = process.argv.slice(2);
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!userId || !publicationId || !channel || (flag !== undefined && flag !== "--apply") || rest.length) {
  console.error("Usage: reconcile-epidemic.mts <account_uuid> <publication_uuid> <channel> [--apply]");
  process.exitCode = 1;
} else if (!url || !key || !url.startsWith("https://")) {
  console.error("Missing server-side Supabase settings.");
  process.exitCode = 1;
} else {
  try {
    const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const result = await reconcileEpidemicPublication(db, { userId, publicationId, channel, apply: flag === "--apply" });
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error instanceof Error && /^epidemic_[a-z_]+$/.test(error.message) ? error.message : "epidemic_reconciliation_failed");
    process.exitCode = 1;
  }
}

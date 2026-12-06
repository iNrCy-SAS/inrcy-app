import assert from "node:assert/strict";
import { LOCAL_HARNESS_ROLE } from "../../../scripts/sql-baseline/replay.mjs";

export const SYNTHETIC = {
  userA: "10000000-0000-4000-8000-000000000001", userB: "10000000-0000-4000-8000-000000000002",
  accountA: "20000000-0000-4000-8000-000000000001", accountB: "20000000-0000-4000-8000-000000000002",
  contactA: "30000000-0000-4000-8000-000000000001", contactB: "30000000-0000-4000-8000-000000000002",
  tokenId: "40000000-0000-4000-8000-000000000001", tokenHash: "a".repeat(64),
};
const q = name => '"' + name.replaceAll('"', '""') + '"';
export async function administrator(db) {
  await db.exec(`RESET ROLE; SET SESSION AUTHORIZATION ${q(LOCAL_HARNESS_ROLE)};`);
}
export async function asRole(db, role, user, action, extraClaims = {}) {
  assert.ok(["anon", "authenticated", "service_role"].includes(role));
  await administrator(db);
  await db.exec(`SET SESSION AUTHORIZATION authenticator; SET ROLE ${q(role)};`);
  await db.query("SELECT set_config('request.jwt.claims',$1,false),set_config('request.jwt.claim.sub',$2,false),set_config('request.jwt.claim.role',$3,false)",
    [JSON.stringify({ ...extraClaims, role, ...(user ? { sub: user } : {}) }), user ?? "", role]);
  try { return await action(); } finally { await administrator(db); }
}
export async function seedSyntheticTenants(db, snapshot) {
  await administrator(db);
  const targets = ["auth.users", "public.inrcy_accounts", "public.inrcy_account_members", "public.profiles", "public.crm_contacts"];
  await db.exec("BEGIN;");
  try {
    // Fixture preparation is not an Auth signup test. In particular, never
    // invoke the captured new-user HTTP notification trigger.
    for (const target of targets) await db.exec(`ALTER TABLE ${target} DISABLE TRIGGER USER;`);
    for (const [user, account, contact, label] of [
      [SYNTHETIC.userA, SYNTHETIC.accountA, SYNTHETIC.contactA, "A"],
      [SYNTHETIC.userB, SYNTHETIC.accountB, SYNTHETIC.contactB, "B"],
    ]) {
      await db.query("INSERT INTO auth.users(id,email,confirmation_sent_at,recovery_sent_at,raw_user_meta_data,raw_app_meta_data) VALUES($1,$2,now(),now(),'{}','{}')", [user, `synthetic-${label.toLowerCase()}@example.invalid`]);
      await db.query("INSERT INTO public.inrcy_accounts(id,display_name,created_by_auth_user_id) VALUES($1,$2,$3)", [account, "Synthetic account " + label, user]);
      await db.query("INSERT INTO public.inrcy_account_members(auth_user_id,account_id,role,is_default) VALUES($1,$2,'owner',true)", [user, account]);
      await db.query("INSERT INTO public.profiles(user_id,first_name,role) VALUES($1,$2,'user')", [account, "Synthetic " + label]);
      await db.query("INSERT INTO public.crm_contacts(id,user_id,first_name) VALUES($1,$2,$3)", [contact, account, "Synthetic contact " + label]);
    }
    await db.query("INSERT INTO auth.one_time_tokens(id,user_id,token_type,token_hash,relates_to,expires_at) VALUES($1,$2,'confirmation_token',$3,'synthetic-a@example.invalid',now()+interval '24 hours')", [SYNTHETIC.tokenId, SYNTHETIC.userA, SYNTHETIC.tokenHash]);
    for (const trigger of snapshot.triggers.filter(item => targets.includes(item.schema + "." + item.relation))) {
      const state = trigger.enabled === "D" ? "DISABLE" : "ENABLE" + (trigger.enabled === "A" ? " ALWAYS" : trigger.enabled === "R" ? " REPLICA" : "");
      await db.exec(`ALTER TABLE ${q(trigger.schema)}.${q(trigger.relation)} ${state} TRIGGER ${q(trigger.name)};`);
    }
    await db.exec("COMMIT;");
  } catch (error) { await db.exec("ROLLBACK;"); throw error; }
  return { syntheticUsers: 2, syntheticAccounts: 2, syntheticContacts: 2, customerRowsImported: 0, authEmailsOrHttpRequests: 0 };
}

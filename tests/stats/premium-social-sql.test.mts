import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { VISIBILITY_INDEX_CHANNELS } from "../../lib/inrstats/visibilityIndexModel.ts";

const account = "c1111111-1111-4111-8111-111111111111";
const owner = "e2222222-2222-4222-8222-222222222222";
const sql = (name: string) => readFileSync("supabase/migrations/" + name + ".sql", "utf8");

test("Bluesky is available on every plan, other Premium channels remain account-bound for schedules and 14–17-row visibility snapshots", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.profiles(user_id uuid primary key, role text);
    create table public.inrcy_accounts(id uuid primary key);
    create table public.inrcy_account_members(account_id uuid, auth_user_id uuid, role text, is_default boolean);
    create table public.inrcy_account_subscriptions(account_id uuid, auth_user_id uuid, plan text, status text, start_date date, end_date date);
    create table public.subscriptions(user_id uuid, plan text, status text, start_date date, end_date date);
    insert into public.inrcy_accounts values ('${account}');
    insert into public.inrcy_account_members values ('${account}', '${owner}', 'owner', false);
    insert into public.subscriptions values ('${owner}', 'Premium', 'active', null, null);
  `);
  for (const table of ["ACTIONS", "SCHEDULED_ACTIONS"]) {
    const ddl = readFileSync("ops/SUPABASE_INR_AGENT_" + table + ".sql", "utf8");
    const schema = ddl.match(/create table if not exists public\.inr_agent_\w+ \([\s\S]*?\n\);/)?.[0];
    assert.ok(schema);
    await db.exec(schema.replaceAll("references auth.users(id) on delete cascade", ""));
  }
  await db.exec(sql("20261024161645_inrstats_visibility_snapshots").split("create or replace function public.claim_")[0]);
  await db.exec(sql("20261024174733_inrstats_retroactive_visibility_rewards").split("create or replace function")[0]);
  await db.exec(sql("20261019211214_agent_empty_channel_review"));
  const migration = sql("20261213232850_premium_social_channels");
  const entitled = async () => (await db.query<{ allowed: boolean }>(
    "select public.inrcy_has_premium_social($1) as allowed", [account])).rows[0].allowed;
  const keys: string[] = ["all", ...VISIBILITY_INDEX_CHANNELS];
  const standard = keys.filter(key => key !== "bluesky" && key !== "snapchat" && key !== "dailymotion");
  // PGlite can report the same millisecond twice. The SQL correctly ignores
  // equal or older observations, so make these independent captures ordered.
  let observedAt = 0;
  async function capture(channels: string[]) {
    observedAt = Math.max(Date.now(), observedAt + 1);
    const rows = channels.map(channel_key => ({ channel_key, score: 0, inputs: {} }));
    return (await db.query<{ affected: number }>(
      "select public.record_inrstats_visibility_snapshot($1, $3::timestamptz, null, $2::jsonb) as affected",
      [account, JSON.stringify(rows), new Date(observedAt).toISOString()])).rows[0].affected;
  }
  const bluesky = [...standard, "bluesky"];
  assert.equal(await capture(standard), 14, "deployed worker and original function");
  await assert.rejects(() => capture(bluesky), /invalid_channel_set/);
  await db.exec(migration);
  await db.exec(migration);
  assert.equal(await entitled(), false, "A different establishment cannot borrow the owner's legacy contract");
  const released = [...standard, "snapchat", "bluesky"];
  assert.equal(await capture(standard), 14);
  await assert.rejects(() => capture(bluesky), /invalid_channel_set/);
  await assert.rejects(() => capture(released), /invalid_channel_set/);
  await assert.rejects(() => capture(keys), /invalid_channel_set/);
  await assert.rejects(() => capture([...standard.slice(0, -1), "snapchat"]), /invalid_channel_set/);
  await db.exec("update inrcy_account_members set is_default = true");
  assert.equal(await entitled(), true);
  await db.exec(`insert into inrcy_account_subscriptions values ('${account}', '${owner}', 'Premium', 'canceled', null, null)`);
  assert.equal(await entitled(), false, "Canceled account contract overrides legacy Premium");
  async function checkAccess(channels: string[]) {
    const result = await db.query<{ selection: string; schedule: string }>(`
      select public.inrcy_set_agent_publication_channels($1,$2,$3::text[],now())->>'outcome' as selection,
        public.inrcy_confirm_editorial_publication_schedule($2,$1,$4::jsonb)->>'outcome' as schedule`,
      [account, owner, channels, JSON.stringify([{ channels }])]);
    return result.rows[0];
  }
  const denied = { selection: "premium_required", schedule: "premium_required" };
  for (const channel of ["bluesky", "snapchat", "dailymotion"]) {
    assert.deepEqual(await checkAccess([channel]), denied);
  }

  const allPlans = sql("20261218095723_bluesky_all_plans");
  await db.exec(allPlans);
  await db.exec(allPlans);
  for (const plan of ["Basique", "Standard"]) {
    await db.query("update inrcy_account_subscriptions set plan=$1, status='active'", [plan]);
    assert.equal(await entitled(), false);
    assert.equal(await capture(standard), 14, "legacy worker during rollout");
    assert.equal(await capture(bluesky), 15);
    await assert.rejects(() => capture([...bluesky.slice(1), "bluesky"]), /invalid_channel_set/);
    // With no matching action, reaching the lookup proves both access checks passed.
    assert.deepEqual(await checkAccess(["facebook", "bluesky"]), { selection: "not_found", schedule: "not_found" });
    for (const restricted of ["snapchat", "dailymotion"]) {
      await assert.rejects(() => capture([...bluesky, restricted]), /invalid_channel_set/);
      assert.deepEqual(await checkAccess(["bluesky", restricted]), denied);
    }
  }
  await db.exec("update inrcy_account_subscriptions set plan = 'Founder', status = 'active'");
  assert.equal(await entitled(), false);
  await db.exec("update inrcy_account_subscriptions set plan = 'iNrCy Premium', end_date = (now() at time zone 'UTC')::date - 1");
  assert.equal(await entitled(), false);
  await db.exec("update inrcy_account_subscriptions set end_date = (now() at time zone 'UTC')::date");
  assert.equal(await entitled(), true);
  assert.equal(await capture(bluesky), 15);
  assert.equal(await capture(standard), 14, "a deployed worker can still submit a standard set after a Premium capture");
  assert.equal(await capture([...bluesky, "dailymotion"]), 16);
  assert.equal(await capture(released), 16);
  await assert.rejects(() => capture([...bluesky.slice(1), "snapchat"]), /invalid_channel_set/);
  await assert.rejects(() => capture([...bluesky, "fake"]), /invalid_channel_set/);
  await assert.rejects(() => capture([...standard.slice(0, -1), "snapchat", "bluesky"]), /invalid_channel_set/);
  await assert.rejects(() => capture([...standard, "snapchat", "dailymotion"]), /invalid_channel_set/);
  await assert.rejects(() => capture([...standard, "snapchat"]), /invalid_channel_set/);
  assert.equal(await capture(keys), 17);
  await assert.rejects(() => capture([...keys.slice(0, -1), "bluesky"]), /invalid_channel_set/);
  const addChannel = async (channel: string, preparation: unknown, confirm = false) => (await db.query<{ outcome: string }>(
    `select public.inrcy_set_agent_publication_channels($1,$2,array['facebook',$3],
      (select updated_at from public.inr_agent_actions where id=$2),null,$4::jsonb,null,$5)->>'outcome' as outcome`,
    [account,owner,channel, preparation === null ? null : JSON.stringify(preparation),confirm])).rows[0].outcome;
  await db.query(`insert into public.inr_agent_actions(id,user_id,automation_key,action_type,target_tool,title,target_channels,payload,status)
    values ($1,$2,'publish','publication','booster','Post',array['facebook'],'{"selectedChannels":["facebook"]}','validated')`, [owner, account]);
  const story = { channel: "snapchat", post: { content: "" }, mediaModeByChannel: "images", imagesByChannel: [{ id: "image" }] };
  assert.equal(await addChannel("snapchat", { ...story, imagesByChannel: [] }), "invalid_preparation");
  assert.equal(await addChannel("snapchat", { ...story, snapchatMode: "spotlight" }), "invalid_preparation");
  assert.equal(await addChannel("snapchat", story), "saved");
  assert.equal(await addChannel("snapchat", null, true), "saved");
  await db.exec("update inrcy_account_subscriptions set plan = 'Standard'");
  assert.equal(await addChannel("bluesky", story), "premium_required");
  assert.equal(await addChannel("bluesky", { ...story, channel: "bluesky" }), "saved");
  assert.equal(await addChannel("bluesky", null, true), "saved");
  await db.exec("update inrcy_account_subscriptions set plan = 'iNrCy Premium'");
  assert.equal(await addChannel("instagram", { ...story, channel: "instagram" }), "invalid_preparation");
  const movie = { channel:"dailymotion", post: { title: "Test", content:"Vidéo" }, mediaModeByChannel:"video", videoByChannel:{ id:"video" } };
  assert.equal(await addChannel("dailymotion", { ...story, channel:"dailymotion" }), "invalid_preparation");
  assert.equal(await addChannel("dailymotion", movie), "saved");
  assert.equal(await addChannel("dailymotion", null, true), "dailymotion_audience_required");
  await db.exec("update inr_agent_actions set payload = payload || '{\"dailymotionForKids\":false}'::jsonb");
  assert.equal(await addChannel("dailymotion", null, true), "saved");
  // Removing Premium must not turn a Founder plan, a staff role or an admin's
  // secondary establishment into a platform admin account.
  await db.exec(`update inrcy_account_subscriptions set plan = 'Founder';
    insert into profiles values ('${owner}', 'admin'), ('${account}', 'admin');`);
  assert.equal(await entitled(), false, "owner operates another establishment");
  await db.exec(`update inrcy_account_members set auth_user_id = '${account}', is_default = false;
    update inrcy_account_subscriptions set auth_user_id = '${account}'`);
  assert.equal(await entitled(), false, "not the primary establishment");
  await db.exec("update inrcy_account_members set is_default = true");
  assert.equal(await entitled(), true);
  assert.equal(await capture(bluesky), 15);
  assert.equal(await capture(released), 16);
  await db.exec(`insert into inrcy_account_members values ('${account}', '${owner}', 'owner', false)`);
  assert.equal(await entitled(), false, "ambiguous owner");
  await db.exec(`delete from inrcy_account_members where auth_user_id='${owner}'`);
  for (const role of ["staff", "reviewer", "user"]) {
    await db.query("update profiles set role=$1 where user_id=$2", [role, account]);
    assert.equal(await entitled(), false, role);
    await assert.rejects(() => capture(released), /invalid_channel_set/);
  }
  const grants = await db.query<{ allowed: boolean }>("select has_function_privilege('authenticated', 'public.inrcy_has_premium_social(uuid)', 'execute') allowed");
  assert.equal(grants.rows[0].allowed, false);
});

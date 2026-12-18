import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { isBubbleEnabled, type AppBubbleKey } from "../../lib/bubbleAccess.ts";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import { normalizeChannelPublicUrl } from "../../lib/channelPublicUrl.ts";
import { filterMetaPilotItems, filterMetaPilotPayload, isMetaPilotChannelVisible } from "../../lib/metaChannelUiAccess.ts";

const initialSnapchatEnabled = process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
test.beforeEach(() => {
  process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED = "true";
});
test.afterEach(() => {
  if (initialSnapchatEnabled === undefined) delete process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
  else process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED = initialSnapchatEnabled;
});

function setDailymotion(t: TestContext, enabled: boolean) {
  const previous = process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED;
  if (enabled) process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED = "true";
  else delete process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED;
  t.after(() => {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED;
    else process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED = previous;
  });
}

const account = "10000000-0000-4000-8000-000000000001";
const actor = "20000000-0000-4000-8000-000000000001";
const urls = { dailymotion: "https://www.dailymotion.com/atelier", bluesky: "https://bsky.app/profile/atelier.example", snapchat: "https://www.snapchat.com/add/atelier" };
const channels = ["bluesky", "snapchat", "dailymotion"] as const;
type Row = Record<string, unknown>;
const req = (body: Row) => new Request("https://app.example.org", { method:"PATCH", headers:{"content-type":"application/json"}, body: JSON.stringify(body) });

test("Public links are canonical HTTPS profiles and exclude unrelated paths, credentials and referral parameters", () => {
  for (const key of channels) {
    const url = urls[key];
    assert.deepEqual(normalizeChannelPublicUrl(key, url + "/?share_id=private#tracking"), {ok:true, url, comparisonKey:url});
    for (const candidate of [url + "/post/abc", url.replace("https:", "http:"), url.replace("https://", "https://user@"), url.replace(".com/", ".com:555/").replace(".app/", ".app:555/"), url.replace(".com/", ".com.evil.org/").replace(".app/", ".app.evil.org/")]) {
      assert.equal(normalizeChannelPublicUrl(key,candidate).ok,false,candidate);
    }
  }
  for (const invalid of ["invalid","did:plc:x","wrong..example","192.0.2.1","-invalid.test","foo%2Fbar.example"]) {
    assert.equal(normalizeChannelPublicUrl("bluesky","https://bsky.app/profile/" + invalid).ok,false,invalid);
  }
  assert.equal(normalizeChannelPublicUrl("bluesky","https://bsky.app/profile/did:plc:abcdefghijklmnopqrstuvwx").ok,true);
  assert.equal(normalizeChannelPublicUrl("bluesky","https://bsky.app/profile/did:web:atelier.example").ok,true);
});

function fixture(authUserId = actor, xChannelAccess = false, publicAnalytics = false, adminOwner = false) {
  let premium = false, enabled = true, edition = "premium";
  const writes: Row[] = [];
  const socialChecks: unknown[][] = [];
  let revision = 0;
  let settings: Row = { inrBadgeShareSettings:{ snapchat:false, bluesky:true, threads:false }, other:"preserved" };
  const events = ["facebook",...channels,...(publicAnalytics ? ["x"] : [])].map(key => ({event_type:"action_click", action_key:key, created_at:new Date().toISOString()}));
  const db = { from(table: string) {
    const filters = new Map<string,unknown>();
    let patch: Row | null = null;
    const query = {
      select(){return query;}, order(){return query;}, gte(){return query;},
      limit(){
        if (table === "inrbadge_events") return Promise.resolve({ data:events });
        if (table === "app_events") return Promise.resolve({ data: events.map(row => ({ type: row.event_type, payload: { actionKey: row.action_key }, created_at: row.created_at })) });
        return query;
      },
      or(condition: string) {
        const match = /^payload->>actionKey\.is\.null,payload->>actionKey\.not\.in\.\(([^)]+)\)$/.exec(condition);
        assert.ok(match);
        filters.set("hidden", match[1].split(","));
        return query;
      },
      get count() {
        const hidden = (filters.get("hidden") || []) as string[];
        return events.filter(row => row.event_type === filters.get("type") && !hidden.includes(row.action_key)).length;
      },
      eq(key:string,value:unknown){ filters.set(key,value);return query;},
      update(value:Row){patch=value;return query;},
      async insert(value:Row){writes.push(value);return {error:null};},
      async upsert(value:Row){assert.equal(value.user_id,account);settings=value.settings as Row;writes.push(value);return {error:null};},
      async maybeSingle() {
        assert.equal(filters.get("user_id"),account);
        if(table==="integrations") {
          if(patch) {
            assert.equal(filters.get("id"),"integration");
            assert.equal(filters.get("updated_at"),"version");
            writes.push(patch);
          } else {
            assert.equal(filters.get("provider"),filters.get("source"));
            assert.equal(filters.get("provider"),filters.get("product"));
          }
          return {data:{id:"integration",updated_at:"version",meta:{identity:"unchanged"}}};
        }
        assert.equal(table,"pro_tools_configs");
        if (patch) {
          assert.equal(filters.get("updated_at"), revision);
          settings = patch.settings as Row;
          writes.push(patch);
          revision++;
          return { data: { user_id: account } };
        }
        return {data:{settings,updated_at:revision}};
      },
    };
    return query;
  } };
  const load = runtimeModules({
    "next/server": { NextResponse: { json: Response.json } },
    "@/lib/requireUser": { requireUser: async () => ({ supabase:db, activeUserId:account, authUserId, user:{id:authUserId} }) },
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/observability/logger": { log:{warn() {}} },
    "@/lib/statsCache": { clearAllToolCaches: async () => {} },
    "@/lib/sitePresenceSync": {},
    "@/lib/metaChannelRolloutServer": { isMetaChannelPilotEnabledForActorAndAccount: async () => false, isMetaChannelPilotEnabledForAccount:async () => false },
    "@/lib/apiUserFacingErrors": { jsonUserFacingError: (error: Error) => { throw error; } },
    "@/lib/dashboardEditionServer": { getDashboardEditionForAuthUser: async () => edition, getDashboardEditionForAccountId: async () => edition },
    "@/lib/xChannelAccess": { hasXChannelAccess: async (id: string, user: string) => {
      assert.equal(id, account);
      assert.equal(user, publicAnalytics ? undefined : authUserId);
      return xChannelAccess;
    } },
    "@/lib/inrSearchEligibility": {},
    "@/lib/appBubbleAccessServer": { isAppBubbleEnabledForUser: async (_db: unknown, _id: string, key: AppBubbleKey) => isBubbleEnabled({ [key]: enabled }, key) },
    "@/lib/premiumSocialAccess": { hasSnapchatAccess: async (id: string, actorId?: string) => {
      assert.equal(id, account);
      if (actorId !== undefined) assert.equal(actorId, authUserId);
      return premium && (process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED === "true" || (adminOwner && (actorId === undefined || actorId === account)));
    }, hasPremiumSocialAccess: async (id:string, ...rest: unknown[]) => {
      socialChecks.push([id, ...rest]);
      assert.equal(id,account);
      return Array.isArray(rest[0]) && rest[0].length === 1 && rest[0][0] === "bluesky" || premium;
    } },
    "@/lib/channelConnectionState": { getChannelConnectionStates: async (_db:unknown,id:string) => {
      assert.equal(id,account);
      return Object.fromEntries(channels.map(channel => [channel,{ premiumSocialAccess:premium,connected:enabled,profile_url:urls[channel] }]));
    } },
  });
  return { load,db,writes,socialChecks,settings:()=>settings,grant:(value:boolean)=>{premium=value;},enable:(value:boolean)=>{enabled=value;},edition:(value:string)=>{edition=value;} };
}

test("Direct profile writes require the active account, contract and enabled bubble, preserving identity metadata",async t => {
  setDailymotion(t, true);
  for(const channel of channels) {
    const f=fixture();
    const {PATCH}=f.load<typeof import("../../app/api/integrations/channel-public-url/route.ts")>("app/api/integrations/channel-public-url/route.ts");
    const input={channel,url:urls[channel]};
    assert.equal((await PATCH(req({...input,accountId:actor}))).status,409);
    if (channel !== "bluesky") assert.equal((await PATCH(req({...input,premium:true}))).status,403);
    f.grant(channel !== "bluesky"); f.enable(false);
    assert.equal((await PATCH(req(input))).status,403);
    f.enable(true);
    assert.equal((await PATCH(req({...input,target:"organization"}))).status,400);
    assert.equal((await PATCH(req({...input,url:"https://other.example.org"}))).status,400);
    assert.equal(f.writes.length,0);
    assert.equal((await PATCH(req(input))).status,200);
    assert.deepEqual(f.writes[0].meta,{identity:"unchanged",profile_url:urls[channel]});
    assert.equal((f.settings()[channel] as Row).profileUrl,urls[channel]);
    assert.equal(f.settings().other,"preserved");
  }
});

test("Badge settings hide inaccessible channels, preserve dormant preferences and accept only explicit authorized changes", async () => {
  const f=fixture();
  const badge=f.load<typeof import("../../app/api/inrbadge/settings/route.ts")>("app/api/inrbadge/settings/route.ts");
  const read=async()=> (await (await badge.GET()).json()).settings;
  const patch=async(settings:Row)=> (await (await badge.PATCH(req({settings}))).json()).settings;
  assert.equal((await read()).snapchat,undefined);
  assert.equal((await patch({ snapchat:true, bluesky:false })).bluesky,false);
  assert.equal((f.settings().inrBadgeShareSettings as Row).bluesky,false);
  assert.equal((f.settings().inrBadgeShareSettings as Row).snapchat,false);
  f.grant(true);
  assert.equal((await read()).snapchat,false);
  const changed=await patch({ snapchat:true,bluesky:false });
  assert.equal(changed.snapchat,true);
  assert.equal(changed.bluesky,false);
  assert.equal((await patch({facebook:true})).bluesky,false);
  f.edition("standard");
  assert.equal((await read()).bluesky,false);
  delete f.settings().inrBadgeShareSettings;
  await patch({facebook:true,bluesky:true});
  const legacy=f.settings().inrBadgeShareSettings as Row;
  assert.equal(legacy.bluesky, true);
  assert.equal("snapchat" in legacy, false);
});

test("Badge allows Bluesky on all plans and keeps Snapchat restricted to Premium actors with the active account grant", async () => {
  for (const [edition, authId, granted] of [
    ["premium", account, true],
    ["premium", account, false],
    ["premium", actor, false],
    ["premium", actor, true],
    ["basic", account, true],
    ["standard", account, true],
    ["founder", account, true],
  ] as const) {
    const allowed = edition === "premium" && granted;
    const f = fixture(authId);
    f.edition(edition);
    f.grant(granted);
    const badge = f.load<typeof import("../../app/api/inrbadge/settings/route.ts")>("app/api/inrbadge/settings/route.ts");
    const read = (await (await badge.GET()).json()).settings;
    assert.equal(read.snapchat, allowed ? false : undefined);
    assert.equal(read.bluesky, true);
    const updated = (await (await badge.PATCH(req({
      settings: { snapchat: true, bluesky: false }, authUserId: account, role: "admin",
    }))).json()).settings;
    assert.equal(updated.snapchat, allowed ? true : undefined);
    assert.equal(updated.bluesky, false);
    const stored = f.settings().inrBadgeShareSettings as Row;
    assert.equal(stored.snapchat, allowed);
    assert.equal(stored.bluesky, false);
    assert.deepEqual(f.socialChecks, edition === "premium" ? [[account, [], authId], [account, [], authId]] : []);
  }
});

test("a paused Snapchat and an unauthorised X never leak through stale connected channels or mixed drafts", t => {
  delete process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
  setDailymotion(t, true);
  for (const key of ["Snapchat", "snapchat:story", "x", "twitter", "x_twitter"]) assert.equal(isMetaPilotChannelVisible(key, true, true, false), false);
  const stale = { channels: ["bluesky", "snapchat", "x"], postsByChannel: { snapchat: "hidden", x: "hidden", bluesky: "ok" },
    snapchatMode: "spotlight", snapchatConnected: true, xConnected: true, xUsername: "private", coordinates: { x: 8, y: 1 } };
  assert.deepEqual(filterMetaPilotItems([{ channels: ["snapchat"] }, { targetChannels: ["x"] }, stale], true, true, false),
    [{ channels: ["bluesky"], postsByChannel: { bluesky: "ok" }, coordinates: { x: 8, y: 1 } }]);
  assert.deepEqual(filterMetaPilotPayload(stale, true, true, true).channels, ["bluesky", "x"]);
  assert.deepEqual(filterMetaPilotPayload(stale, true, false, true).channels, ["bluesky", "x"]);
  assert.equal(stale.snapchatMode, "spotlight");
});

test("Badge keeps hidden Snapchat and X preferences during unrelated saves and shows X only with its own grant", async () => {
  delete process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
  for (const allowed of [false, true]) {
    const f = fixture(account, allowed);
    f.grant(true);
    f.edition("premium");
    f.settings().inrBadgeShareSettings = { snapchat: true, x: true };
    const badge = f.load<typeof import("../../app/api/inrbadge/settings/route.ts")>("app/api/inrbadge/settings/route.ts");
    const read = (await (await badge.GET()).json()).settings;
    assert.equal(read.snapchat, undefined);
    assert.equal(read.x, allowed ? true : undefined);
    const updated = (await (await badge.PATCH(req({ settings: { snapchat: false, x: false } }))).json()).settings;
    assert.equal(updated.snapchat, undefined);
    assert.equal(updated.x, allowed ? false : undefined);
    const stored = f.settings().inrBadgeShareSettings as Row;
    assert.equal(stored.snapchat, true);
    assert.equal(stored.x, !allowed);
  }
});

test("an unrelated Premium badge save cannot create or change a paused network preference", async t => {
  setDailymotion(t, false);
  const f = fixture();
  f.grant(true);
  const badge = f.load<typeof import("../../app/api/inrbadge/settings/route.ts")>("app/api/inrbadge/settings/route.ts");
  const patch = async (value: boolean) => (await (await badge.PATCH(req({ settings: { dailymotion: value, facebook: true } }))).json()).settings;
  assert.equal((await patch(true)).dailymotion, undefined);
  assert.equal(Object.hasOwn(f.settings().inrBadgeShareSettings as Row, "dailymotion"), false);
  (f.settings().inrBadgeShareSettings as Row).dailymotion = false;
  assert.equal((await patch(true)).dailymotion, undefined);
  assert.equal((f.settings().inrBadgeShareSettings as Row).dailymotion, false);
  process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED = "true";
  assert.equal((await patch(true)).dailymotion, true);
  assert.equal((f.settings().inrBadgeShareSettings as Row).dailymotion, true);
});

test("a stale Dailymotion connection cannot accept profile edits or public clicks, or inflate the Premium total", async t => {
  setDailymotion(t, false);
  const f = fixture();
  f.grant(true);
  const { PATCH } = f.load<typeof import("../../app/api/integrations/channel-public-url/route.ts")>("app/api/integrations/channel-public-url/route.ts");
  assert.equal((await PATCH(req({ channel: "dailymotion", url: urls.dailymotion }))).status, 403);
  const badge = f.load<typeof import("../../lib/inrBadgeAnalytics.ts")>("lib/inrBadgeAnalytics.ts");
  const search = f.load<typeof import("../../lib/inrSearchAnalytics.ts")>("lib/inrSearchAnalytics.ts");
  const input = { userId: account, slug: "atelier", actionKey: "dailymotion", eventType: "action_click", targetUrl: urls.dailymotion };
  for (const record of [badge.recordInrBadgeEvent, search.recordInrSearchEvent]) assert.equal((await record(f.db, input)).ok, false);
  assert.equal(f.writes.length, 0);
  const stats = await badge.readInrBadgeStats(f.db, account);
  assert.equal(stats.actions.month, 3);
  assert.equal(stats.actionsByKey.dailymotion, undefined);
  assert.equal(stats.actionsByKey.bluesky.month, 1);
  assert.equal(stats.actionsByKey.snapchat.month, 1);
  const directory = await search.readInrSearchAnalytics(account);
  assert.deepEqual(directory.actions, { week: 3, month: 3, total: 3 });
  assert.equal(directory.actionsByKey.dailymotion, undefined);
  assert.equal(directory.actionsByKey.bluesky, 1);
  assert.equal(directory.actionsByKey.snapchat, 1);
});

test("Badge and directory reject forged social click targets, revoked links and out-of-contract stats", async t => {
  setDailymotion(t, true);
  const f=fixture();
  const badge=f.load<typeof import("../../lib/inrBadgeAnalytics.ts")>("lib/inrBadgeAnalytics.ts");
  const search=f.load<typeof import("../../lib/inrSearchAnalytics.ts")>("lib/inrSearchAnalytics.ts");
  const stats=async()=>badge.readInrBadgeStats(f.db,account);
  assert.equal((await stats()).actions.month,2);
  assert.equal((await stats()).actionsByKey.bluesky.month,1);
  assert.equal((await stats()).actionsByKey.snapchat,undefined);
  assert.deepEqual((await search.readInrSearchAnalytics(account)).actions, { week: 2, month: 2, total: 2 });
  for(const channel of channels) {
    const input={userId:account,slug:"atelier",actionKey:channel,eventType:"action_click",targetUrl:urls[channel]};
    for(const record of [badge.recordInrBadgeEvent,search.recordInrSearchEvent]) {
      f.grant(false);
      assert.equal((await record(f.db,input)).ok,channel === "bluesky");
      f.grant(true); f.enable(false);
      assert.equal((await record(f.db,input)).ok,false);
      f.enable(true);
      assert.equal((await record(f.db,{...input,targetUrl:input.targetUrl+"-wrong"})).ok,false);
      assert.equal((await record(f.db,input)).ok,true);
    }
  }
  assert.equal(f.writes.length,2 * (channels.length + 1));
  assert.equal((await stats()).actions.month,1 + channels.length);
  assert.equal((await stats()).actionsByKey.dailymotion.month,1);
  assert.equal((await stats()).actionsByKey.bluesky.month,1);
  const directory = await search.readInrSearchAnalytics(account);
  assert.deepEqual(directory.actions, { week: 4, month: 4, total: 4 });
  assert.equal(directory.actionsByKey.dailymotion, 1);
});

test("public stats exclude suspended Snapchat, preserve X history and check X rights for new clicks", async t => {
  delete process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
  setDailymotion(t, false);
  for (const xAccess of [false, true]) {
    const f = fixture(actor, xAccess, true);
    f.grant(true);
    const badge = f.load<typeof import("../../lib/inrBadgeAnalytics.ts")>("lib/inrBadgeAnalytics.ts");
    const search = f.load<typeof import("../../lib/inrSearchAnalytics.ts")>("lib/inrSearchAnalytics.ts");
    const input = { userId: account, slug: "atelier", eventType: "action_click" };
    for (const record of [badge.recordInrBadgeEvent, search.recordInrSearchEvent]) {
      assert.equal((await record(f.db, { ...input, actionKey: "snapchat", targetUrl: urls.snapchat })).ok, false);
      assert.equal((await record(f.db, { ...input, actionKey: "x", targetUrl: "https://x.com/atelier" })).ok, xAccess);
    }
    assert.equal(f.writes.length, xAccess ? 2 : 0);
    const stats = await badge.readInrBadgeStats(f.db, account);
    assert.equal(stats.actions.month, 3);
    assert.equal(stats.actionsByKey.snapchat, undefined);
    assert.equal(stats.actionsByKey.x.month, 1);
    assert.equal(stats.actionsByKey.bluesky.month, 1);
    const directory = await search.readInrSearchAnalytics(account);
    assert.deepEqual(directory.actions, { week: 3, month: 3, total: 3 });
    assert.deepEqual(directory.actionsByKey, { facebook: 1, bluesky: 1, x: 1 });
  }
});

test("Only the verified owner can configure and measure Snapchat before its public release", async t => {
  delete process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
  setDailymotion(t, false);
  for (const [user, adminOwner, allowed] of [[account, true, true], [actor, true, false], [account, false, false]] as const) {
    const f = fixture(user, false, false, adminOwner);
    f.grant(true); f.edition("premium");
    const api = f.load<typeof import("../../app/api/inrbadge/settings/route.ts")>("app/api/inrbadge/settings/route.ts");
    assert.equal((await (await api.GET()).json()).settings.snapchat, allowed ? false : undefined);
    const result = await api.PATCH(req({ settings: { snapchat: true }, snapchatAccess: true, role: "admin", actorAuthUserId: account }));
    assert.equal((await result.json()).settings.snapchat, allowed ? true : undefined);
    assert.equal((f.settings().inrBadgeShareSettings as Row).snapchat, allowed);
    const badge = f.load<typeof import("../../lib/inrBadgeAnalytics.ts")>("lib/inrBadgeAnalytics.ts");
    const search = f.load<typeof import("../../lib/inrSearchAnalytics.ts")>("lib/inrSearchAnalytics.ts");
    const stats = await badge.readInrBadgeStats(f.db, account, { actorAuthUserId: user });
    assert.equal(stats.actionsByKey.snapchat?.month, allowed ? 1 : undefined);
    assert.equal(stats.actions.month, allowed ? 3 : 2);
    const info = await search.readInrSearchAnalytics(account, user);
    assert.equal(info.actionsByKey.snapchat, allowed ? 1 : undefined);
    assert.equal(info.actions.total, allowed ? 3 : 2);
    const input = { userId: account, slug: "atelier", actionKey: "snapchat", eventType: "action_click", targetUrl: urls.snapchat };
    for (const record of [badge.recordInrBadgeEvent, search.recordInrSearchEvent]) {
      assert.equal((await record(f.db, input)).ok, adminOwner, "Public events use the active profile owner, independent of dashboard membership");
    }
  }
});

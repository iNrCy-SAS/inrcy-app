import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as safe from "../../lib/tsSafe.ts";
import * as windows from "../../lib/businessDnaRecentNews.ts";
import * as pilot from "../../lib/stats/metaPilotData.ts";
import * as errors from "../../lib/businessDnaChannelAnalysisErrors.ts";
import * as budget from "../../lib/businessDnaWebsiteBudget.ts";

const source = readFileSync(new URL("../../lib/businessDnaChannelAnalysis.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;

function harness(channel: "bluesky" | "snapchat", premiumSocialAccess = true) {
  const account = "account";
  const states: Record<string, Record<string, unknown>> = Object.fromEntries(
    ["site_web","gmb","facebook","instagram","threads","linkedin","x","tiktok","youtube_shorts","pinterest","inr_search"]
      .map(key => [key, { connected: false }]));
  states[channel] = { premiumSocialAccess, connected: true, resource_id: "profile", profile_url: "https://example.test/" };
  const id = (suffix: string) => channel === "bluesky" ? "at://profile/app.bsky.feed.post/" + suffix : "snapchat:profile:receipt:" + suffix;
  const row = { user_id: account, created_at: new Date(Date.now() - 60_000).toISOString(), ok: true, content: "Published",
    title: "Headline", cta: "Action", external_id: id("1"), token: "secret" };
  const rows: unknown[] = [row, row, { ...row, external_id: id("2"), deleted: true },
    { ...row, external_id: id("3"), ok: false }, { ...row, external_id: id("4"), status: "pending" },
    { ...row, external_id: id("5"), user_id: "other" }, { ...row, external_id: id("6").replace("profile", "other") },
    { ...row, external_id: id("7"), created_at: "2019-01-01" },
    { ...row, external_id: id("8"), created_at: new Date(Date.now() - 60 * 86400_000).toISOString(), content: "Older" }];
  const projections: string[] = [];
  const filters: string[] = [];
  const query = {
    select(value: string) { projections.push(value); return query; },
    eq(key: string, value: string) { filters.push(key + "=" + value); return query; },
    in() { return query; }, gte() { return query; }, lte() { return query; }, order() { return query; },
    async limit(count: number) { assert.equal(count, 200); return { data: rows }; },
  };
  const modules: Record<string, unknown> = {
    "@/lib/tsSafe": safe, "@/lib/businessDnaRecentNews": windows, "@/lib/stats/metaPilotData": pilot,
    "@/lib/businessDnaChannelAnalysisErrors": errors, "@/lib/businessDnaWebsiteBudget": budget,
    "@/lib/channelConnectionState": { getChannelConnectionStates: async () => states },
    "@/lib/metaChannelRolloutServer": { isMetaChannelPilotEnabledForAccount: async () => false },
    "@/lib/supabaseAdmin": { supabaseAdmin: { from: () => ({ select: () => ({ eq: async () => ({ data: [] }) }) }) } },
  };
  const mod = { exports: {} as typeof import("../../lib/businessDnaChannelAnalysis.ts") };
  new Function("module", "exports", "require", compiled)(mod, mod.exports, (name: string) => modules[name] || {});
  const collect = (selectedSourceKeys: string[]) => mod.exports.collectBusinessDnaChannelSources({
    supabase: { from: (table: string) => { assert.equal(table, "app_events"); return query; } },
    userId: account, businessProfile: {}, proToolsConfig: {}, selectedSourceKeys,
  });
  return { collect, projections, filters, rows, publicResults: mod.exports.getPublicBusinessDnaSourceResults };
}

for (const channel of ["bluesky", "snapchat"] as const) {
  test(channel + " DNA uses only confirmed current-profile iNrCy posts and keeps content private", async t => {
    const priorSnap = process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
    t.after(() => {
      if (priorSnap === undefined) delete process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
      else process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED = priorSnap;
    });
    if (channel === "snapchat") process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED = "true";
    const h = harness(channel);
    assert.deepEqual(await h.collect([]), []);
    assert.equal(h.projections.length, 0);
    const sources = await h.collect([channel]);
    assert.deepEqual(h.filters, ["user_id=account", "payload->results->" + channel + "->>ok=true"]);
    assert.ok(h.projections[0].includes("payload->postByChannel->" + channel + "->>content"));
    assert.doesNotMatch(h.projections[0], /payload->post->|token|draft|media|idea/);
    assert.equal(sources.length, 1);
    assert.match(sources[0].label, /historique des publications iNrCy/);
    assert.equal(sources[0].status, "analyzed");
    assert.equal(sources[0].itemCount, 2);
    assert.equal(sources[0].recentItemCount, 1);
    assert.doesNotMatch(sources[0].content, /secret|profile|external_id/);
    assert.equal(sources[0].content.includes("Headline"), channel === "bluesky");
    assert.equal("content" in h.publicResults(sources)[0], false);
    h.rows.length = 0;
    const empty = await h.collect([channel]);
    assert.equal(empty[0].itemCount, 0);
    assert.equal(empty[0].content, "");
  });

  test(channel + " DNA respects channel access for non-Premium accounts", async () => {
    const h = harness(channel, false);
    if (channel === "bluesky") {
      assert.equal((await h.collect([channel])).length, 1);
      assert.equal(h.projections.length, 1);
      return;
    }
    assert.deepEqual(await h.collect([channel]), []);
    assert.equal(h.projections.length, 0);
  });
}

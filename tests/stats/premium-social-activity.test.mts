import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import type { SupabaseClient } from "@supabase/supabase-js";

function load<T>(file: string, deps: Record<string, unknown> = {}) {
  const code = readFileSync("lib/stats/" + file + ".ts", "utf8");
  const js = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} as T };
  new Function("module", "exports", "require", js)(mod, mod.exports, (name: string) => deps[name] ?? {});
  return mod.exports;
}

test("Activity history keeps only successful IDs, deduplicates retries, classifies Story and Spotlight and hides provider references", async () => {
  const shared = load("buildOverview.shared");
  const { loadInrcyPublishedActivityStats } = load<typeof import("../../lib/stats/buildOverview.activity.ts")>(
    "buildOverview.activity", { "@/lib/stats/buildOverview.shared": shared });
  const bluesky = { ok: true, external_id: "at://profile/app.bsky.feed.post/one" };
  const story = { ok: true, external_id: "snapchat:profile:receipt:one", snapchat_mode: "story" };
  const spotlight = { ok: true, external_id: "snapchat:profile:spotlight:two", snapchat_mode: "spotlight" };
  const event = (results: object, successChannels: string[] = []) => ({
    created_at: new Date(Date.now() - 3_600_000).toISOString(),
    payload: { channels: ["bluesky", "snapchat"], mediaModeByChannel: { bluesky: "none", snapchat: "video" },
      results, summary: { successChannels } },
  });
  const data = [
    event({ bluesky, snapchat: story }), event({ bluesky }), event({ snapchat: spotlight }), event({}),
    event({ bluesky: { ok: false }, snapchat: { ok: true, deleted: true } }, ["bluesky", "snapchat"]),
    event({ snapchat: { ok: false, status: "processing" } }),
  ];
  const query = {
    select() { return this; }, in() { return this; }, order() { return this; },
    eq(key: string, value: string) { assert.equal(key, "user_id"); assert.equal(value, "account"); return this; },
    async limit() { return { data, error: null }; },
  };
  const supabase = { from: () => query } as unknown as SupabaseClient;
  const stats = await loadInrcyPublishedActivityStats({ supabase, userId: "account" });
  assert.equal(stats.bluesky?.publications.week, 1);
  assert.equal(stats.bluesky?.publicationTypes.text?.week, 1);
  assert.equal(stats.snapchat?.publications.month, 2);
  assert.equal(stats.snapchat?.publicationTypes.story?.month, 1);
  assert.equal(stats.snapchat?.publicationTypes.video?.month, 1);
  assert.deepEqual(stats.snapchat?.providerPosts?.map(p => p.externalId), [story.external_id, spotlight.external_id]);
  assert.doesNotMatch(JSON.stringify(stats), /providerPosts|externalId|profile/);
});

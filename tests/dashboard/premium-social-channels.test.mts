import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { getDashboardChannelSetup, getDashboardChannelPowerSetup } from "../../app/dashboard/dashboard.channel-setup.ts";
import { getChannelSceneLayout } from "../../app/dashboard/_components/dashboard-channel-presentation.ts";
import { filterMetaPilotItems, filterMetaPilotPayload } from "../../lib/metaChannelUiAccess.ts";

function setSocialFlags(t: TestContext, snapchat: boolean, dailymotion: boolean) {
  for (const [key, enabled] of [["NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED", snapchat], ["NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED", dailymotion]] as const) {
    const previous = process.env[key];
    if (enabled) process.env[key] = "true";
    else delete process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
}

for (const snapchat of [false, true]) for (const dailymotion of [false, true]) {
  const count = 15 + Number(snapchat) + Number(dailymotion);
  test("Premium has " + count + " eligible channels, every plan keeps its ceiling (Snapchat " + snapchat + ", Dailymotion " + dailymotion + ")", t => {
    setSocialFlags(t, snapchat, dailymotion);
    for (const premium of [true, false]) for (const xAccess of [false, true]) {
      const channels = getDashboardChannelSetup(true, premium, xAccess);
      assert.equal(channels.length, (premium ? count : 14) - Number(!xAccess));
      assert.equal(new Set(channels.map(c => c.key)).size, channels.length);
      assert.equal(channels.find(c => c.key === "bluesky")?.weight, premium ? 2 : undefined);
      assert.equal(channels.find(c => c.key === "snapchat")?.weight, premium && snapchat ? 4 : undefined);
      assert.equal(channels.find(c => c.key === "dailymotion")?.weight, premium && dailymotion ? 4 : undefined);
      assert.equal(channels.find(c => c.key === "x")?.weight, xAccess ? 6 : undefined);
      const power = getDashboardChannelPowerSetup(true, premium, xAccess);
      assert.deepEqual(power.map(c => c.key), channels.map(c => c.key));
      assert.equal(power.reduce((sum, channel) => sum + channel.weight, 0), 100);
      assert.equal(power.filter(c => c.key !== "mails").reduce((sum, c) => sum + c.weight, 0), 96);
      assert.deepEqual(getDashboardChannelSetup(false, premium, xAccess), channels.filter(c => c.key !== "threads"));
    }
    assert.equal(getDashboardChannelSetup(true)[0].weight, 12);
  });
}

test("a verified admin receives Snapchat without changing the configured Premium or historical score ceilings", t => {
  setSocialFlags(t, false, false);
  for (const pilot of [true, false]) for (const premium of [true, false]) for (const snapGrant of [true, false]) {
    const channels = getDashboardChannelPowerSetup(pilot, premium, true, snapGrant);
    assert.equal(channels.length, (pilot ? 14 : 13) + Number(premium) + Number(premium && snapGrant));
    assert.equal(channels.find(c => c.key === "snapchat")?.weight, premium && snapGrant ? 4 : undefined);
    assert.equal(channels.find(c => c.key === "bluesky")?.weight, premium ? 2 : undefined);
    assert.equal(channels.reduce((sum, channel) => sum + channel.weight, 0), pilot ? 100 : 94);
    assert.equal(channels.some(c => c.key === "dailymotion"), false);
  }
  const identifiers = { snapchatConnected: true, snapchatUsername: "private", xConnected: true, blueskyConnected: true };
  assert.deepEqual(filterMetaPilotPayload(identifiers, true, true, true, true), identifiers);
  assert.deepEqual(filterMetaPilotPayload(identifiers, true, true, true, false), { xConnected: true, blueskyConnected: true });
});

test("Premium hides a suspended channel from mixed drafts, identities and results without editing cached data", t => {
  setSocialFlags(t, true, false);
  const keep = { channels: ["bluesky", "snapchat"], postsByChannel: { bluesky: "ok", snapchat: "ok" }, snapchatMode: "spotlight" };
  const stale = { ...keep, channels: [...keep.channels, "dailymotion"], postsByChannel: { ...keep.postsByChannel, dailymotion: "hidden" }, dailymotionForKids: false };
  assert.deepEqual(filterMetaPilotItems([{ channels: ["dailymotion"] }, stale], true, true), [keep]);
  assert.deepEqual(filterMetaPilotPayload({ dailymotionConnected: true, dailymotionUsername: "name", snapchatConnected: true, results: [{ channel: "dailymotion" }, { channel: "bluesky" }] }, true, true),
    { snapchatConnected: true, results: [{ channel: "bluesky" }] });
  assert.equal(stale.dailymotionForKids, false);
  assert.equal(stale.postsByChannel.dailymotion, "hidden");
});

test("downgrading hides cached drafts, account references and publication results without losing other channels", t => {
  setSocialFlags(t, true, true);
  const snapshot = [
    { channels: ["dailymotion"], postsByChannel: { dailymotion: "private" }, dailymotionForKids: false },
    { channels: ["snapchat"], postsByChannel: { snapchat: "private" } },
    { channels: ["bluesky"], postsByChannel: { bluesky: "private" } },
    { channels: ["facebook", "bluesky", "snapchat"], postsByChannel: { facebook: "ok", snapchat: "private", bluesky: "private" }, snapchatMode: "spotlight", dailymotionForKids: true },
  ];
  assert.deepEqual(filterMetaPilotItems(snapshot, true, true), snapshot);
  assert.deepEqual(filterMetaPilotItems(snapshot, true, false), [{ channels: ["facebook"], postsByChannel: { facebook: "ok" } }]);
  assert.deepEqual(filterMetaPilotPayload({ results: [{ channel: "snapchat" }, { channel: "threads" }, { channel: "x" }] }, false, false, true), { results: [{ channel: "x" }] });
  assert.deepEqual(snapshot[3].channels, ["facebook", "bluesky", "snapchat"]);
});

test("Desktop layouts keep all 14, 15 or 16 satellites, workspace and arrows clear", () => {
  for (const count of [15, 16, 17])
  for (const width of [1101, 1200, 1366, 1440, 1587, 1920, 2340]) for (const height of [430, 470, 520, 551, 620, 740, 920]) {
    const scene = getChannelSceneLayout(width, height, count);
    assert.equal(scene.slots.length, count - 1);
    const circles = [...scene.slots, { x: width / 2, y: scene.centerY, size: scene.centerSize }];
    for (const [index, slot] of scene.slots.entries()) {
      for (const neighbour of circles.slice(index + 1)) {
        const gap = Math.hypot(slot.x - neighbour.x, slot.y - neighbour.y) - (slot.size + neighbour.size) / 2;
        assert.ok(gap > 43.9, `${width} × ${height} satellite ${index}, gap ${gap}`);
      }
      for (const sign of [-1, 1]) {
        const arrowX = width / 2 + sign * scene.arrowOffset;
        assert.ok(Math.hypot(slot.x - arrowX, slot.y - scene.centerY) >= (slot.size + scene.arrowSize) / 2 + 34);
      }
    }
  }
});

test("the three cards and their media limits are translated in all catalogues", () => {
  const base = new URL("../../messages/", import.meta.url);
  const locales = readdirSync(base).filter(name => /^[a-z]{2}-[A-Z]{2}$/.test(name));
  assert.equal(locales.length, 10);
  for (const locale of locales) {
    const read = (file: string) => JSON.parse(readFileSync(new URL(locale + "/" + file + ".json", base), "utf8"));
    const dashboard = read("dashboard"), booster = read("booster");
    const mails = read("mails"), stats = read("stats");
    assert.ok(mails.social_history_no_edit && mails.social_history_readonly);
    assert.match(stats.stats_social_lifetime, /\{measured\}/);
    assert.match(stats.stats_social_lifetime, /\{published\}/);
    assert.ok(dashboard.premiumSocial.unavailable && dashboard.premiumSocial.chooseProfile);
    assert.match(booster.dailymotion_format_hint, /75/);
    assert.match(booster.bluesky_format_hint, /300/);
    assert.match(booster.snapchat_caption_hint, /250/);
    assert.match(booster.snapchat_spotlight_hint, /160/);
    for (const key of ["snapchat", "bluesky", "dailymotion"]) {
      assert.equal(dashboard.moduleCards[key].name.toLowerCase(), key);
      assert.ok(dashboard.drawer.titles[key].toLowerCase().includes(key), locale);
    }
  }
});

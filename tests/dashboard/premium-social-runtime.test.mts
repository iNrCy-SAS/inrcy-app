import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { chromium } from "@playwright/test";
import ts from "typescript";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

const require = createRequire(import.meta.url);
const read = (file: string) => readFileSync(new URL("../../" + file, import.meta.url), "utf8");
const component = (file: string) => ts.transpileModule(read(file), {
  fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;
const packageSource = (name: string, file: string) => readFileSync(path.join(path.dirname(require.resolve(name + "/package.json")), "cjs", file), "utf8");

test("premium social media limits are enforced by the actual Booster review logic", () => {
  const load = runtimeModules();
  const result = {};
  new Function("exports", "require", component("app/dashboard/booster/publier/publishModal.shared.tsx"))(result, (id: string) => id.startsWith("@/") ? load(id.slice(2) + ".ts") : require(id));
  const shared = result as typeof import("../../app/dashboard/booster/publier/publishModal.shared.tsx");
  assert.equal(shared.getBoosterMaxImageCountForChannel("snapchat"), 1);
  assert.equal(shared.getBoosterMaxImageCountForChannel("dailymotion"), 0);
  assert.equal(shared.channelSupportsImages("dailymotion"), false);
  for (const channel of ["snapchat", "dailymotion"] as const) {
    assert.equal(shared.channelSupportsTextOnly(channel), false);
    assert.equal(shared.channelRequiresMedia(channel), true);
    assert.ok(shared.getLocalizedUnavailableMediaModeMessage(channel, "none", key => key));
  }
  assert.equal(shared.getBoosterMaxImageCountForChannel("bluesky"), 4);
  const review = shared.getChannelPublicationRequirements;
  const story = { channel: "snapchat" as const, mediaMode: "images" as const, connected: true, hasVideo: false, hasImage: true, imageCount: 1, hasText: false, hasTitle: false, hasContent: false };
  assert.deepEqual(review(story).blockerCodes, []);
  assert.deepEqual(review({ ...story, snapchatCaption: "" }).warningCodes, []);
  assert.ok(review({ ...story, mediaMode: "none", hasImage: false, imageCount: 0, hasText: true }).blockerCodes.includes("snapchat_single_media_required"));
  assert.ok(review({ ...story, snapchatCaption: "one\ntwo" }).blockerCodes.includes("snapchat_story_caption_invalid"));
  assert.ok(review({ ...story, snapchatCaption: "🌊" }).blockerCodes.includes("snapchat_story_caption_invalid"));
  assert.ok(review({ ...story, snapchatCaption: "春" }).blockerCodes.includes("snapchat_story_caption_invalid"));
  assert.deepEqual(review({ ...story, snapchatCaption: "Καλημέρα, Привет, İstanbul !" }).blockerCodes, []);
  assert.deepEqual(review({ ...story, snapchatCaption: "e\u0301".repeat(250) }).blockerCodes, []);
  assert.ok(review({ ...story, imageCount: 2 }).blockerCodes.includes("snapchat_single_media_required"));
  assert.ok(review({ ...story, snapchatMode: "spotlight" }).blockerCodes.includes("snapchat_spotlight_video_required"));
  const spotlight = { ...story, snapchatMode: "spotlight" as const, hasImage: false, imageCount: 0, hasVideo: true, mediaMode: "video" as const, videoDurationSeconds: 8, videoFileType: "video/mp4" };
  assert.deepEqual(review({ ...spotlight, snapchatCaption: "x".repeat(160) }).blockerCodes, []);
  assert.ok(review({ ...spotlight, snapchatCaption: "x".repeat(161) }).blockerCodes.includes("snapchat_spotlight_text_limit"));
  const daily = { ...spotlight, channel: "dailymotion" as const, hasTitle: true, hasText: true };
  assert.deepEqual(review(daily).blockerCodes, ["dailymotion_audience_required"]);
  for (const dailymotionForKids of [true, false]) {
    assert.deepEqual(review({ ...daily, dailymotionForKids }).blockerCodes, []);
    assert.deepEqual(review({ ...daily, dailymotionForKids, hasTitle: false }).blockerCodes, ["dailymotion_title_required"]);
    assert.deepEqual(review({ ...daily, dailymotionForKids, dailymotionTitleLength: 255, dailymotionDescriptionLength: 3000 }).blockerCodes, []);
    assert.deepEqual(review({ ...daily, dailymotionForKids, dailymotionTitleLength: 256 }).blockerCodes, ["dailymotion_text_limit"]);
    assert.deepEqual(review({ ...daily, dailymotionForKids, dailymotionDescriptionLength: 3001 }).blockerCodes, ["dailymotion_text_limit"]);
    for (const mediaMode of ["images", "none", "video"] as const) {
      assert.deepEqual(review({ ...daily, dailymotionForKids, mediaMode, hasVideo: false, hasImage: mediaMode === "images" }).mediaBlockerCodes, ["dailymotion_video_required"]);
    }
  }
  const sky = { ...story, channel: "bluesky" as const, imageCount: 4, blueskyTextLength: 300 };
  assert.deepEqual(review(sky).blockerCodes, []);
  assert.ok(review({ ...sky, imageCount: 5 }).blockerCodes.includes("bluesky_media_limit"));
  assert.ok(review({ ...sky, blueskyTextLength: 301 }).blockerCodes.includes("bluesky_text_limit"));
});

const sources = {
  react: packageSource("react", "react.production.js"),
  "react/jsx-runtime": packageSource("react", "react-jsx-runtime.production.js"),
  "react-dom": packageSource("react-dom", "react-dom.production.js"),
  "react-dom/client": packageSource("react-dom", "react-dom-client.production.js"),
  scheduler: packageSource("scheduler", "scheduler.production.js"),
  "@/lib/socialChannelRelease": component("lib/socialChannelRelease.ts"),
  "./DashboardViewerAccessProvider": component("app/dashboard/_components/DashboardViewerAccessProvider.tsx"),
  settings: component("app/dashboard/_components/PremiumSocialSettings.tsx"),
  options: component("app/dashboard/booster/publier/components/PublishValidationChannelOptions.tsx"),
  "@/lib/metaImageMotionTiming": component("lib/metaImageMotionTiming.ts"),
};
const fixture = `
const sources=${JSON.stringify(sources)},loaded={};
const dashboard=${read("messages/fr-FR/dashboard.json")}, booster=${read("messages/fr-FR/booster.json")};
let account="merchant";
window.switchAccount=id=>{account=id;window.dispatchEvent(new Event("account-change"))};
const process={env:{}};
window.enableSnapchat=()=>{process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED="true"};
window.enableDailymotion=()=>{process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED="true"};
function require(name){
  if(name.endsWith(".css"))return {__esModule:true,default:new Proxy({},{get:(_,key)=>String(key)})};
  if(name==="next-intl")return {useTranslations:ns=>key=>(ns==="booster"?booster:dashboard[ns.split(".")[1]])[key]};
  if(name==="next/navigation")return {useSearchParams:()=>new URLSearchParams(location.search)};
  if(name==="@/lib/multicompte/constants")return {ACTIVE_INRCY_ACCOUNT_EVENT:"account-change"};
  if(name==="@/lib/browserAccountCache")return {getActiveBrowserUserId:()=>account};
  if(name==="./DashboardFluxBubble")return {ChannelBubbleIcon:()=>null};
  if(loaded[name])return loaded[name].exports;
  if(!sources[name])throw Error("Unexpected module "+name);
  const mod=loaded[name]={exports:{}};
  new Function("require","module","exports","process",sources[name])(require,mod,mod.exports,process);return mod.exports;
}
const {createElement:h,useState}=require("react"), root=require("react-dom/client").createRoot(document.getElementById("root"));
const Settings=require("settings").default, Options=require("options").default;
const known=new Map();
let displayed;
const onChange=(key,state)=>{
 window.result={key,state};known.set(account+":"+key,state);
 if(displayed[0]===key)window.show(...displayed);
};
const bubble=connection=>h("div",{},connection.resourceContent,
 connection.options?.map(opt=>h("button",{key:opt.value,onClick:()=>connection.onSelect(opt.value)},opt.label)),
 connection.onDisconnect?h("button",{onClick:connection.onDisconnect},"Detach"):null,
 connection.onConnect?h("button",{onClick:connection.onConnect},"Authorize"):null,
 h("span",{},connection.resourceLabel),connection.notice,connection.error);
function Panel({mode}) {
 const [snapchatMode,setSnapchatMode]=useState("story");
 const [dailymotionForKids,onDailymotionAudienceChange]=useState();
 if(mode==="dailyOptions")return h(Options,{channel:"dailymotion",dailymotionForKids,onDailymotionAudienceChange});
 return h(Options,{channel:"snapchat",snapchatMode,snapchatMediaMode:mode,onSnapchatModeChange:setSnapchatMode})
}
const Access=require("./DashboardViewerAccessProvider").default;
window.show=(channel,access=true,admin=false,snapchatAccess=false)=>{
 displayed=[channel,access,admin,snapchatAccess];
 const connection=known.get(account+":"+channel)||{connected:false,requiresUpdate:false,label:"stale account",url:""};
 const workspace=channel==="images"||channel==="video"||channel==="dailyOptions"?h(Panel,{mode:channel}):h(Settings,{key:channel+access+account,channel,connection,onChange,renderBubble:bubble});
 root.render(h(Access,{actorUserId:"merchant",activeAccountId:account,viewerIsAdmin:admin,viewerMetaPilotEnabled:true,premiumSocialAccess:access,snapchatAccess,paidActionsLocked:false},workspace));
};
window.show("snapchat",false);`;

test("the Premium workspace loads profiles, disconnects, and safely switches publication formats", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(5000);
    const events: string[] = [];
    let selected = false, detached = false, configured = false;
    await page.route("**/*", route => {
      const request = route.request(), url = new URL(request.url());
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
      if (!url.pathname.endsWith("/start")) assert.equal(request.headers()["x-inrcy-account-id"], "merchant");
      events.push(request.method() + " " + url.pathname);
      if (url.pathname.endsWith("/select-profile")) {
        assert.equal(request.postDataJSON().profileId, "public-1"); selected = true;
      }
      if (url.pathname.endsWith("/disconnect")) { selected = false; detached = true; }
      return route.fulfill({ json: { ok: true, configured, connected: selected, label: selected ? "My profile" : null, profiles: !configured || selected || detached ? [] : [{id:"public-1",label:"Public account"}] } });
    });
    await page.goto("https://test.invalid/");
    await page.addScriptTag({ content: fixture });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(events.length, 0);
    assert.equal(await page.locator("button").count(), 0);
    await page.evaluate('window.show("snapchat",false,true)');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(events.length, 0, "admin role alone must not trigger a connection request");
    await page.evaluate('window.show("snapchat",true,true)');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.locator("button").count(), 0, "the generic admin role alone cannot open a restricted channel");
    assert.equal(events.length, 0);
    await page.evaluate('window.show("snapchat",true,true,true)');
    await page.getByText("Authorize").waitFor();
    assert.equal(await page.getByText("stale account").count(), 0);
    assert.equal(events.length, 0, "selection reads the shared dashboard state");
    await page.getByText("Authorize").click();
    await page.getByText("Connexion indisponible pour le moment.").waitFor();
    assert.deepEqual(events, ["GET /api/integrations/snapchat/status"]);
    configured = true;
    await page.getByText("Authorize").click();
    await page.getByText("Public account").click();
    await page.getByText("My profile").waitFor();
    const countBeforeSwitch = events.length;
    await page.evaluate('window.switchAccount("other-premium-account")');
    await page.getByText("My profile").waitFor({ state: "detached" });
    assert.equal(await page.locator("button").count(), 0, "old account controls must disappear before the server responds");
    await page.evaluate('window.show("bluesky",false,false)');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.getByRole("textbox").count(), 0);
    assert.equal(events.length, countBeforeSwitch, "switching to an ordinary account cannot keep an admin grant");
    await page.evaluate('window.switchAccount("merchant"); window.show("snapchat",true,true,true)');
    await page.getByText("My profile").waitFor();
    assert.equal(events.length, countBeforeSwitch, "reselecting a connected bubble reuses its label");
    await page.getByText("Detach").click();
    await page.getByText("Authorize").waitFor();
    assert.ok(events.includes("POST /api/integrations/snapchat/disconnect"));
    await page.evaluate('window.show("snapchat",true,false)');
    await page.getByText("Authorize").waitFor({ state: "detached" });
    await page.evaluate('window.enableSnapchat(); window.show("snapchat",true,false)');
    await page.getByText("Authorize").waitFor();
    await page.evaluate('window.show("bluesky",false,false)');
    await page.getByText("Authorize").waitFor();
    assert.equal(await page.getByRole("textbox").count(), 0);
    assert.equal(await page.getByText("stale account").count(), 0);
    assert.ok(!events.includes("GET /api/integrations/bluesky/status"));
    await page.getByText("Authorize").click();
    await page.waitForURL(/bluesky\/start\?/);
    assert.equal(new URL(page.url()).searchParams.has("handle"), false);
    assert.equal(new URL(page.url()).searchParams.get("returnTo"), "/dashboard?panel=bluesky");
    await page.goto("https://test.invalid/");
    await page.addScriptTag({ content: fixture });
    await page.evaluate('window.show("dailymotion")');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.locator("button").count(), 0);
    assert.ok(!events.includes("GET /api/integrations/dailymotion/status"));
    await page.evaluate('window.enableDailymotion(); window.show("dailymotion",false)');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.locator("button").count(), 0);
    assert.ok(!events.includes("GET /api/integrations/dailymotion/status"));
    await page.evaluate('window.show("dailymotion")');
    await page.getByText("Authorize").click();
    await page.waitForURL(/dailymotion\/start\?/);
    assert.ok(events.includes("GET /api/integrations/dailymotion/status"));
    assert.equal(new URL(page.url()).searchParams.get("returnTo"), "/dashboard?panel=dailymotion");
    await page.goto("https://test.invalid/");
    await page.addScriptTag({ content: fixture });
    await page.evaluate('window.show("images")');
    const spotlight = page.getByRole("radio", { name: "Spotlight" });
    assert.ok(await spotlight.isDisabled());
    await page.evaluate('window.show("video")');
    await spotlight.check();
    assert.ok(await spotlight.isChecked());
    await page.getByRole("radio", { name: "Story" }).check();
    assert.equal(await spotlight.isChecked(), false);
    await page.evaluate('window.show("dailyOptions")');
    const group = page.getByRole("radiogroup", { name: /enfants/ });
    assert.equal(await group.getAttribute("aria-required"), "true");
    const audience = group.getByRole("radio");
    await audience.first().waitFor();
    assert.equal(await audience.count(), 2);
    assert.equal(await audience.first().isChecked(), false);
    assert.equal(await audience.last().isChecked(), false);
    await audience.last().check();
    assert.equal(await audience.last().isChecked(), true);
    await audience.first().check();
    assert.equal(await audience.first().isChecked(), true);
    assert.equal(await audience.last().isChecked(), false);
  } finally { await browser.close(); }
});

test("iNrAgent retains complete galleries for other channels, sends the first vertical image to Story and up to four images to Bluesky", (t) => {
  for (const flag of ["NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED"]) {
    const old = process.env[flag];
    t.after(() => { if (old === undefined) delete process.env[flag]; else process.env[flag] = old; });
    process.env[flag] = "true";
  }
  const load = runtimeModules();
  const agent = load<typeof import("../../app/dashboard/agent/_lib/agent.publish-preview")>("app/dashboard/agent/_lib/agent.publish-preview.ts");
  const schedule = load<typeof import("../../app/dashboard/agent/_lib/agent.schedule")>("app/dashboard/agent/_lib/agent.schedule.ts");
  const formats = load<typeof import("../../lib/inrAgentMediaFormats")>("lib/inrAgentMediaFormats.ts");
  for (const count of [3, 5]) {
    const channels = ["facebook", "bluesky", "snapchat"];
    const images = (format: string) => Array.from({ length: count }, (_, n) => ({
      id: format + n, kind: "image", mediaType: "image", url: "https://media.test/" + format + n + ".jpg",
    }));
    const byFormat = { story: images("story"), portrait: images("portrait") };
    const byChannel = formats.bindInrAgentMediaFormatVariants({
      variants: { version: 1, kind: "image", defaultFormat: "portrait", byFormat }, channels,
    });
    const action = {
      id: "publication", automationKey: "publish", actionType: "publication", targetTool: "booster",
      title: "Publication", summary: "Sujet", previewText: "Sujet", targetChannels: channels,
      targetThemes: [], recipients: [], imageAssets: byFormat.portrait,
      payload: { ...byChannel, mediaModeByChannel: { facebook: "images", bluesky: "images", snapchat: "images" } },
      validationRequired: true, executionPolicy: "manual_validation", status: "pending_validation",
      scheduledFor: "2030-11-11T17:00:00.000Z", preparedAt: null, createdAt: null,
    } satisfies Parameters<typeof agent.extractPublishMediaPreview>[0];
    const snap = agent.extractPublishMediaPreview(action, "snapchat");
    assert.equal(snap.count, 1);
    assert.equal(snap.url, byFormat.story[0].url);
    assert.equal(agent.extractPublishMediaPreview(action, "bluesky").count, Math.min(4, count));
    assert.equal(agent.extractPublishMediaPreview(action, "facebook").count, count);
    assert.equal(schedule.updateScheduledEditPublishMedia(action, "snapchat", byFormat.portrait[1], 0, "append"), action);
    const edited = schedule.updateScheduledEditPublishMedia(action, "snapchat", byFormat.portrait[2], 0, "replace");
    assert.equal(agent.extractPublishMediaPreview(edited, "snapchat").url, byFormat.portrait[2].url);
    assert.equal(agent.extractPublishMediaPreview(edited, "facebook").count, count);
    assert.equal(agent.extractPublishMediaPreview(edited, "bluesky").count, Math.min(count, 4));
    const legacy = { ...action, payload: { ...action.payload,
      imagesByChannel: { facebook: byFormat.portrait, bluesky: byFormat.portrait, snapchat: byFormat.story } } };
    const saved = schedule.scheduledEditUpdateFromAction(legacy).payload as {
      snapchatMode: string; publishPayload: { snapchatMode: string; imagesByChannel: Record<string, unknown[]> }
    };
    assert.equal(saved.snapchatMode, "story");
    assert.equal(saved.publishPayload.snapchatMode, "story");
    assert.equal(saved.publishPayload.imagesByChannel.snapchat.length, 1);
    assert.equal(saved.publishPayload.imagesByChannel.bluesky.length, Math.min(4, count));
    assert.equal(saved.publishPayload.imagesByChannel.facebook.length, count);
    assert.equal(legacy.payload.imagesByChannel.snapchat.length, count);
    assert.equal(agent.channelRequiresMedia("snapchat"), true);
    assert.equal(agent.channelRequiresMedia("bluesky"), false);
  }
});

test("iNrAgent caption and mode controls use the effective scheduled mode", () => {
  const { readSnapchatMode, applySnapchatMode, reviewSocialCaption } = runtimeModules()<typeof import("../../app/dashboard/agent/_lib/agent.premium-social")>("app/dashboard/agent/_lib/agent.premium-social.ts");
  const before = { publishPayload: { channels: ["snapchat"] } };
  assert.equal(readSnapchatMode(before), "story");
  const after = applySnapchatMode(before, "spotlight");
  assert.equal(readSnapchatMode(after), "spotlight");
  assert.equal(after.publishPayload?.snapchatMode, "spotlight");
  assert.equal(reviewSocialCaption("snapchat", { body: "" }, {}, "story")?.invalid, false);
  assert.equal(reviewSocialCaption("snapchat", { body: "🎉" }, {}, "story")?.invalid, true);
  assert.equal(reviewSocialCaption("snapchat", { body: "春" }, {}, "story")?.invalid, true);
  const composed = reviewSocialCaption("snapchat", { body: "e\u0301".repeat(250) }, {}, "story");
  assert.equal(composed?.invalid, false);
  assert.equal(composed?.count, 250);
  assert.equal(reviewSocialCaption("snapchat", { body: "e\u0301" }, {}, "spotlight")?.count, 2);
  assert.equal(reviewSocialCaption("snapchat", { body: "x".repeat(161) }, {}, "spotlight")?.invalid, true);
  assert.equal(reviewSocialCaption("bluesky", { body: "x".repeat(300), title: "Titre" }, {}, "story")?.invalid, true);
  assert.equal(reviewSocialCaption("bluesky", { body: "🏳️‍🌈" }, {}, "story")?.count, 1);
});

test("publication history allows deletion of confirmed Dailymotion, Bluesky and Spotlight posts and blocks retry on unknown status", () => {
  const { premiumSocialHistory: history } = runtimeModules()<typeof import("../../app/dashboard/mails/_lib/premiumSocialHistory")>("app/dashboard/mails/_lib/premiumSocialHistory.ts");
  const sky = "at://did:plc:abcdefghijklmnopqrstuvwx/app.bsky.feed.post/3lwdlu5hlbc2k";
  const snap = "snapchat:9015269f-cf07-42ae-b653-fc6d95a81b14:";
  assert.equal(history("bluesky", true, null), null);
  const daily = { ok: true, external_id: "dailymotion:channelA:x123abc" };
  assert.equal(history("dailymotion", false, daily)?.href, "https://www.dailymotion.com/video/x123abc");
  assert.equal(history("dailymotion", false, daily)?.canDelete, true);
  assert.equal(history("dailymotion", false, { ...daily, pending: true })?.canDelete, false);
  assert.equal(history("dailymotion", false, { ...daily, external_id: "dailymotion:profile:../invalid" })?.canDelete, false);
  const post = history("bluesky", false, { ok:true, external_id:sky });
  assert.equal(post?.canDelete, true);
  assert.equal(post?.canRetry, false);
  assert.equal(post?.href, "https://bsky.app/profile/did:plc:abcdefghijklmnopqrstuvwx/post/3lwdlu5hlbc2k");
  assert.equal(history("snapchat", false, { ok:true, external_id:snap+"spotlight:asset", snapchat_mode:"spotlight" })?.canDelete, true);
  assert.equal(history("snapchat", false, { ok:true, external_id:snap+"spotlight:asset" })?.canDelete, false);
  assert.equal(history("snapchat", false, { ok:false, pending:true })?.canRetry, false);
  assert.equal(history("bluesky", false, { ok:false, outcome_unknown:true })?.canRetry, false);
  assert.equal(history("snapchat", false, { ok:true, external_id:snap+"receipt:asset", snapchat_mode:"spotlight" })?.canDelete, false);
  assert.equal(history("snapchat", false, { ok:true, external_id:snap+"spotlight:asset", snapchat_mode:"story" })?.canDelete, false);
  for (const channel of ["snapchat", "bluesky", "dailymotion"]) {
    assert.equal(history(channel, false, { ok:true })?.canDelete, false);
    assert.equal(history(channel, false, { ok:false, code:"provider_status_unknown" })?.canRetry, false);
    assert.equal(history(channel, false, { ok:false, code:"invalid_media" })?.canRetry, true);
  }
});

test("metrics display measured zeroes and omit unavailable views", () => {
  const { buildVisibilityStats, buildActionStats } = runtimeModules()<typeof import("../../app/dashboard/stats/stats.shared.metrics")>("app/dashboard/stats/stats.shared.metrics.ts");
  const ov = { sources: {
    bluesky: { connected: true, metrics: { totals: { likes: 0, shares: 12 } } },
    snapchat: { connected: true, metrics: null },
    dailymotion: { connected: true, metrics: { totals: { views: 39 } } },
  }} as unknown as Parameters<typeof buildVisibilityStats>[1];
  const t = (key: string) => key;
  for (const key of ["snapchat","bluesky"] as const) assert.deepEqual(buildVisibilityStats(key, ov, "fr-FR", t), []);
  assert.deepEqual(buildActionStats("snapchat", ov, "fr-FR", t), []);
  assert.deepEqual(buildVisibilityStats("dailymotion", ov, "fr-FR", t), [{ label: "vues_ff576f2b", value: "39" }]);
  assert.deepEqual(buildActionStats("dailymotion", ov, "fr-FR", t), []);
  assert.deepEqual(buildActionStats("bluesky", ov, "fr-FR", t), [
    { label: "j_aime_b75f4622", value: "0" }, { label: "threads_reposts", value: "12" },
  ]);
});

test("Dailymotion scheduling carries an explicit audience only on its own group and invalidates it on replacement", (t) => {
  for (const flag of ["NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED", "NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED"]) {
    const old = process.env[flag];
    t.after(() => { if (old === undefined) delete process.env[flag]; else process.env[flag] = old; });
    process.env[flag] = "true";
  }
  const load = runtimeModules();
  const agent = load<typeof import("../../app/dashboard/agent/_lib/agent.publish-preview")>("app/dashboard/agent/_lib/agent.publish-preview.ts");
  const schedule = load<typeof import("../../app/dashboard/agent/_lib/agent.schedule")>("app/dashboard/agent/_lib/agent.schedule.ts");
  const { readDailymotionAudience, applyDailymotionAudience, reviewSocialCaption } = load<typeof import("../../app/dashboard/agent/_lib/agent.premium-social")>("app/dashboard/agent/_lib/agent.premium-social.ts");
  const pool = load<typeof import("../../app/dashboard/booster/publier/publicationMediaPool")>("app/dashboard/booster/publier/publicationMediaPool.ts");
  const channels = ["dailymotion", "snapchat"] as const;
  assert.equal(pool.getPublicationMediaPoolDefaults(channels, ["photo"], false, () => 1).modes.dailymotion, "none");
  assert.deepEqual(pool.getPublicationMediaPoolDefaults(channels, ["photo"], true, () => 1).modes, { dailymotion: "video", snapchat: "images" });
  const video = { url: "https://media.test/daily.mp4", kind: "video", type: "video/mp4" };
  const photo = { url: "https://media.test/story.jpg", kind: "image", type: "image/jpeg" };
  const payload = { publishPayload: { channels: [...channels] }, postByChannel: { snapchat: { content: "", text: "legacy" }, dailymotion: { title: "Video", content: "", caption: "legacy" } },
    imagesByChannel: { snapchat: [photo] }, videoByChannel: { dailymotion: video }, mediaModeByChannel: { snapchat: "images", dailymotion: "video" } };
  assert.equal(readDailymotionAudience(payload), undefined);
  assert.equal(readDailymotionAudience({ dailymotionForKids: "false" }), undefined);
  const action = { id: "publication", automationKey: "publish", actionType: "publication", targetTool: "booster",
    title: "Publication", summary: "Sujet", previewText: "Sujet", targetChannels: [...channels], targetThemes: [], recipients: [], imageAssets: [photo],
    payload: applyDailymotionAudience(payload, false), validationRequired: true, executionPolicy: "manual_validation", status: "pending_validation",
    scheduledFor: "2030-11-11T17:00:00.000Z", preparedAt: null, createdAt: null,
  } satisfies Parameters<typeof agent.extractPublishMediaPreview>[0];
  assert.equal(readDailymotionAudience(action.payload), false);
  assert.equal(agent.extractPublishMediaPreview(action, "dailymotion").url, video.url);
  assert.equal(agent.extractChannelPreview(action, "snapchat").body, "");
  assert.equal(agent.extractChannelPreview(action, "dailymotion").body, "");
  const nested = { ...action, payload: { publishPayload: { postByChannel: payload.postByChannel } } };
  assert.equal(agent.extractChannelPreview(nested, "dailymotion").title, "Video");
  assert.equal(agent.extractChannelPreview(nested, "snapchat").body, "");
  assert.equal(reviewSocialCaption("dailymotion", { title: "Video", body: "" }, {}, "story")?.invalid, false);
  assert.equal(reviewSocialCaption("dailymotion", { body: "No title" }, {}, "story")?.invalid, true);
  assert.equal(reviewSocialCaption("dailymotion", { title: "Video", body: "x".repeat(3001) }, {}, "story")?.invalid, true);
  const daily = schedule.scheduledEditUpdateFromAction(action, { channels: ["dailymotion"] }).payload as Record<string, unknown>;
  assert.equal(daily.dailymotionForKids, false);
  assert.equal((daily.publishPayload as Record<string, unknown>).dailymotionForKids, false);
  const other = schedule.scheduledEditUpdateFromAction(action, { channels: ["snapchat"] }).payload as Record<string, unknown>;
  assert.equal(readDailymotionAudience(other), undefined);
  delete process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
  const adminEdit = schedule.scheduledEditUpdateFromAction(action, { channels: ["snapchat"], snapchatAccess: true });
  assert.deepEqual(adminEdit.channels, ["snapchat"]);
  assert.equal((adminEdit.payload as Record<string, unknown>).snapchatMode, "story");
  assert.deepEqual(schedule.scheduledEditUpdateFromAction(action, { channels: ["snapchat"] }).channels, []);
  const replaced = schedule.updateScheduledEditPublishMedia(action, "dailymotion", { ...video, url: "https://media.test/replacement.mp4" });
  assert.equal(readDailymotionAudience(replaced.payload), undefined);
  assert.equal(readDailymotionAudience(action.payload), false);
  assert.equal(agent.extractPublishMediaPreview(replaced, "snapchat").url, photo.url);
});

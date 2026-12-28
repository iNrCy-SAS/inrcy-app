import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { filterMetaPilotItems, filterMetaPilotPayload, isMetaPilotChannelVisible } from "../../lib/metaChannelUiAccess.ts";
import { patchPublicationMember, publicationForChannel, resolveStudioPublication } from "../../app/dashboard/mails/_lib/mailboxPublicationMembers.ts";
import type { OutboxItem } from "../../app/dashboard/mails/_lib/mailboxPhase1.tsx";

const normalize = (key: string) => key === "twitter" ? "x" : key.toLowerCase();
const channels = ["facebook", "instagram", "threads", "tiktok", "linkedin", "pinterest", "x", "youtube", "gmb"];
function group(): OutboxItem {
  const publicationMembers = channels.map((key, index) => ({
    id: "event-" + index, source: "app_events", folder: "publications", channels: [key],
    raw: { payload: {
      publication_id: "post-" + index, channels: [key],
      post: { content: key, attachments: [key + ".mp4"] },
      results: { [key]: { external_id: "remote-" + index, ok: index !== 1 } },
    } },
  })) as OutboxItem[];
  return {
    ...publicationMembers[0], channels, publicationMembers,
    raw: { payload: { channels, post: { content: "summary" },
      results: Object.assign({}, ...publicationMembers.map(member => member.raw.payload.results)) } },
  };
}

// Exercise the selection hooks with a synchronous memo and a minimal post decoder.
const source = readFileSync(new URL("../../app/dashboard/mails/MailboxClient.tsx", import.meta.url), "utf8");
const start = source.indexOf("const detailsChannelEntries = useMemo(");
const end = source.indexOf("const activePublicationEditChannelKey =", start);
assert.ok(start > 0 && end > start);
const code = ts.transpileModule(source.slice(start, end), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function select(item: OutboxItem, channel: string | null, fullAccess = true, detailsId = item.id) {
  const context = {
    i18nT: (key: string) => key,
    detailsItem: item, detailsId, detailsRowPayload: item.raw.payload, detailsChannelKey: channel,
    metaPilotEnabled: fullAccess, premiumSocialAccess: fullAccess, xChannelAccess: fullAccess, snapchatAccess: false,
    filterMetaPilotPayload, isMetaPilotChannelVisible, publicationForChannel,
    useMemo: (fn: () => unknown) => fn(), normalizeChannelKey: normalize,
    orderChannelKeys: (values: string[]) => [...new Set(values.map(normalize))],
    extractChannelPublications: (payload: OutboxItem["raw"]) =>
      payload.channels.map((key: string) => ({ key, label: key, parts: payload.post })),
  };
  return new Function(...Object.keys(context), code +
    "\nreturn { detailsChannelEntries, activeDetailsChannelEntry, activePublicationItem, detailsPayload, activeDetailsChannelResult };"
  )(...Object.values(context));
}

test("one Agent row exposes nine independent variants, assets, statuses and publication ids", () => {
  const row = group();
  for (const [index, channel] of channels.entries()) {
    const view = select(row, channel);
    assert.equal(view.detailsChannelEntries.length, 9);
    assert.deepEqual(view.activeDetailsChannelEntry.parts, { content: channel, attachments: [channel + ".mp4"] });
    assert.equal(view.activePublicationItem.id, "event-" + index);
    assert.equal(view.detailsPayload.publication_id, "post-" + index);
    assert.deepEqual(view.activeDetailsChannelResult, { external_id: "remote-" + index, ok: index !== 1 });
  }
  assert.equal(select(row, null).detailsPayload.publication_id, "post-0");
  assert.equal(select(row, null, true, "event-4").detailsPayload.publication_id, "post-4");
  assert.equal(row.raw.payload.publication_id, undefined);
});

test("hidden channels stay hidden and ambiguous variants cannot receive an action", () => {
  const row = group();
  const [visible] = filterMetaPilotItems([row], false, false, false, false);
  const view = select(visible, null, false);
  assert.deepEqual(view.detailsChannelEntries.map(({ key }: { key: string }) => key),
    channels.filter(key => key !== "threads" && key !== "x"));
  assert.equal(resolveStudioPublication([visible], "event-6", "x", normalize), null);
  row.publicationMembers!.push({ ...row.publicationMembers![6], id: "duplicate", channels: ["twitter"] });
  assert.equal(publicationForChannel(row, "x", normalize), null);
  assert.equal(publicationForChannel(row, "missing", normalize), null);
});

test("Studio resolves the exact child, including the newest one sharing the list id", () => {
  const row = group();
  for (const [index, channel] of channels.entries()) {
    const target = resolveStudioPublication([row], "event-" + index, channel, normalize);
    assert.equal(target?.row, row);
    assert.equal(target?.member, row.publicationMembers![index]);
  }
  assert.equal(resolveStudioPublication([row], row.id, "instagram", normalize), null);
  assert.equal(resolveStudioPublication([row], "event-6", "twitter", normalize)?.member.id, "event-6");
});

test("optimistic deletion patches the selected result without replacing sibling events or the row", () => {
  const row = group();
  for (const index of [0, 7]) {
    const channel = channels[index];
    const target = row.publicationMembers![index];
    const payload = { ...target.raw.payload, results: { [channel]: { deleted: true } } };
    const next = patchPublicationMember(row, target.id, "post-" + index, channel, payload);
    assert.equal(next.id, row.id);
    assert.equal(next.raw.payload.publication_id, undefined);
    assert.equal(next.raw.payload.results[channel].deleted, true);
    assert.equal(select(next, channel).activeDetailsChannelResult.deleted, true);
    assert.equal(next.publicationMembers![1], row.publicationMembers![1]);
    assert.equal(next.raw.payload.results.instagram, row.raw.payload.results.instagram);
    assert.equal(row.raw.payload.results[channel].deleted, undefined);
    assert.equal(patchPublicationMember(row, target.id, "stale-id", channel, payload), row);
  }
});

test("ordinary multi-channel posts retain a single event and existing mutation semantics", () => {
  const row = group().publicationMembers![0];
  row.channels = ["facebook", "instagram"];
  assert.equal(publicationForChannel(row, "instagram", normalize), row);
  assert.equal(resolveStudioPublication([row], row.id, "instagram", normalize)?.member, row);
  const payload = { publication_id: "post-0", results: { instagram: { deleted: true } } };
  assert.equal(patchPublicationMember(row, row.id, "post-0", "instagram", payload).raw.payload, payload);
});

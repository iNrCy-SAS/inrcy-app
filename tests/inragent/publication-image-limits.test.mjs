import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { getPublicationMaxImageCountForChannel } from "../../lib/mediaRules.ts";
import { inrAgentChannelImages } from "../../lib/inrAgentMediaFormats.ts";
import { planPublicationMediaApplication } from "../../lib/publicationMediaApplication.ts";

const photos = Array.from({ length: 5 }, (_, i) => ({ id: "image-" + i, kind: "image", url: "https://media.test/" + i }));
const read = file => readFileSync(new URL("../../" + file, import.meta.url), "utf8");
const compile = source => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const asRecord = value => value && typeof value === "object" && !Array.isArray(value) ? value : null;

for (const file of ["lib/inrAgentSchedulePayloadBuilder.ts", "app/api/agent/actions/execute/route.ts"]) {
  test(file + ": selected files reach the scheduled and immediate dispatch payloads in publication order", async () => {
    const tree = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
    const declarations = tree.statements.filter(node => ts.isFunctionDeclaration(node)
      && ["imageCandidatesFromChannelMap","buildImagePayloadsFromAgentAction"].includes(node.name?.text));
    assert.equal(declarations.length, 2);
    const deps = { getPublicationMaxImageCountForChannel, inrAgentChannelImages, asRecord,
      cleanText: String, isVideoMedia: item => item.kind === "video", getAgentMediaRecord: () => null,
      buildImagePayloadFromAgentAction: async (_payload, _id, file) => file };
    const build = new Function(...Object.keys(deps), compile(declarations.map(node => node.getText(tree)).join("\n") + "\nreturn buildImagePayloadsFromAgentAction;"))(...Object.values(deps));
    for (const [channel, count] of [["instagram",5],["x",4],["gmb",1],["youtube_shorts",0],[undefined,5]]) {
      for (const payload of [{ images: photos }, { imagesByChannel: { instagram: photos, x: photos, gmb: photos } }]) {
        assert.deepEqual(await build(payload, "action", photos, channel), photos.slice(0, count));
      }
    }
    assert.deepEqual(await build({ images: photos }, "action", photos, "instagram", []), []);
    assert.deepEqual(await build({ images: photos }, "action", photos, "x", photos.toReversed()), photos.toReversed().slice(0, 4));
  });
}

test("the media PATCH plan skips full destinations, keeps compatible additions and treats its existing source as unchanged", () => {
  const added = { id: "added", kind: "image", url: "https://media.test/added" };
  for (const [channels, counts, applied, skipped] of [
    [["instagram"], { instagram: 4 }, ["instagram"], []],
    [["instagram"], { instagram: 5 }, [], ["instagram"]],
    [["instagram", "x"], { instagram: 4, x: 4 }, ["instagram"], ["x"]],
    [["gmb"], { gmb: 1 }, [], ["gmb"]],
  ]) {
    const galleries = Object.fromEntries(channels.map(channel => [channel, photos.slice(0, counts[channel])]));
    const before = structuredClone(galleries);
    const result = planPublicationMediaApplication({ channels, media: added, mediaKind: "image", operation: "append",
      readChannel: channel => ({ images: galleries[channel], mode: "images" }) });
    assert.deepEqual(result.appliedChannels, applied);
    assert.deepEqual(result.skippedChannels, skipped.map(channel => ({ channel, code: "image_limit" })));
    assert.deepEqual(result.unchangedChannels, []);
    assert.deepEqual(galleries, before, "planning never removes or replaces any original");
  }
  const source = photos.slice(0, 4), before = structuredClone(source);
  const repeated = planPublicationMediaApplication({ channels: ["x"], media: photos[0], mediaKind: "image", operation: "append",
    readChannel: () => ({ images: source, mode: "images" }) });
  assert.deepEqual(repeated, { appliedChannels: [], unchangedChannels: ["x"], skippedChannels: [] });
  assert.deepEqual(source, before, "an already present image is not duplicated even in a full gallery");
});

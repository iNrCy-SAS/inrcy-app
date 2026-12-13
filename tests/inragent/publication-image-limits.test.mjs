import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { getPublicationMaxImageCountForChannel } from "../../lib/mediaRules.ts";
import { inrAgentChannelImages } from "../../lib/inrAgentMediaFormats.ts";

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

test("the media PATCH rejects an append to a full destination before editing any channel", () => {
  const file = read("app/api/agent/actions/route.ts");
  const start = file.indexOf('    if (media?.kind === "image" && mediaOperation === "append")');
  const end = file.indexOf("    const nextPostByChannel", start);
  assert.ok(start > 0 && end > start);
  const body = compile(file.slice(start,end));
  const preflight = new Function("media", "mediaOperation", "targetChannels", "readCurrentChannelImages", "getPublicationMaxImageCountForChannel", "NextResponse", body);
  const callbacks = { json: (body, options) => ({ ...options, ...body }) };
  for (const [targetChannels, counts, expected] of [
    [["instagram"], { instagram: 4 }, undefined], [["instagram"], { instagram: 5 }, 409],
    [["instagram", "x"], { instagram: 4, x: 4 }, 409], [["gmb"], { gmb: 1 }, 409],
  ]) {
    const response = preflight(photos[0], "append", targetChannels, channel => photos.slice(0, counts[channel]), getPublicationMaxImageCountForChannel, callbacks);
    assert.equal(response?.status, expected);
  }
});

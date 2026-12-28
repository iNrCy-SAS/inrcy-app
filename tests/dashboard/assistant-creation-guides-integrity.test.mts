import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { INR_ASSISTANT_BASIC_GUIDES } from "../../lib/inrAssistantGuidesBasic.ts";
import { INR_ASSISTANT_CREATION_GUIDES } from "../../lib/inrAssistantGuidesCreation.ts";

const root = new URL("../../", import.meta.url);

test("creation knowledge has compact sourced topics and navigable application links", () => {
  const ids = new Set<string>();
  for (const guide of INR_ASSISTANT_CREATION_GUIDES) {
    assert.ok(!ids.has(guide.id), `Duplicate topic ${guide.id}`);
    ids.add(guide.id);
    assert.ok(guide.content.length <= 2500, `${guide.id} must fit a bounded tool response`);
    assert.ok(guide.keywords.length > 0);
    assert.ok(guide.sourceFiles.length > 0);
    for (const source of guide.sourceFiles) {
      assert.ok(existsSync(new URL(source, root)), `${guide.id} has missing evidence: ${source}`);
    }
    for (const [, href] of guide.content.matchAll(/\]\((\/dashboard[^)]*)\)/g)) {
      const url = new URL(href!, "https://app.inrcy.local");
      assert.ok(existsSync(new URL(`app${url.pathname}/page.tsx`, root)), `${guide.id} links a missing page: ${href}`);
    }
  }
  for (const required of ["booster", "studio-create", "studio-edit", "media-library", "ads", "emailing", "agents"]) {
    assert.ok(ids.has(required), `Missing creation topic ${required}`);
  }
});

test("both Booster guides explain mobile recovery and the difference between a skipped and a pending video", () => {
  const guides = [
    INR_ASSISTANT_BASIC_GUIDES.find(guide => guide.id === "basic-booster"),
    INR_ASSISTANT_CREATION_GUIDES.find(guide => guide.id === "booster"),
  ];
  for (const guide of guides) {
    assert.ok(guide && guide.content.length <= 2500);
    assert.match(guide.content, /Sur mobile,.*gardez Booster ouvert.*sans relancer l’IA/);
    assert.match(guide.content, /YouTube est ignoré avant envoi.*autres canaux prêts/);
    assert.match(guide.content, /durée.*bloquer la vidéo/);
    for (const path of ["lib/boosterGenerationRecoveryClient.ts", "lib/boosterWorkspaceVideoDuration.ts", "app/dashboard/booster/publier/publicationSubmission.ts"]) {
      assert.ok(guide.sourceFiles.some(source => source === path));
      assert.ok(existsSync(new URL(path, root)));
    }
  }
});

test("campaign deep links use action values accepted by the current page", () => {
  const guide = INR_ASSISTANT_CREATION_GUIDES.find((item) => item.id === "emailing")!;
  for (const kind of ["propulser", "fideliser"]) {
    const source = readFileSync(new URL(`app/dashboard/${kind}/page.tsx`, root), "utf8");
    const expression = new RegExp(`/dashboard/${kind}\\?action=([a-z]+)`, "g");
    const actions = [...guide.content.matchAll(expression)].map((match) => match[1]!);
    assert.ok(actions.length > 0);
    for (const action of actions) assert.ok(source.includes(`normalized === "${action}"`), `Unsupported ${kind} action ${action}`);
  }
});

test("the site creation guide names the three current sizes and the three included visual identities", () => {
  const guide = INR_ASSISTANT_CREATION_GUIDES.find(item => item.id === "site-direct-creation")!;
  const catalog = JSON.parse(readFileSync(new URL("messages/fr-FR/dashboard.json", root), "utf8")).siteWorkspace;
  for (const count of [4,6,8]) {
    assert.ok(guide.content.includes(catalog["siteProgramName" + count]), "Missing format for " + count + " pages");
  }
  for (const style of ["Luxury", "Dynamic", "Authentic"]) assert.ok(guide.content.includes(catalog["generationStyle" + style]));
  assert.ok(guide.sourceFiles.includes("lib/sites/siteCreationPrograms.ts"));
});

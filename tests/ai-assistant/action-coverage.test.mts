import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { INR_ASSISTANT_ACTION_COVERAGE, INR_ASSISTANT_COVERAGE_FAMILIES, discoverInrAssistantActionCoverage, inrAssistantToolsOutsideEdition } from "../../lib/inrAssistantActionCoverage.ts";
import { parseInrAssistantUiCommand } from "../../lib/inrAssistantUiCommands.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
test("offer exclusions apply only to tools whose every known native path requires another edition", () => {
  for (const edition of ["basic", "standard"] as const) {
    assert.deepEqual(inrAssistantToolsOutsideEdition(["manageCrmContact", "searchCrmContacts", "readStatsSnapshots", "readToolSettings", "unknownFutureTool"], edition), ["manageCrmContact", "searchCrmContacts"]);
  }
  assert.deepEqual(inrAssistantToolsOutsideEdition(["manageCrmContact", "prepareCommercialDocument"], "founder"), ["prepareCommercialDocument"]);
  for (const edition of ["basic", "standard", "premium", "founder"] as const) {
    for (const accountingAccess of [false, true]) {
      const docs = discoverInrAssistantActionCoverage({ domain: "documents", edition, accountingAccess });
      assert.ok(docs.items.length && docs.items.every(item => item.includedInEdition === accountingAccess));
      assert.deepEqual(inrAssistantToolsOutsideEdition(["prepareCommercialDocument", "prepareAccountDocumentDownload"], edition, accountingAccess), accountingAccess ? [] : ["prepareCommercialDocument"]);
    }
  }
  assert.deepEqual(inrAssistantToolsOutsideEdition(["readToolSettings", "navigateApplication", "runScreenCommand"], "basic"), []);
});
test("each implemented capability names real tool definitions and every native route exists", () => {
  const tools = new Set(["readAppGuide", "proposeHumanSupport", "prepareStudioPrompt"]);
  for (const file of readdirSync(path.join(root, "lib")).filter(file => /^inrAssistant.*Tools\.ts$/.test(file))) {
    const ast = ts.createSourceFile(file, readFileSync(path.join(root, "lib", file), "utf8"), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      if (ts.isPropertyAssignment(node) && ts.isCallExpression(node.initializer) && node.initializer.expression.getText(ast) === "tool") tools.add(node.name.getText(ast).replace(/["']/g, ""));
      ts.forEachChild(node, visit);
    };
    visit(ast);
  }
  const ids = new Set<string>();
  for (const entry of INR_ASSISTANT_ACTION_COVERAGE) {
    assert.ok(!ids.has(entry.id), entry.id); ids.add(entry.id);
    assert.ok(entry.limits.trim(), entry.id);
    assert.equal(entry.family, INR_ASSISTANT_COVERAGE_FAMILIES[entry.domain]);
    if (entry.availability === "implemented") assert.ok(entry.tools.length > 0, entry.id);
    if (entry.availability === "not_in_app") assert.equal(entry.tools.length, 0, entry.id);
    for (const name of entry.tools) assert.ok(tools.has(name), `${entry.id}: undeclared ${name}`);
    for (const route of entry.nativeRoutes) assert.ok(existsSync(path.join(root, "app", route, "route.ts")), `${entry.id}: ${route}`);
  }
});

test("discovery is bounded, stable, paginated and searchable without being a permission grant", () => {
  const first = discoverInrAssistantActionCoverage({ edition: "basic", limit: 100 });
  assert.equal(first.items.length, 12); assert.equal(first.nextOffset, 12);
  const all: string[] = []; let offset: number | null = 0;
  while (offset !== null) {
    const page = discoverInrAssistantActionCoverage({ edition: "premium", offset, limit: 7 });
    all.push(...page.items.map(item => item.id)); offset = page.nextOffset;
  }
  assert.equal(new Set(all).size, INR_ASSISTANT_ACTION_COVERAGE.length);
  assert.match(first.notice, /jamais une autorisation/);
  const crm = discoverInrAssistantActionCoverage({ domain: "crm", edition: "basic" });
  assert.ok(crm.items.every(item => item.includedInEdition === false));
  const mail = discoverInrAssistantActionCoverage({ query: "Outlook", edition: "premium" });
  assert.ok(mail.items.some(item => item.id === "mail.individual" || item.id === "mail.boxes"));
  assert.ok(mail.items.some(item => item.id === "mail.inbox" && item.availability === "not_in_app"));
  assert.deepEqual(discoverInrAssistantActionCoverage({ domain: "unknown", edition: "premium" }).items, []);
  for (const query of ["carnet d’adresses", "carnet clients", "Enregistre Alice dans mon carnet d’adresses"]) {
    const result = discoverInrAssistantActionCoverage({ query, edition: "premium", limit: 4 });
    assert.ok(result.items.some(item => item.id === "crm.write" && item.tools.includes("manageCrmContact")), query);
  }
});

test("the catalogue distinguishes guides, drafts, irreversible work and unavailable inbox features", () => {
  const byId = new Map(INR_ASSISTANT_ACTION_COVERAGE.map(entry => [entry.id, entry]));
  assert.equal(byId.get("studio.prompt")?.mode, "prefill");
  assert.equal(byId.get("channels.oauth")?.availability, "native_only");
  assert.equal(byId.get("channels.oauth")?.mode, "open");
  assert.equal(byId.get("mail.individual")?.mode, "needs_pro_confirmation");
  assert.equal(byId.get("mail.inbox")?.availability, "not_in_app");
  assert.equal(byId.get("crm.merge")?.availability, "not_in_app");
  assert.equal(byId.get("publication.execute")?.mode, "execute");
  assert.equal(byId.get("mail.history")?.mode, "read");
  assert.equal(byId.get("mail.history")?.family, "workspace");
  assert.equal(byId.get("documents.finalize")?.family, "commercial");
  assert.equal(byId.get("documents.paid-status")?.mode, "needs_pro_confirmation");
  assert.equal(byId.get("documents.mail-pdf")?.mode, "prefill");
  assert.match(byId.get("documents.mail-pdf")!.limits, /Aucun envoi, sauvegarde ou finalisation implicite/);
  assert.match(byId.get("documents.paid-status")!.limits, /aucun encaissement/);
  assert.equal(byId.get("studio.generate")?.family, "media");
  assert.match(byId.get("mail.history")!.limits, /pas les messages reçus/);
  assert.match(byId.get("studio.generate")!.limits, /IMAGE uniquement/);
});

test("native Ads and video capabilities are current-form prefills accepted by the actual command parser", () => {
  const byId = new Map(INR_ASSISTANT_ACTION_COVERAGE.map(entry => [entry.id, entry]));
  for (const [id, command, kind, patch] of [
    ["ads.form", "configure_ads_draft", "campaign", { name: "Atelier", primaryText: "Notre service", step: "creative" }],
    ["studio.video-native", "configure_video_retouch", "media", { format: "9_16", adaptationMode: "safe_frame" }],
  ] as const) {
    const entry = byId.get(id)!;
    assert.equal(entry.availability, "implemented");
    assert.equal(entry.mode, "prefill");
    assert.deepEqual(entry.tools, ["runScreenCommand"]);
    assert.match(entry.limits, /déjà ouvert/);
    assert.match(entry.limits, /sauvegarde.*séparé/);
    assert.ok(parseInrAssistantUiCommand({ command, selection: { kind, id: "native_preview" }, revision: "rev_1", patch }));
    assert.equal(parseInrAssistantUiCommand({ command, selection: { kind, id: "native_preview" }, revision: "rev_1", patch: { ...patch, save: true } }), null);
  }
});

test("native video source/save, optimization and bounded audio import are discoverable with honest modes", () => {
  for (const [id, mode, command] of [["studio.video-source", "prefill", "select_video_source"], ["studio.video-save", "execute", "save_video_retouch"], ["media.optimize", "execute", "optimize_media"]] as const) {
    const entry = INR_ASSISTANT_ACTION_COVERAGE.find(row => row.id === id); assert.ok(entry);
    assert.equal(entry.mode, mode); assert.equal(entry.availability, "implemented"); assert.match(entry.limits, new RegExp(command));
    assert.ok(discoverInrAssistantActionCoverage({ edition: "premium", query: command }).items.some(row => row.id === id));
    assert.ok(parseInrAssistantUiCommand({ command, selection: { kind: "media", id: "11111111-1111-4111-8111-111111111111" }, revision: "rev1", ...(command === "select_video_source" ? { mediaId: "22222222-2222-4222-8222-222222222222" } : {}) }));
  }
  const audio = discoverInrAssistantActionCoverage({ edition: "premium", query: "audio" }).items.find(row => row.id === "media.import");
  assert.ok(audio); assert.match(audio.limits, /MP3\/WAV.*3 Mio.*300 secondes/);
  assert.match(audio.limits, /Analyse de la pièce jointe distincte de son import/);
  const analysis = INR_ASSISTANT_ACTION_COVERAGE.find(row => row.id === "media.read")!;
  assert.match(analysis.limits, /transcription MP3\/WAV.*3 Mio\/5 min/);
  assert.match(analysis.limits, /aucune analyse intégrale présumée/);
});

import assert from "node:assert/strict";
import test from "node:test";
import type { AgentPreparedAction } from "../../app/dashboard/agent/_lib/agent.types.ts";
import { runtimeModules } from "./runtime-module-loader.mts";

const load = runtimeModules();
const { updateScheduledEditCampaign } = load<typeof import("../../app/dashboard/agent/_lib/agent.schedule.ts")>("app/dashboard/agent/_lib/agent.schedule.ts");
const { extractCampaignMailPreview } = load<typeof import("../../app/dashboard/agent/_lib/agent.campaign-preview.ts")>("app/dashboard/agent/_lib/agent.campaign-preview.ts");
const base = {
  id: "newsletter-draft", automationKey: "loyalty", targetTool: "fideliser",
  title: "Ancien objet", summary: "Ancien message", previewText: "Ancien message", targetThemes: [],
  payload: { retained: "unrelated value", campaign: { subject: "Ancien objet", text: "Ancien message", accountId: "mail-account", recipients: [{ email: "customer@example.test" }] } },
} as unknown as AgentPreparedAction;

test("iNrAgent campaign edits reopen named links and font choices from serialized HTML", () => {
  const before = JSON.stringify(base);
  const text = "Bonjour, découvrez Bluesky depuis votre espace.";
  const html = '<p>Bonjour, <a href="https://app.inrcy.com/dashboard?action=channels&amp;src=agent"><span style="font-family:Georgia;font-size:18px">découvrez Bluesky</span></a> depuis votre espace.</p>';
  const updated = updateScheduledEditCampaign(base, { editType: "campaign_text", subject: "Bluesky pour tous", bodyText: text, bodyHtml: html });
  assert.equal(JSON.stringify(base), before, "Editing a scheduled draft must not mutate the source action");
  assert.equal(updated.payload.retained, "unrelated value");
  const campaign = updated.payload.campaign as Record<string, unknown>;
  assert.equal(campaign.accountId, "mail-account");
  assert.deepEqual(campaign.recipients, [{ email: "customer@example.test" }]);
  assert.equal(campaign.text, text);
  assert.equal(campaign.html, updated.payload.bodyHtml);
  const reopened = JSON.parse(JSON.stringify(updated)) as AgentPreparedAction;
  const preview = extractCampaignMailPreview(reopened);
  assert.ok(preview);
  assert.equal(preview.subject, "Bluesky pour tous");
  assert.equal(preview.body, text);
  assert.match(preview.html ?? "", /href="https:\/\/app\.inrcy\.com\/dashboard\?action=channels&amp;src=agent"/);
  assert.match(preview.html ?? "", /font-family:Georgia;font-size:18px/);
});

test("iNrAgent plain-text edits replace previous HTML and automatically link visible URLs", () => {
  const previous = updateScheduledEditCampaign(base, { editType: "campaign_text", subject: "Ancien lien", bodyText: "Ancien lien", bodyHtml: '<a href="https://old.example.test/">Ancien lien</a>' });
  const updated = updateScheduledEditCampaign(previous, { editType: "campaign_text", subject: "Nouvelle adresse", bodyText: "Visitez https://example.test/nouveau" });
  const preview = extractCampaignMailPreview(updated);
  assert.ok(preview);
  assert.equal(preview.body, "Visitez https://example.test/nouveau");
  assert.match(preview.html ?? "", /href="https:\/\/example\.test\/nouveau"/);
  assert.doesNotMatch(preview.html ?? "", /old\.example/);
});

test("iNrAgent campaign updates sanitize links and restrict inline styles before rendering", () => {
  const updated = updateScheduledEditCampaign(base, {
    editType: "campaign_text", subject: "Projet", bodyText: "Nos conseils",
    bodyHtml: '<p><a href="javascript:alert(1)">Nos conseils</a><span style="font-family:Verdana;font-size:22px;background-image:url(javascript:alert(1))">Pour vous</span><script>alert(1)</script></p>',
  });
  const preview = extractCampaignMailPreview(updated);
  assert.ok(preview);
  assert.doesNotMatch(preview.html ?? "", /javascript|background-image|<script/);
  assert.match(preview.html ?? "", /font-family:Verdana;font-size:22px/);
});

test("iNrAgent keeps the complete styled HTML above 10 kB for a message below 6000 characters", () => {
  const paragraphs = Array.from({ length: 220 }, (_, index) => "Information " + index + ".");
  const text = [...paragraphs, "Consulter notre dernière offre"].join("\n");
  const html = paragraphs.map(paragraph => '<p><span style="font-family:Georgia;font-size:18px">' + paragraph + '</span></p>').join("") +
    '<p><a href="https://example.test/derniere-offre?src=agent&amp;complete=true"><strong>Consulter notre dernière offre</strong></a></p>';
  assert.ok(text.length < 6000);
  assert.ok(html.length > 10_000);
  const updated = updateScheduledEditCampaign(base, { editType: "campaign_text", subject: "Nos nouvelles", bodyText: text, bodyHtml: html });
  const reopened = JSON.parse(JSON.stringify(updated)) as AgentPreparedAction;
  const preview = extractCampaignMailPreview(reopened);
  assert.ok(preview);
  assert.equal(preview.body, text);
  assert.ok((preview.html ?? "").length > 10_000);
  assert.match(preview.html ?? "", /href="https:\/\/example\.test\/derniere-offre\?src=agent&amp;complete=true"/);
  assert.match(preview.html ?? "", /<strong>Consulter notre dernière offre<\/strong><\/a><\/p>$/);
  assert.match(preview.html ?? "", /Information 219\./);
});

test("iNrAgent HTML-only legacy drafts expose readable text while preserving the formatted preview", () => {
  const action = {
    ...base,
    payload: { campaign: { subject: "Bluesky", html: '<p>Bonjour,</p><p><a href="https://app.inrcy.com/"><strong>Découvrir Bluesky</strong></a></p>' } },
  } as AgentPreparedAction;
  const preview = extractCampaignMailPreview(action);
  assert.ok(preview);
  assert.match(preview.body, /Bonjour,/);
  assert.match(preview.body, /Découvrir Bluesky/);
  assert.doesNotMatch(preview.body, /<p>|<a|<strong>/);
  assert.match(preview.html ?? "", /<strong>Découvrir Bluesky<\/strong>/);
});

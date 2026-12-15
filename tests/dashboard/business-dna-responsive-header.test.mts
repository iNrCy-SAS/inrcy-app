import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (relativePath: string) =>
  readFileSync(new URL(`../../${relativePath}`, import.meta.url), "utf8");

const page = read("app/dashboard/personnalisation/PersonalizationWorkspace.tsx");
const header = read("app/dashboard/_components/DashboardWorkspaceHeader.tsx");

test("Site Web opens the shared workspace from its only DNA shortcut on desktop and mobile", () => {
  const sites = read("app/dashboard/sites/SitesClient.tsx");
  assert.match(page, /<DashboardWorkspaceHeader[\s\S]*?responsiveTwoRow/);
  assert.match(page, /logoSrc="\/icons\/business-dna\.svg"/);
  assert.match(page, /mobileIcon:\s*"×"/);
  assert.equal((sites.match(/<BusinessDnaIcon/g) || []).length, 1);
  assert.match(sites, /hero\("personalizeApplicationLabel"\).*setPersonalizationOpen\(true\).*<BusinessDnaIcon/);
  assert.match(sites, /<PersonalizationOverlay startSection="company"/);
  assert.doesNotMatch(sites, /AiConfigurationIcon|adn-entreprise|configuration-ia|aiSettings|openDna/);
});

test("the responsive header keeps its small subtitle inside the title block beside the controls", () => {
  assert.match(header, /data-responsive-two-row=\{responsiveTwoRow \? "true" : undefined\}/);
  assert.match(header, /\[data-dashboard-workspace-action-icon\][\s\S]*?display:\s*none;[\s\S]*?@media \(max-width: 820px\)/);
  assert.match(header, /@media \(max-width: 820px\)[\s\S]*?grid-template-columns:\s*auto auto minmax\(0, 1fr\) auto/);
  assert.match(header, /\[data-dashboard-workspace-title-group\] \{\s*display: grid;\s*grid-column: 3;\s*grid-row: 1;/);
  assert.match(header, /\[data-dashboard-workspace-subtitle\] \{\s*max-width: none !important;\s*font-size: 10px;/);
  assert.doesNotMatch(header, /\[data-dashboard-workspace-subtitle\] \{\s*grid-column: 1 \/ -1/);
  assert.match(header, /nav button\[data-has-mobile-icon="true"\][\s\S]*?display:\s*inline-flex[\s\S]*?width:\s*38px[\s\S]*?height:\s*38px/);
  assert.match(
    header,
    /nav button\[data-mobile-bare="true"\][\s\S]*?border:\s*1px solid rgba\(148, 163, 255, 0\.3\) !important[\s\S]*?border-radius:\s*999px !important[\s\S]*?background:\s*radial-gradient[\s\S]*?box-shadow:/,
  );
  assert.match(header, /aria-label=\{action\.label\}/);
});

test("the compact layout remains opt-in so desktop and other workspace headers keep their existing treatment", () => {
  assert.match(header, /responsiveTwoRow = false/);
  assert.match(header, /const headerStyle:[\s\S]*?display:\s*"flex"[\s\S]*?alignItems:\s*"center"/);
  assert.match(header, /const subtitleStyle:[\s\S]*?textOverflow:\s*"ellipsis"[\s\S]*?whiteSpace:\s*"nowrap"/);
});

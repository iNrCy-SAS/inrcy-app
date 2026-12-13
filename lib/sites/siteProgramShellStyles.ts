import type { SiteGeneratedProject } from "./generationContracts";

export function siteProgramShell(project: SiteGeneratedProject) {
  if (project.creationProgram?.version !== 2) return null;
  if (project.designIdentity) return project.designIdentity;
  if (project.design === "bold" || project.design === "studio") return "dynamic";
  return project.design === "organic" ? "authentic" : "luxury";
}

// Only the selected shell travels in each bundle, including the offline static host.
const shared = String.raw`
.inrcy-site-v2 .inrcy-site-header[data-site-shell]{min-width:0;margin-block-start:0;box-shadow:none;background:var(--site-header-bg,var(--site-bg));color:var(--site-header-text,var(--site-text))}
.inrcy-site-v2 .inrcy-site-header[data-site-shell]:before,.inrcy-site-v2 .inrcy-site-header[data-site-shell]:after{display:none}
.inrcy-site-v2 .inrcy-site-header[data-site-shell] .inrcy-site-brand{min-width:0}
.inrcy-site-v2 [data-site-shell] .inrcy-site-logo{background:var(--site-logo-surface,transparent)}
.inrcy-site-v2 [data-site-shell] .inrcy-site-nav--desktop a[aria-current]{text-decoration-color:currentColor}
.inrcy-site-v2 [data-site-shell] a:focus-visible,.inrcy-site-v2 [data-site-shell] summary:focus-visible{outline:2px solid currentColor;outline-offset:3px}
.inrcy-site-v2 .inrcy-site-footer[data-site-shell]{--shell-edge:color-mix(in srgb,currentColor 28%,transparent);gap:clamp(16px,2.4vw,36px) clamp(18px,3vw,48px);padding-top:clamp(28px,3.8vw,52px);align-items:start}
.inrcy-site-v2 [data-site-shell] .inrcy-site-footer-brand>a{display:inline-flex;align-items:center;gap:12px;max-width:100%;font-size:clamp(24px,2.4vw,38px)}
.inrcy-site-v2 [data-site-shell] .inrcy-site-footer-brand img{max-width:min(178px,100%);max-height:62px;object-fit:contain}
.inrcy-site-v2 [data-site-shell] .inrcy-site-footer-brand:has(.inrcy-brand-name) img{max-width:52px;max-height:52px}
.inrcy-site-v2 [data-site-shell] .inrcy-site-footer-brand>p{margin-top:12px;max-width:39ch;line-height:1.55}
.inrcy-site-v2 [data-site-shell] .inrcy-site-footer-nav ul{margin-block:6px 0;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 12px}
.inrcy-site-v2 [data-site-shell] .inrcy-site-footer-nav a{padding-block:5px;font-size:14px;line-height:1.4}
.inrcy-site-v2 [data-site-shell] .inrcy-site-contact-links a{min-width:0;min-height:44px;align-items:center;gap:4px 12px;border-color:var(--shell-edge);padding:10px 0;margin:0}
.inrcy-site-v2 [data-site-shell] .inrcy-site-contact-links strong{font-size:clamp(16px,1.42vw,22px);line-height:1.35;overflow-wrap:anywhere}
.inrcy-site-v2 [data-site-shell] .inrcy-site-footer-utility{margin:0;padding:5px 0;min-height:44px;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:0 20px;letter-spacing:normal;border-top:1px solid var(--shell-edge)}
.inrcy-site-v2 [data-site-shell] .inrcy-site-footer-utility a{display:inline-flex;align-items:center;gap:5px;min-height:40px;font-size:13px;text-decoration:underline;text-underline-offset:.2em}
.inrcy-site-v2 [data-site-shell] .inrcy-site-footer-utility>a:last-child{margin-inline-start:auto}
`;
const mobile = String.raw`
@media(max-width:780px){
 .inrcy-site-v2 .inrcy-site-header[data-site-shell]{min-height:64px;gap:12px}
 .inrcy-site-v2 .inrcy-site-header[data-site-shell] .inrcy-site-brand{max-width:calc(100% - 96px)}
 .inrcy-site-v2 .inrcy-site-footer[data-site-shell]{grid-template-columns:minmax(0,1fr);gap:18px;padding-top:24px}
 .inrcy-site-v2 [data-site-shell] .inrcy-site-footer-brand,.inrcy-site-v2 [data-site-shell] .inrcy-site-footer-contact,.inrcy-site-v2 [data-site-shell] .inrcy-site-footer-nav{grid-column:1}
 .inrcy-site-v2 [data-site-shell] .inrcy-site-footer-nav a{min-height:32px}
}
`;
const style = {
  luxury: String.raw`
.inrcy-site-v2 .inrcy-site-header[data-site-shell="luxury"]{border:0;border-bottom:1px solid currentColor;border-radius:0;padding:16px 0 8px;min-height:74px}
.inrcy-site-v2 [data-site-shell="luxury"] .inrcy-brand-name,.inrcy-site-v2 [data-site-shell="luxury"] .inrcy-site-brand>span{font-family:var(--site-font-display);font-weight:500;letter-spacing:-.02em}
.inrcy-site-v2 [data-site-shell="luxury"] .inrcy-site-nav--desktop li:last-child a{border:0;border-radius:0;background:transparent;color:inherit;text-decoration:underline;text-underline-offset:.4em;padding:12px 0}
.inrcy-site-v2 .inrcy-site-footer[data-site-shell="luxury"]{grid-template-columns:minmax(0,1.2fr) minmax(0,1fr) minmax(0,.95fr);border-top:1px solid currentColor;color:var(--site-text)}
.inrcy-site-v2 .inrcy-site-footer[data-site-shell="luxury"]:not([data-local-surface]):before{background:var(--site-bg)}
.inrcy-site-v2 [data-site-shell="luxury"] .inrcy-site-contact-links strong{font-family:var(--site-font-body);font-weight:550;font-variant-numeric:tabular-nums}
@media(min-width:1101px){
 .inrcy-site-v2 .inrcy-site-header[data-site-shell="luxury"][data-nav-mode="full"]{flex-direction:column;justify-content:center;gap:6px}
 .inrcy-site-v2 [data-site-shell="luxury"][data-nav-mode="full"] .inrcy-site-nav--desktop ul{justify-content:center;flex-wrap:wrap}
 .inrcy-site-v2 .inrcy-site-footer[data-site-shell="luxury"]{grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);grid-template-areas:"brand contact" "links links" "utility utility";row-gap:16px}
 .inrcy-site-v2 [data-site-shell="luxury"] .inrcy-site-footer-brand{grid-area:brand}
 .inrcy-site-v2 [data-site-shell="luxury"] .inrcy-site-footer-contact{grid-area:contact}
 .inrcy-site-v2 [data-site-shell="luxury"] .inrcy-site-footer-nav{grid-area:links;display:flex;align-items:baseline;gap:24px;border-top:1px solid var(--shell-edge);padding-top:10px}
 .inrcy-site-v2 [data-site-shell="luxury"] .inrcy-site-footer-nav ul{display:flex;flex-wrap:wrap;gap:0 20px;margin:0}
 .inrcy-site-v2 [data-site-shell="luxury"] .inrcy-site-footer-utility{grid-area:utility}
}
`,
  dynamic: String.raw`
.inrcy-site-v2 .inrcy-site-header[data-site-shell="dynamic"]{border:0;border-block:4px solid var(--site-accent);border-bottom-width:1px;border-radius:0;padding:6px 0;min-height:74px}
.inrcy-site-v2 [data-site-shell="dynamic"] .inrcy-site-nav--desktop li:last-child a{border-radius:3px;background:var(--site-accent);color:var(--site-button-text);padding-inline:16px}
.inrcy-site-v2 [data-site-shell="dynamic"] .inrcy-site-nav a,.inrcy-site-v2 [data-site-shell="dynamic"] .inrcy-brand-name{font-family:var(--site-font-body);font-weight:650}
.inrcy-site-v2 .inrcy-site-footer[data-site-shell="dynamic"]{grid-template-columns:minmax(0,1.15fr) minmax(0,.95fr) minmax(0,1fr);border-top:4px solid var(--site-accent);color:var(--site-bg)}
.inrcy-site-v2 .inrcy-site-footer[data-site-shell="dynamic"]:not([data-local-surface]):before{background:var(--site-text)}
.inrcy-site-v2 .inrcy-site-footer[data-site-shell="dynamic"] .inrcy-site-logo{background:var(--site-logo-surface,var(--site-bg));border-radius:3px}
.inrcy-site-v2 [data-site-shell="dynamic"] .inrcy-site-contact-links strong{font-weight:650}
`,
  authentic: String.raw`
.inrcy-site-v2 .inrcy-site-header[data-site-shell="authentic"]{border:1px solid var(--site-rule);border-radius:22px;min-height:74px;margin-top:12px;padding:8px clamp(14px,2vw,30px);background:var(--site-header-bg,var(--site-surface));color:var(--site-header-text,var(--site-card-text))}
.inrcy-site-v2 [data-site-shell="authentic"] .inrcy-brand-name,.inrcy-site-v2 [data-site-shell="authentic"] .inrcy-site-brand>span{font-family:var(--site-font-display);font-weight:500}
.inrcy-site-v2 [data-site-shell="authentic"] .inrcy-site-nav--desktop li:last-child a{border-radius:100px;border:1px solid currentColor;background:transparent;color:inherit}
.inrcy-site-v2 .inrcy-site-footer[data-site-shell="authentic"]{grid-template-columns:minmax(0,1.1fr) minmax(0,1fr) minmax(0,1fr);border:0}
.inrcy-site-v2 [data-site-shell="authentic"] .inrcy-site-footer-contact:not(:empty){border:1px solid var(--shell-edge);border-radius:18px;padding:4px clamp(12px,1.35vw,22px)}
.inrcy-site-v2 [data-site-shell="authentic"] .inrcy-site-contact-links a:last-child{border:0}
@media(min-width:1101px){
 .inrcy-site-v2 [data-site-shell="authentic"] .inrcy-site-footer-contact{grid-column:2;grid-row:1}
 .inrcy-site-v2 [data-site-shell="authentic"] .inrcy-site-footer-nav{grid-column:3;grid-row:1}
}
@media(max-width:780px){
 .inrcy-site-v2 [data-site-shell="authentic"] .inrcy-site-footer-contact{grid-row:2}
}
`,
};

export function siteProgramShellStyles(project: SiteGeneratedProject): string {
  const shell = siteProgramShell(project);
  return shell ? shared + style[shell] + mobile : "";
}

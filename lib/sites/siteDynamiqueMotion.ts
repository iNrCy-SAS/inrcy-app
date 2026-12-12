import type { SiteDesignSystemId } from "./siteDesignSystems";

// Each string ships only with its own edition. Decorations are outside the
// reading order and never cover a link, caption or control.
const impulse = `
.inrcy-system-plates{position:relative}
.inrcy-system-plates:after{content:"";position:absolute;inset:0 0 auto auto;width:clamp(62px,13%,150px);height:clamp(15px,2.1vw,32px);pointer-events:none;background:repeating-linear-gradient(115deg,var(--site-accent) 0 7px,var(--site-bg) 7px 10px,transparent 10px 15px);transform-origin:right}
.inrcy-system-opening .inrcy-site-cta:is(:focus-visible,:active){text-decoration:underline;text-underline-offset:.2em}
@media(prefers-reduced-motion:no-preference){.inrcy-system-plates:after{animation:inrcy-impulse-in .65s cubic-bezier(.15,.7,.2,1) both}@keyframes inrcy-impulse-in{from{scale:.45 1}to{scale:1 1}}
.inrcy-system-opening .inrcy-site-cta svg{transition:translate .2s}.inrcy-system-opening .inrcy-site-cta:is(:focus-visible,:active) svg{translate:3px 0}
@media(hover:hover){.inrcy-system-opening .inrcy-site-cta:hover svg{translate:3px 0}}}
`;

const trajectory = `
.inrcy-system-plates img,.inrcy-offer-card img{--cut:clamp(11px,3vw,40px);clip-path:polygon(var(--cut) 0,100% 0,100% calc(100% - var(--cut)),calc(100% - var(--cut)) 100%,0 100%,0 var(--cut))}
.inrcy-system-plates figure{background:var(--site-accent)}
.inrcy-chapter-opening h1,.inrcy-system-heading h1{text-decoration:underline .06em var(--site-accent);text-underline-offset:.12em;text-decoration-skip-ink:auto}
.inrcy-offer-card:is(:focus-visible,:active) img{--cut:0px}
@media(hover:hover){.inrcy-offer-card:hover img{--cut:0px}}
@media(prefers-reduced-motion:no-preference){.inrcy-offer-card img{transition:clip-path .3s ease-out}.inrcy-system-plates img{animation:inrcy-diagonal-in .65s ease-out both}@keyframes inrcy-diagonal-in{from{clip-path:polygon(0 0,100% 0,100% 100%,100% 100%,0 100%,0 0)}}}
`;

const panorama = `
.inrcy-cover-art:after,.inrcy-chapter-opening .inrcy-visual-index a:before{content:"";position:absolute;z-index:1;pointer-events:none;inset:0 0 auto;height:8px;background:repeating-linear-gradient(90deg,transparent 0 12px,var(--site-bg) 12px 19px,transparent 19px 25px),var(--site-accent)}
.inrcy-cover-art:after{height:clamp(8px,1vw,13px)}
.inrcy-chapter-opening .inrcy-visual-index a:is(:active,:focus-visible) span{text-decoration:underline;text-underline-offset:.22em}
@media(hover:hover){.inrcy-chapter-opening .inrcy-visual-index a:hover:before{background-position:25px 0}}
@media(prefers-reduced-motion:no-preference){.inrcy-chapter-opening .inrcy-visual-index a:before{transition:background-position .35s}.inrcy-chapter-opening .inrcy-visual-index a:is(:active,:focus-visible):before{background-position:25px 0}.inrcy-cover-art:after{animation:inrcy-panorama-in 1s ease-out both}@keyframes inrcy-panorama-in{from{background-position:-75px 0}to{background-position:0 0}}}
`;

export function dynamiqueEditionMotion(id: SiteDesignSystemId): string {
  switch (id) {
    case "dynamique-4": return impulse;
    case "dynamique-6": return trajectory;
    case "dynamique-8": return panorama;
    default: return "";
  }
}

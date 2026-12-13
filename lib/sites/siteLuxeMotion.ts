import type { SiteDesignSystemId } from "./siteDesignSystems";

// All three effects live on the photographic plate. Captions and controls retain
// their paint order, dimensions and focus outline throughout the sequence.
const plate = ".inrcy-system-plates figure";
const styles: Partial<Record<SiteDesignSystemId,string>> = {
  "luxe-4": `
@media(prefers-reduced-motion:no-preference){
${plate}:first-child::after{content:"";position:absolute;inset:0;pointer-events:none;background:linear-gradient(112deg,transparent 30%,color-mix(in srgb,var(--site-bg) 21%,transparent) 43%,transparent 47%,color-mix(in srgb,var(--site-bg) 36%,transparent) 50%,transparent 56%);opacity:0;animation:inrcy-atelier-light 1.65s .08s cubic-bezier(.22,.6,.35,1) both}
@keyframes inrcy-atelier-light{0%{opacity:0;transform:translateX(-73%)}24%{opacity:.9}74%{opacity:.7}100%{opacity:0;transform:translateX(74%)}}
}
@media(hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference){
${plate} img{transition:transform .65s ease-out}
${plate}:hover img{transform:scale(1.035)}
}`,
  "luxe-6": `
${plate}{background:var(--site-surface)}
${plate} img{clip-path:inset(5% 3%)}
@media(prefers-reduced-motion:no-preference){
${plate} img{animation:inrcy-mount-print 1.1s cubic-bezier(.16,.76,.26,1);transition:clip-path .5s ease-out}
${plate}:nth-child(2) img{animation-delay:.11s}
@keyframes inrcy-mount-print{from{clip-path:inset(18% 10%);transform:scale(1.04)}to{clip-path:inset(5% 3%);transform:none}}
.inrcy-visual-index a:focus-visible img{outline:2px solid currentColor;outline-offset:-3px}
}
@media(hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference){
${plate}:hover img{clip-path:inset(1.25%)}
}`,
  "luxe-8": `
${plate}:first-child::after{content:"";position:absolute;top:0;right:0;width:clamp(22px,3.8vw,60px);aspect-ratio:1;pointer-events:none;clip-path:polygon(0 0,100% 0,100% 100%);background:linear-gradient(45deg,transparent 45%,color-mix(in srgb,var(--site-text) 18%,var(--site-surface)) 50%,var(--site-surface) 70%,var(--site-bg));transform-origin:top right}
@media(prefers-reduced-motion:no-preference){
${plate}:first-child img{animation:inrcy-review-leaf 1.15s cubic-bezier(.17,.72,.25,1);transform-origin:left center}
${plate}:first-child::after{animation:inrcy-review-fold 1.12s ease-out}
@keyframes inrcy-review-leaf{from{transform:perspective(900px) rotateY(-12deg) scale(1.08)}to{transform:none}}
@keyframes inrcy-review-fold{from{transform:scale(1.8)}to{transform:scale(1)}}
}
@media(hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference){
${plate}:first-child::after{transition:transform .32s ease-out}
${plate}:first-child:hover::after{transform:scale(1.26)}
}`,
};

export function luxeEditionMotion(id: SiteDesignSystemId): string {
  return styles[id] ?? "";
}

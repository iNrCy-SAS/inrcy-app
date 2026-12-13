import type { SiteDesignSystemId } from "./siteDesignSystems";

// Draw on the photographic mount. The subject, caption and linked hit area keep
// their existing size and crop, including when a professional replaces the image.
const plate = ":is(.inrcy-system-plates,.inrcy-offer-card,.inrcy-detail-view) figure";
const active = ":is(.inrcy-system-opening,.inrcy-offer-card,.inrcy-detail-view):is(:hover,:focus-within)";
const onPhoto = 'content:"";position:absolute;pointer-events:none;z-index:1;box-sizing:border-box;';
const base = plate + "{position:relative;isolation:isolate}"
  + "#inrcy-site-main :is(.inrcy-system-plates,.inrcy-offer-card) img{transform:none}";
const motion = (rules: string) => "@media(prefers-reduced-motion:no-preference){" + rules + "}";

export function authentiqueEditionMotion(id: SiteDesignSystemId): string {
  if (id === "authentique-4") {
    // A small ink impression with eccentric ridges, like a relief print.
    return base + plate + "::after{" + onPhoto
      + "left:5%;top:23%;width:clamp(34px,4.4vw,70px);aspect-ratio:1.13;border-radius:49% 51% 45% 55%/42% 52% 48% 58%;"
      + "color:var(--site-button-text);border:2px solid currentColor;background:repeating-radial-gradient(ellipse at 21% 74%,transparent 0 3px,currentColor 3.5px 5px,transparent 5.5px 7px),var(--site-accent);"
      + "box-shadow:0 1px 3px #0006;transform:rotate(-12deg)}"
      + motion(plate + "::after{transition:transform .32s ease-out;transform:var(--relief,rotate(-12deg))}"
        + active + "{--relief:translate(8px,2px) rotate(3deg)}");
  }
  if (id === "authentique-6") {
    // Short and long divisions of a measuring rule, with an independent cursor.
    return base + plate + "::before{" + onPhoto
      + "left:10px;top:21%;width:16px;height:49%;max-height:105px;border:1px solid currentColor;color:var(--site-text);"
      + "background:repeating-linear-gradient(0deg,currentColor 0 1px,transparent 1px 6px) left/43% 100% no-repeat,"
      + "repeating-linear-gradient(0deg,currentColor 0 1px,transparent 1px 24px) left/80% 100% no-repeat,var(--site-bg)}"
      + plate + "::after{" + onPhoto + "left:21px;top:28%;width:15px;height:12px;background:var(--site-accent);border:1px solid var(--site-text);clip-path:polygon(0 50%,55% 0,100% 0,100% 100%,55% 100%)}"
      + motion(plate + "::after{transition:transform .3s ease-in-out;transform:translateY(var(--reading,0))}"
        + active + "{--reading:24px}");
  }
  if (id === "authentique-8") {
    // Two engraved registration corners compose an open sight over the subject.
    return base + plate + "::before," + plate + "::after{" + onPhoto
      + "width:clamp(23px,9%,58px);height:clamp(18px,12%,44px);border:solid var(--site-bg);filter:drop-shadow(1px 1px 1px var(--site-text))}"
      + ".inrcy-system-plates{--near:67%;--far:87%}"
      + plate + "::before{left:var(--near,10%);top:23%;border-width:3px 0 0 3px}"
      + plate + "::after{left:var(--far,37%);top:53%;border-width:0 3px 3px 0}"
      + motion(plate + "::before," + plate + "::after{transition:transform .34s cubic-bezier(.2,.7,.2,1)}"
        + plate + "::before{transform:translate(var(--sight,0),var(--sight,0))}"
        + plate + "::after{transform:translate(calc(0px - var(--sight,0px)),calc(0px - var(--sight,0px)))}"
        + active + "{--sight:9px}");
  }
  return "";
}

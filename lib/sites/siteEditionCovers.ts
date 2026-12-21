import type { SiteDesignSystemId } from "./siteDesignSystems";

// Size the title to its own column, including the narrower in-app preview.
// Only finite presets enter the markup. Keep the editor's one unsplit H1.
export function coverTitleSize(title: string): "display" | "compact" | "long" {
  const copy = title.normalize("NFC").trim();
  const length = Array.from(copy).length;
  const word = Math.max(...copy.split(/[\s\p{Dash_Punctuation}]+/u).map(part => Array.from(part).length));
  if (length > 46 || word > 16) return "long";
  if (length > 30 || word > 12) return "compact";
  return "display";
}

// Original ornaments in the page ink. No words, images, remote requests or
// duplicated headings. The artwork lives outside the editable title itself.
const engravings: Partial<Record<SiteDesignSystemId, [string, string]>> = {
  "luxe-4": ["120 44",
    '<path d="M1 38h118M12 43h96M28 38a32 32 0 0 1 64 0M33 38a27 27 0 0 1 54 0M38 38a22 22 0 0 1 44 0M43 38a17 17 0 0 1 34 0"/>' +
    '<path fill="currentColor" stroke="none" d="M60 0q1 32 18 32-17 0-18 12-1-12-18-12Q59 32 60 0Z"/>'],
  "dynamique-4": ["150 90",
    '<path stroke-width="8" d="M5 10l35 35L5 80m27-70 35 35-35 35m27-70 35 35-35 35"/>' +
    '<path stroke="none" fill="currentColor" d="M77 4h31l41 41-41 41H77l41-41Z"/>'],
  "authentique-4": ["225 29",
    '<path stroke-width="3" stroke-linecap="round" d="M3 19C69 8 155-1 220 9c-48-2-134 6-165 15 40-6 101-10 136-9"/>'],
  "authentique-6": ["148 25",
    '<path stroke-linecap="round" stroke-width="2.3" d="M2 18C36 17 70-6 69 7c-1 8-35 22-27 12 7-10 48-16 65-10 8 3-16 13-13 9 6-7 35-5 52-12"/>'],
};

export function coverEngraving(id: SiteDesignSystemId): string {
  const design = engravings[id];
  if (!design) return "";
  const [dimensions, drawing] = design;
  return `<svg class="inrcy-cover-mark" viewBox="0 0 ${dimensions}" fill="none" stroke="currentColor" aria-hidden="true" focusable="false">${drawing}</svg>`;
}

export function editionCoverStyles(id: SiteDesignSystemId): string {
  const opening = id === "dynamique-8" ? ".inrcy-cover" : ".inrcy-system-opening";
  return `
.isv2[data-design-system] #inrcy-site-main[data-print-edition]>${opening}{
  & [data-cover-title]{container-type:inline-size;min-width:0}
  &[data-local-surface] [data-cover-title]{width:100%}
  & [data-cover-title] h1{text-wrap:balance;overflow-wrap:anywhere}
  & [data-cover-title=compact] h1{max-width:none;font-size:clamp(30px,11.8cqi,5.8rem);line-height:1.02}
  & [data-cover-title=long] h1{max-width:none;font-size:clamp(26px,8.8cqi,4.6rem);line-height:1.07;letter-spacing:-.04em;hyphens:manual}
  & :is(.inrcy-site-lead,.inrcy-cover-lead){text-wrap:pretty}
  & .inrcy-site-cta{min-height:46px;max-width:100%;text-align:start}
  & .inrcy-site-cta:focus-visible{outline:2px solid currentColor;outline-offset:-5px}
  & :is(.inrcy-site-kicker,h1):is(:lang(zh),:lang(th)){letter-spacing:normal;line-height:1.32;text-transform:none;font-style:normal}
  & figure[data-image-source=ai] figcaption{font:500 10px/1.35 var(--site-font-body);padding:4px 8px;letter-spacing:.04em}
  & figure[data-image-shape=portrait][data-image-source=upload]{
    border-radius:.2rem;clip-path:none;background:var(--print-light);
    & img{object-fit:contain;clip-path:none;mask-image:none;transform:none;animation:none}
  }
  & .inrcy-system-plates:has(figure[data-image-shape=portrait][data-image-source=upload]){
    clip-path:none;max-height:none;align-content:center;
    & figure{aspect-ratio:.8;max-height:clamp(240px,59vh,660px);min-height:0}
    &::after{content:none}
  }
  @media(max-width:780px){
    & .inrcy-cover-art[data-image-shape=portrait][data-image-source=upload]{aspect-ratio:.9;max-height:54vh}
  }
  @media(min-width:741px){
    &[data-has-image=false] :is(.inrcy-system-heading,.inrcy-system-text){align-self:center}
    &[data-has-image=false] .inrcy-opening-index{margin-top:1.75rem}
  }
  @media(max-width:740px){& .inrcy-system-plates{max-height:none}}
  ${engravings[id] ? "& .inrcy-cover-mark{display:block;pointer-events:none;height:auto}" : ""}
}
`;
}

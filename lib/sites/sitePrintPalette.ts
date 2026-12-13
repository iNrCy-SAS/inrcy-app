import type { SiteGeneratedProject } from "./generationContracts";
import type { SiteDesignSystem, SiteDesignSystemId } from "./siteDesignSystems";
import { readableSiteInk } from "./siteEditionPalette";

type Hsl = { hue: number; saturation: number; lightness: number };
type Stock = { paper: string; solid: string; light: string; pop: string };
const stocks: Record<SiteDesignSystemId, Stock> = {
  "luxe-4": {paper:"#f4dccc", solid:"#572740", light:"#f1ae93", pop:"#ff896e"},
  "luxe-6": {paper:"#e9e9d8", solid:"#155558", light:"#aad2c5", pop:"#f1b650"},
  "luxe-8": {paper:"#f5d8ca", solid:"#803549", light:"#eead9d", pop:"#f1c782"},
  "dynamique-4": {paper:"#e0e5fa", solid:"#273bb9", light:"#b1bffc", pop:"#eff543"},
  "dynamique-6": {paper:"#e4ecea", solid:"#b53923", light:"#abd8e8", pop:"#97d7eb"},
  "dynamique-8": {paper:"#e0ebce", solid:"#135847", light:"#92c8a9", pop:"#c3f342"},
  "authentique-4": {paper:"#f0dcad", solid:"#a43f27", light:"#f5ca78", pop:"#f1a94c"},
  "authentique-6": {paper:"#e9dfba", solid:"#4f6037", light:"#e7d382", pop:"#eec55f"},
  "authentique-8": {paper:"#e9dfd9", solid:"#244d76", light:"#e3a9aa", pop:"#ffc0ab"},
};

function hsl(hex: string): Hsl {
  const [r,g,b] = [1,3,5].map(i => parseInt(hex.slice(i,i+2),16) / 255);
  const hi = Math.max(r,g,b), lo = Math.min(r,g,b), chroma = hi-lo;
  const lightness = (hi+lo)/2;
  if (!chroma) return {hue:0, saturation:0, lightness};
  const sector = hi===r ? (g-b)/chroma : hi===g ? (b-r)/chroma+2 : (r-g)/chroma+4;
  return {hue:(sector*60+360)%360, saturation:chroma/(1-Math.abs(2*lightness-1)), lightness};
}

function rgb(hue: number, saturation: number, lightness: number) {
  return "#" + [0,8,4].map(n => {
    const k = (n+hue/30+24)%12;
    const a = saturation*Math.min(lightness,1-lightness);
    const value = lightness-a*Math.max(-1,Math.min(k-3,9-k,1));
    return Math.round(255*value).toString(16).padStart(2,"0");
  }).join("");
}

function mix(a: string, b: string, weight: number) {
  return "#" + [1,3,5].map(i => Math.round(parseInt(a.slice(i,i+2),16)*(1-weight)
    +parseInt(b.slice(i,i+2),16)*weight).toString(16).padStart(2,"0")).join("");
}

/** Every stock has a relationship between its inks. Move them together with the
 * brand hue. A deliberately monochrome brand keeps its neutral printing inks. */
export function sitePrintPalette(palette: SiteGeneratedProject["palette"], system: SiteDesignSystem) {
  const stock = stocks[system.id], accent = hsl(palette.accent);
  const adapt = (ink: string) => {
    const value = hsl(ink);
    return rgb(value.hue+accent.hue-15, value.saturation*Math.min(1,accent.saturation/.52),value.lightness);
  };
  const solid = adapt(stock.solid), light = adapt(stock.light), pop = adapt(stock.pop);
  const dark = mix(solid,"#0b1014",.55);
  const paper = hsl(palette.background).lightness<.42 ? mix(dark,palette.background,.74) : mix(adapt(stock.paper),palette.background,.1);
  const ink = (ground: string) => {
    for (const candidate of [palette.text, paper]) {
      if (readableSiteInk(ground, candidate) === candidate) return candidate;
    }
    return readableSiteInk(ground, dark);
  };
  return {paper, paperInk:ink(paper), solid, solidInk:ink(solid), light, lightInk:ink(light),
    dark, darkInk:ink(dark), pop, popInk:ink(pop)};
}

export function sitePrintVariables(palette: SiteGeneratedProject["palette"], system: SiteDesignSystem): string {
  const inks = sitePrintPalette(palette,system);
  return Object.entries(inks).map(([role,colour]) => "--print-"+role.replace("Ink","-ink")+":"+colour).join(";");
}

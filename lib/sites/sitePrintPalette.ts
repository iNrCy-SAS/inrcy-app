import type { SiteGeneratedProject } from "./generationContracts";
import type { SiteDesignSystem, SiteDesignSystemId } from "./siteDesignSystems";
import { mixSiteColours, readableSiteInk, siteColourLuminance } from "./siteEditionPalette";

type Press = { ground: "ink" | "paper"; solid: number; wash: number; mark: number };

// Each edition varies how much of the professional's accent is printed
// on its main field, secondary surfaces and details.
const presses: Record<SiteDesignSystemId, Press> = {
  "luxe-4":        { ground: "ink",   solid: .26, wash: .12, mark: .29 },
  "luxe-6":        { ground: "ink",   solid: .58, wash: .08, mark: .10 },
  "luxe-8":        { ground: "ink",   solid: .81, wash: .10, mark: .24 },
  "dynamique-4":   { ground: "ink",   solid: .07, wash: .06, mark: .21 },
  "dynamique-6":   { ground: "ink",   solid: 1,   wash: .11, mark: .15 },
  "dynamique-8":   { ground: "ink",   solid: .66, wash: .05, mark: .37 },
  "authentique-4": { ground: "paper", solid: .22, wash: .08, mark: .41 },
  "authentique-6": { ground: "ink",   solid: .38, wash: .07, mark: .23 },
  "authentique-8": { ground: "ink",   solid: .16, wash: .10, mark: .17 },
};

export function sitePrintPalette(palette: SiteGeneratedProject["palette"], system: SiteDesignSystem) {
  const press = presses[system.id];
  const { background, surface, text, accent } = palette;
  const lightPage = siteColourLuminance(background) >= siteColourLuminance(text);
  const darkest = lightPage ? text : background;
  const paper = mixSiteColours(background, surface, .72);
  const dark = mixSiteColours(darkest, accent, .08);
  const solid = mixSiteColours(press.ground === "paper" ? paper : darkest, accent, press.solid);
  const light = mixSiteColours(surface, accent, press.wash);
  const pop = mixSiteColours(lightPage ? paper : text, accent, press.mark);

  function ink(ground: string) {
    for (const candidate of [text, paper, darkest]) {
      if (readableSiteInk(ground, candidate) === candidate) return candidate;
    }
    return readableSiteInk(ground, background);
  }
  return {
    paper, paperInk: ink(paper), solid, solidInk: ink(solid), light, lightInk: ink(light),
    dark, darkInk: ink(dark), pop, popInk: ink(pop),
  };
}

export function sitePrintVariables(palette: SiteGeneratedProject["palette"], system: SiteDesignSystem): string {
  const inks = sitePrintPalette(palette, system);
  return Object.entries(inks).map(([role, colour]) => "--print-" + role.replace("Ink", "-ink") + ":" + colour).join(";");
}

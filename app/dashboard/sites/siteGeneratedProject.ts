export { parseGeneratedSite, parseSiteGenerationResult, generatedAccentText } from "@/lib/sites/generatedProject";
export const generatedSiteStorageKey = (key: string | null) => key ? key + ":site-preview:v1" : null;

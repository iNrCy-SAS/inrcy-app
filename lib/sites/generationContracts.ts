import type { SiteCreationProjectRequest } from "./step4Contracts";
import type { SiteGenerationJournalSnapshot, SiteGenerationRecoveryEnvelope } from "./siteGenerationJournalContracts";

/** Local, unpublished preview only. All generated strings are plain text. */
export type SiteGenerationRequest = SiteCreationProjectRequest & { instructions?: string; recovery: SiteGenerationRecoveryEnvelope };
export type SiteRefinementRequest = SiteCreationProjectRequest & { project: SiteGeneratedProject; instruction: string; recovery: SiteGenerationRecoveryEnvelope };
export type SiteGeneratedPageId = "home" | "services" | "about" | "approach" | "faq" | "contact";
export type SiteGeneratedSectionType = "hero" | "services" | "story" | "values" | "process" | "contact" | "cta";
export type SiteGeneratedCtaAction = "contact" | "services" | "quote" | "booking";
export type SiteGeneratedSection = {
  type: SiteGeneratedSectionType;
  title: string;
  body: string;
  items: string[];
  cta: { label: string; action: SiteGeneratedCtaAction } | null;
};
export type SiteGeneratedPage = {
  id: SiteGeneratedPageId;
  title: string;
  sections: SiteGeneratedSection[];
};
export type SiteGeneratedSeo = { pages: { id: SiteGeneratedPageId; title: string; description: string }[] };
export type SiteGeneratedImage = { id: string; url: string; width: number; height: number; alt: string; source: "ai" | "upload" };
export type SiteGeneratedVisuals = { hero: SiteGeneratedImage | null; gallery: SiteGeneratedImage[] };
export type SiteGeneratedVideo = { id: string; url: string; alt: string; width: number; height: number; durationSeconds: number; source: "upload" };
export type SiteGeneratedDesign = "editorial" | "organic" | "bold" | "precise" | "studio";
export type SiteGeneratedProject = {
  id: string;
  generatedAt: string;
  title: string;
  tagline: string;
  language: "fr" | "en" | "de" | "es" | "it" | "nl" | "pt" | "th" | "zh";
  tone: "serious" | "warm" | "fun" | "premium" | "direct";
  /** Visual composition, independent from the editorial tone. Optional for older drafts. */
  design?: SiteGeneratedDesign;
  palette: { background: string; surface: string; text: string; accent: string };
  pages: SiteGeneratedPage[];
  /** Exact normalized public brief values, injected by the server, never by the model. */
  contact: { email: string | null; phone: string | null };
  /** Optional for existing drafts; new generations contain one plain-text SEO entry per page. */
  seo?: SiteGeneratedSeo;
  /** Only account-scoped assets validated by the media route; never supplied by the text model. */
  visuals?: SiteGeneratedVisuals;
  /** One verified professional MP4, separate from the photo slots. Optional for older previews. */
  video?: SiteGeneratedVideo | null;
  publicationAllowed: false;
};
export type SiteGenerationResult = {
  ok: true;
  accountId: string;
  version: 1;
  dnaRevision: string;
  persisted: boolean;
  project: SiteGeneratedProject;
  recovery?: SiteGenerationJournalSnapshot;
};

/** New server generations are always admitted and saved durably before success. */
export type SiteDurableGenerationResult = SiteGenerationResult & { persisted: true; recovery: SiteGenerationJournalSnapshot };

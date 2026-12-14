import type { SiteCreationProjectRequest } from "./step4Contracts";
import type { SiteDesignIdentity } from "./siteDesignIdentity";
export type { SiteDesignIdentity } from "./siteDesignIdentity";
import type { SiteProgramReference } from "./siteCreationPrograms";
import type { SiteDesignSystemId } from "./siteDesignSystems";
import type { SiteImportSource } from "./siteImportProvenanceContracts";
import type { SiteGenerationJournalSnapshot, SiteGenerationRecoveryEnvelope } from "./siteGenerationJournalContracts";

/** Local, unpublished preview only. All generated strings are plain text. */
export type SiteGenerationRequest = SiteCreationProjectRequest & { instructions?: string; recovery: SiteGenerationRecoveryEnvelope };
export type SiteRefinementMode = "auto" | "design" | "text" | "seo" | "footer_surface" | "news_surface" | "news_title";
/** Position on the exact immutable sourceProjectHash included in the refinement journal. */
export type SiteBlockTarget = { pageId: SiteGeneratedPageId; sectionIndex: number; part: "auto" | "design" | "text" | "images" };
export type SiteRefinementRequest = SiteCreationProjectRequest & { project: SiteGeneratedProject; instruction: string; refinementMode?: SiteRefinementMode; blockTarget?: SiteBlockTarget; recovery: SiteGenerationRecoveryEnvelope };
export type SiteGeneratedPageId = "home" | "services" | "service2" | "service3" | "area" | "about" | "approach" | "faq" | "contact";
export type SiteGeneratedSectionType = "hero" | "services" | "story" | "values" | "process" | "contact" | "cta";
export type SiteGeneratedCtaAction = "contact" | "services" | "quote" | "booking";
export type SiteGeneratedSection = {
  type: SiteGeneratedSectionType;
  title: string;
  body: string;
  items: string[];
  cta: { label: string; action: SiteGeneratedCtaAction } | null;
  presentation?: SiteBlockPresentation;
};
/** Explicit local overrides. Omitted on historical drafts to preserve their serialization. */
export type SiteBlockPresentation = import("./siteBlockAppearance").SiteBlockAppearance & {
  background?: string;
  layout?: SiteArtDirectionV2["sections"][number]["layouts"][number];
  heroLayout?: SiteArtDirectionV2["hero"];
  /** Visible H1 of this opening only. Navigation and SEO use the page records. */
  heroHeading?: string;
  density?: SiteArtDirectionV2["sections"][number]["density"][number];
  imageIds?: string[];
  /** The owner removed this block's action in the manual editor. */
  hideDefaultCta?: true;
};
export type SiteGeneratedPage = {
  id: SiteGeneratedPageId;
  title: string;
  /** V2-only short, plain navigation text. Historical readers never inject it into V1 hashes. */
  navLabel?: string;
  sections: SiteGeneratedSection[];
};
export type SiteGeneratedSeo = {
  /** Explicitly reviewed search copy. Missing keeps historical rendering byte-identical. */
  version?: 2;
  pages: { id: SiteGeneratedPageId; title: string; description: string }[];
};
export type SiteGeneratedImage = { id: string; url: string; width: number; height: number; alt: string; source: "ai" | "upload"; logoSurface?: string };
export type SiteGeneratedVisuals = { hero: SiteGeneratedImage | null; gallery: SiteGeneratedImage[];
  /** Photos attached directly to a block remain excluded from automatic composition on other pages. */
  blockOnlyIds?: string[];
  /** Current official logo, normalized by the server into its own immutable asset. Never an AI illustration. */
  logo?: SiteGeneratedImage };
export type SiteGeneratedVideo = { id: string; url: string; alt: string; width: number; height: number; durationSeconds: number; source: "upload" };
export type SiteGeneratedDesign = "editorial" | "organic" | "bold" | "precise" | "studio";
/** Versioned composition choices; never arbitrary model CSS/HTML/fonts. Absent on historical drafts. */
export type SiteArtDirectionV1 = {
  version: 1;
  concept: "editorial" | "immersive" | "graphic";
  hero: "split" | "fullbleed" | "editorial";
  typography: "serif-sans" | "modern-sans" | "architectural";
  spacing: "airy" | "balanced" | "compact";
  grid: "asymmetric" | "even" | "stacked";
  rhythm: "alternating" | "progressive" | "consistent";
  imageFrame: "soft" | "arch" | "square";
  imagePosition: "center" | "top" | "bottom";
  detail: "line" | "outline" | "minimal";
  sections: { pageId: SiteGeneratedPageId; layouts: ("split" | "cards" | "statement" | "steps" | "inset")[] }[];
};
/** New composition instructions are finite, plain data; media never identifies an asset or initiates a purchase. */
export type SiteArtDirectionV2 = Omit<SiteArtDirectionV1, "version" | "hero" | "sections"> & {
  version: 2;
  hero: SiteArtDirectionV1["hero"] | "panorama" | "stacked";
  header: "minimal" | "framed" | "split";
  /** Optional, header-only surface. Text contrast is derived locally; never changes the site palette. */
  headerBackground?: string;
  signature: "quiet" | "contrast" | "expressive";
  sections: {
    pageId: SiteGeneratedPageId;
    layouts: ("split" | "cards" | "statement" | "steps" | "inset" | "bento" | "showcase" | "carousel" | "diptych" | "index" | "accordion" | "contact")[];
    opening: "lead" | "compact";
    density: ("brief" | "balanced" | "detailed")[];
    media: ("none" | "feature" | "gallery")[];
  }[];
};
export type SiteArtDirection = SiteArtDirectionV1 | SiteArtDirectionV2;
export type SiteSharedRegions = { footer?: { background: string }; news?: { background?: string; title?: string } };
export type SiteGeneratedProject = {
  legalProfile?: import("./siteLegalProfile").SiteLegalProfile;
  id: string;
  generatedAt: string;
  title: string;
  tagline: string;
  language: "fr" | "en" | "de" | "es" | "it" | "nl" | "pt" | "th" | "zh" | "tr";
  tone: "serious" | "warm" | "fun" | "premium" | "direct";
  /** Visual composition, independent from the editorial tone. Optional for older drafts. */
  design?: SiteGeneratedDesign;
  artDirection?: SiteArtDirection;
  /** Optional chrome of this generated site. Never a source of account widget configuration. */
  sharedRegions?: SiteSharedRegions;
  /** Issued after completing a new program. Missing on imports and historical drafts. */
  creationProgram?: SiteProgramReference;
  /** The selected visual identity is independent from the number of pages in the program. */
  designIdentity?: SiteDesignIdentity;
  designSystem?: SiteDesignSystemId;
  editorialVolume?: "long-form-v1";
  photoStyle?: import("../aiGenerationProfile").AiCommunicationStyle;
  coverStyle?: "immersive";
  /** Approved original import facts; optional so historical JSON and hashes stay unchanged. */
  importSource?: SiteImportSource;
  palette: { background: string; surface: string; text: string; accent: string };
  pages: SiteGeneratedPage[];
  /** Exact normalized public brief values, injected by the server, never by the model. */
  contact: { email: string | null; phone: string | null };
  /** Public intervention areas from the approved ADN; never geographic coordinates invented by a model. */
  serviceAreas?: string[];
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

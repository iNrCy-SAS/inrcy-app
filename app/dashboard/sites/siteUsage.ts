import type { SiteCreationAccessState } from "@/lib/sites/creationAccess";

export type SiteUsageProps = {
  generationWindow?: SiteCreationAccessState["generationWindow"];
  aiEdits?: SiteCreationAccessState["aiEdits"];
  onAiEditsRefresh?: () => void;
  onRecharge?: () => void;
};

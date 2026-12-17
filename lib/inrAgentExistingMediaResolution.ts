import "server-only";
import type { BoosterVideoChannelKey } from "./boosterVideoSettings.ts";
import type { InrAgentAutomationSettings, InrAgentTheme } from "./inrAgentSettings.ts";
import { isInrAgentExistingMediaChoice, isInrAgentLibraryChoice, type InrAgentPublicationMediaChoice } from "./inrAgentPublicationMediaMix.ts";
import type { ImageBankAsset, InrAgentPublicationPreparationContext } from "./inrAgentPublicationPreparationTypes.ts";
import { InrAgentMediaUnderstandingError, isPermanentlyUnreadableInrAgentMedia } from "./inrAgentMediaUnderstandingError.ts";
import { resolveInrAgentLibraryMedia, type LibraryResolution } from "@/lib/inrAgentLibraryResolution";
import { prepareInrAgentExistingPublicationImages } from "@/lib/inrAgentPublicationMediaAnalysis";
import { selectInrAgentPublicationMedia, selectInrAgentReplacementImage } from "@/lib/inrAgentPublicationMediaSelection";

type ExistingChoice = "imageBank" | "librarySingle" | "libraryVideo";
export type ExistingMediaResolution = Omit<LibraryResolution, "choice" | "selection"> & {
  choice: InrAgentPublicationMediaChoice;
  selection?: Awaited<ReturnType<typeof selectInrAgentPublicationMedia>>;
};

/** Resolve free, usable sources before the normal credit preflight. This does
 * not enable saved AI checkboxes: generation is only the final safety net. */
export async function resolveInrAgentExistingMedia(args: {
  context: InrAgentPublicationPreparationContext;
  business: Record<string, unknown> | null;
  automation: InrAgentAutomationSettings;
  theme: InrAgentTheme;
  choice: ExistingChoice;
  channels: BoosterVideoChannelKey[];
  snapshot?: Record<string, unknown>;
}): Promise<ExistingMediaResolution> {
  const { context, business, automation, theme, choice, channels, snapshot } = args;
  // A checkpoint is saved before the first billable render. New uploads or
  // bank entries must not switch that request to another source on a retry.
  if (snapshot?.mediaChoice === "singleImage" || snapshot?.mediaChoice === "video8s") {
    return { choice: snapshot.mediaChoice, fallback: "ai", exclusions: [] };
  }
  const compatibleImage = channels.some(channel => channel !== "youtube_shorts" && channel !== "dailymotion");
  const choices: ExistingChoice[] = [choice];
  const replay = snapshot?.mediaChoice;
  if (isInrAgentExistingMediaChoice(replay) && replay !== choice) choices.unshift(replay);
  for (const alternate of ["librarySingle", "imageBank", "libraryVideo"] as const) {
    if (!choices.includes(alternate) && (automation.publicationMediaMix?.[alternate] ?? 0) > 0) choices.push(alternate);
  }
  let temporaryFailure: InrAgentMediaUnderstandingError | undefined;
  for (const candidate of choices) {
    if (candidate !== "libraryVideo" && !compatibleImage) continue;
    try {
      if (isInrAgentLibraryChoice(candidate)) {
        const result = await resolveInrAgentLibraryMedia({
          userId: context.accountId, choice: candidate, channels,
          snapshot: candidate === replay || candidate === choice ? snapshot : undefined,
        });
        // A library's AI result is a proposal, not a render. Try the other
        // selected existing sources before taking that proposal.
        if (result.fallback !== "ai") return {
          ...result, fallback: candidate !== choice ? (result.choice === "libraryVideo" ? "video" : "image") : result.fallback,
        };
        continue;
      }
      const saved = Array.isArray(snapshot?.existingAssets) && replay === "imageBank"
        ? snapshot.existingAssets[0] as ImageBankAsset | undefined : undefined;
      const reuse = saved?.librarySource === "inrcy_image_bank" && (saved.mediaType || saved.kind || "image") === "image";
      const selection = await selectInrAgentPublicationMedia({
        context, business, automation, agentTheme: theme, ghostOnlyPublication: false,
        automaticMediaKind: "image", requestedImageCount: 1, mediaChoice: "imageBank", reuseSelection: reuse,
      });
      let asset: ImageBankAsset | undefined = reuse ? saved : selection.fallbackAssets[0];
      const excluded: ImageBankAsset[] = [];
      const started = Date.now();
      while (asset && excluded.length < 40 && Date.now() - started < 60_000) {
        excluded.push(asset);
        try {
          const preparedImages = await prepareInrAgentExistingPublicationImages([asset], async () => null);
          if (!preparedImages.imagesForAI.get(asset)?.length) throw new InrAgentMediaUnderstandingError("invalid_image");
          return {
            choice: "imageBank", exclusions: [], preparedImages,
            fallback: choice !== "imageBank" ? "image" : undefined,
            selection: {
              ...selection, fallbackAssets: preparedImages.assets,
              diversifiedMediaSelection: { ...selection.diversifiedMediaSelection, media: preparedImages.assets[0] },
            },
          };
        } catch (error) {
          if (!isPermanentlyUnreadableInrAgentMedia(error)) throw error;
        }
        const next = await selectInrAgentReplacementImage({
          context, business, agentTheme: theme, preferredSource: "image_bank", bankOnly: true,
          recentMediaUsage: selection.recentMediaUsage, excluded,
        });
        if (next && excluded.some(item => item.id === next.id || item.storagePath === next.storagePath)) break;
        asset = next || undefined;
      }
    } catch (error) {
      if (isPermanentlyUnreadableInrAgentMedia(error)) continue;
      if (!(error instanceof InrAgentMediaUnderstandingError)) throw error;
      temporaryFailure = error;
    }
  }
  // Do not bill because a temporary outage prevented checking a source.
  if (temporaryFailure) throw temporaryFailure;
  return { choice: compatibleImage ? "singleImage" : "video8s", fallback: "ai", exclusions: [] };
}

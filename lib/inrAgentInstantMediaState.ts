import "server-only";
import { inrAgentPublicationMediaAt } from "@/lib/inrAgentEditorialMediaPolicy";
import { inrAgentMixedVideoInterval, type InrAgentPublicationMediaMix } from "@/lib/inrAgentPublicationMediaMix";

export async function loadInstantMediaMixState(supabase: any, userId: string, mediaTypes: unknown, mix?: InrAgentPublicationMediaMix) {
  const metadata = {preparedManually: true, editorialPlan: false};
  const query = (recent = false) => supabase.from("inr_agent_actions")
    .select(recent ? "media_type:payload->>mediaType" : "id", recent ? {} : {count: "exact", head: true}).eq("user_id", userId)
    .eq("automation_key", "publish").contains("metadata", metadata);
  const [total, video] = await Promise.all([query(),query().contains("payload",{mediaType:"video"})]);
  if (total.error || video.error) {
    console.warn("[inr-agent] instant media mix history unavailable", {userId});
    return {preparedPublications:0,videoPublications:0,...inrAgentPublicationMediaAt(1,mediaTypes,undefined,mix),historyAvailable:false};
  }
  const preparedPublications = Math.max(0,total.count || 0);
  const videoPublications = Math.max(0,video.count || 0);
  const next = inrAgentPublicationMediaAt(preparedPublications+1,mediaTypes,undefined,mix);
  const interval = inrAgentMixedVideoInterval(mix);
  if (interval && next.mediaKind === "video" && videoPublications > 0) {
    // A previous video-only selection may have put a video right before this
    // slot. Count the delivered medium, not a library video replaced by a photo.
    const recent = await query(true).order("created_at", { ascending: false })
      .order("id", { ascending: false }).limit(interval - 1);
    const historyAvailable = !recent.error && Array.isArray(recent.data);
    if (!historyAvailable || recent.data.some((row: { media_type: string | null }) => row.media_type === "video")) {
      // Skip this video without shifting the cadence or catching up later.
      const still = inrAgentPublicationMediaAt(preparedPublications+2,mediaTypes,undefined,mix);
      return { preparedPublications, videoPublications, ...still, historyAvailable };
    }
  }
  return { preparedPublications, videoPublications, ...next, historyAvailable: true };
}

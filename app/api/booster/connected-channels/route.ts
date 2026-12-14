import { isChannelReleased } from "../../../../lib/socialChannelRelease.ts";
import { isMetaChannelPilotEnabledForActorAndAccount } from "@/lib/metaChannelRolloutServer";
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/requireUser";
import { hasXChannelAccess } from "@/lib/xChannelAccess";
import { hasSnapchatAccess } from "@/lib/premiumSocialAccess";
import { getChannelConnectionStates } from "@/lib/channelConnectionState";
import { getGmbToken } from "@/lib/googleBusiness";
import type { GmbVerificationStatus } from "@/lib/googleBusinessVerification";
import { getAppBubbleAccessMapForUser } from "@/lib/appBubbleAccessServer";
import { isBubbleEnabled } from "@/lib/bubbleAccess";
import { ensureSystemManagedInrSearch } from "@/lib/inrSearchProvisioning";
import { buildInrSearchPublicUrl, getInrSearchPublicStatus } from "@/lib/inrSearchPublic";
import {
  isOfficialPublicationChannelConnected,
  publicationChannelRequiresReconnect,
} from "@/lib/publicationChannelAvailability";
import { log } from "@/lib/observability/logger";

export const dynamic = "force-dynamic";


function decodeDisplayText(value: unknown) {
  let text = String(value || "").trim();
  if (!text) return "";
  text = text.replace(/\+/g, " ");
  for (let i = 0; i < 2; i += 1) {
    if (!/%[0-9a-f]{2}/i.test(text)) break;
    try {
      const decoded = decodeURIComponent(text);
      if (decoded === text) break;
      text = decoded;
    } catch {
      break;
    }
  }
  return text.replace(/\s+/g, " ").trim();
}

function titleCaseDisplayName(value: string) {
  const text = decodeDisplayText(value)
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "";
  if (/[A-ZÀ-ÖØ-Þ]/.test(text)) return text;
  return text
    .split(" ")
    .map((part) => (part ? `${part.charAt(0).toUpperCase()}${part.slice(1)}` : part))
    .join(" ");
}

function normalizeUrl(input: unknown) {
  const raw = decodeDisplayText(input);
  if (!raw) return null;
  const candidate = /^(https?:)?\/\//i.test(raw)
    ? raw.startsWith("//")
      ? `https:${raw}`
      : raw
    : /^www\./i.test(raw) || /^[a-z0-9.-]+\.[a-z]{2,}(?:[/:?#].*)?$/i.test(raw)
      ? `https://${raw}`
      : "";
  if (!candidate) return null;
  try {
    return new URL(candidate);
  } catch {
    return null;
  }
}

function displayDomain(input: unknown) {
  const url = normalizeUrl(input);
  if (!url) return titleCaseDisplayName(decodeDisplayText(input));
  const host = url.hostname.replace(/^www\./i, "");
  const path = url.pathname.replace(/^\/+|\/+$/g, "");
  if (!path) return host;
  return `${host}/${decodeDisplayText(path)}`;
}

function firstMeaningfulPathPart(url: URL, ignored: string[] = []) {
  const ignoredSet = new Set(ignored.map((part) => part.toLowerCase()));
  const parts = url.pathname
    .split("/")
    .map((part) => decodeDisplayText(part))
    .filter(Boolean)
    .filter((part) => !ignoredSet.has(part.toLowerCase()));
  return parts[parts.length - 1] || "";
}

function looksTechnical(value: string) {
  const text = decodeDisplayText(value).trim();
  if (!text) return true;
  if (/^urn:/i.test(text)) return true;
  if (/^(accounts\/[^/]+\/)?locations\/\d+$/i.test(text)) return true;
  if (/^\d{6,}$/.test(text)) return true;
  if (/^[a-z]{1,8}_[a-z0-9_-]{18,}$/i.test(text)) return true;
  return false;
}

function cleanBusinessName(input: unknown) {
  let text = decodeDisplayText(input);
  if (!text) return "";

  const url = normalizeUrl(text);
  if (url) {
    const host = url.hostname.replace(/^www\./i, "");
    if (/google\./i.test(host)) {
      text = decodeDisplayText(
        url.searchParams.get("query") || url.searchParams.get("q") || firstMeaningfulPathPart(url),
      );
    } else if (/facebook\.com$/i.test(host)) {
      text = firstMeaningfulPathPart(url, ["pages", "profile.php", "people"]);
    } else if (/linkedin\.com$/i.test(host)) {
      text = firstMeaningfulPathPart(url, ["company", "in", "showcase", "school"]);
    } else if (/youtube\.com$/i.test(host) || /youtu\.be$/i.test(host)) {
      text = firstMeaningfulPathPart(url, ["channel", "c", "user"]);
    } else {
      return displayDomain(url.toString());
    }
  }

  text = decodeDisplayText(text)
    .replace(/^accounts\/[^/]+\/locations\//i, "")
    .replace(/^locations\//i, "")
    .replace(/^pages\//i, "")
    .replace(/^company\//i, "")
    .replace(/^in\//i, "")
    .replace(/^@+/, "")
    .trim();

  if (looksTechnical(text)) return "";
  if (/^https?:\/\//i.test(text)) return "";
  if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(text)) return text.replace(/^www\./i, "");

  return titleCaseDisplayName(text);
}

function cleanSocialHandle(input: unknown) {
  let text = decodeDisplayText(input);
  if (!text) return "";
  const url = normalizeUrl(text);
  if (url) {
    const host = url.hostname.replace(/^www\./i, "");
    if (/(^|\.)tiktok\.com$/i.test(host) && !/^\/@/i.test(url.pathname)) {
      return "";
    }
    text = firstMeaningfulPathPart(url, ["@"]);
  }
  text = decodeDisplayText(text).replace(/^@+/, "").replace(/^\/+|\/+$/g, "").trim();
  if (!text || looksTechnical(text) || /\s/.test(text)) return "";
  return `@${text}`;
}

function firstCleanLabel(candidates: unknown[], fallback: string, formatter: (value: unknown) => string) {
  for (const candidate of candidates) {
    const label = formatter(candidate);
    if (label) return label;
  }
  return fallback;
}

export async function GET() {
  try {
    const { supabase, errorResponse, activeUserId, authUserId } = await requireUser();
    if (errorResponse) return errorResponse;

    const viewer = { actorAuthUserId: authUserId };
    const [states, bubbleAccess, provisioned, xChannelAccess, snapchatAccess] = await Promise.all([
      getChannelConnectionStates(supabase, activeUserId, undefined, viewer),
      getAppBubbleAccessMapForUser(supabase, activeUserId),
      ensureSystemManagedInrSearch(supabase, activeUserId),
      hasXChannelAccess(activeUserId, authUserId),
      hasSnapchatAccess(activeUserId, authUserId),
    ]);
    const metaPilotEnabled = await isMetaChannelPilotEnabledForActorAndAccount(supabase, activeUserId);
    const channelEnabled = {
      site_web: isBubbleEnabled(bubbleAccess, "site_web"),
      inr_search: isBubbleEnabled(bubbleAccess, "inr_search"),
      gmb: isBubbleEnabled(bubbleAccess, "gmb"),
      facebook: isBubbleEnabled(bubbleAccess, "facebook"),
      instagram: isBubbleEnabled(bubbleAccess, "instagram") && (states.instagram.authMode !== "instagram_login" || metaPilotEnabled),
      threads: metaPilotEnabled && isBubbleEnabled(bubbleAccess, "threads"),
      bluesky: Boolean(states.bluesky?.premiumSocialAccess && isBubbleEnabled(bubbleAccess, "bluesky")),
      dailymotion: Boolean(states.dailymotion?.premiumSocialAccess && isBubbleEnabled(bubbleAccess, "dailymotion")),
      snapchat: Boolean(snapchatAccess && states.snapchat?.premiumSocialAccess && isBubbleEnabled(bubbleAccess, "snapchat", snapchatAccess)),
      linkedin: isBubbleEnabled(bubbleAccess, "linkedin"),
      tiktok: isBubbleEnabled(bubbleAccess, "tiktok"),
      youtube_shorts: isBubbleEnabled(bubbleAccess, "youtube_shorts"),
      pinterest: isBubbleEnabled(bubbleAccess, "pinterest"),
      x: xChannelAccess && isBubbleEnabled(bubbleAccess, "x"),
    } as const;
    const inrSearchEnabled = channelEnabled.inr_search;
    const inrSearchStatus = inrSearchEnabled
      ? await getInrSearchPublicStatus(provisioned.inrSearch.slug)
      : null;
    const inrSearchPublished = Boolean(inrSearchStatus?.published);
    const inrSearchUrl = provisioned.inrSearch.slug
      ? buildInrSearchPublicUrl(provisioned.inrSearch.slug)
      : null;
    let gmbVerificationStatus: GmbVerificationStatus = states.gmb.verification_status || "unknown";
    if (channelEnabled.gmb && isOfficialPublicationChannelConnected(states.gmb)
      && states.gmb.account_name && states.gmb.resource_id && gmbVerificationStatus === "unknown") {
      try {
        // This purpose only performs the bounded verification read. Its success
        // guarantees the exact selected fiche is verified; it never sends a post.
        const token = await getGmbToken({ supabase, userId: activeUserId, purpose: "publication", accountName: states.gmb.account_name, locationName: states.gmb.resource_id });
        if (token?.accessToken) gmbVerificationStatus = "verified";
        else states.gmb = (await getChannelConnectionStates(supabase, activeUserId, undefined, viewer)).gmb;
      } catch (error) {
        const status = error && typeof error === "object" && "verificationStatus" in error ? error.verificationStatus : "unknown";
        gmbVerificationStatus = status === "pending" || status === "required" || status === "restricted" ? status : "unknown";
      }
    }
    const gmbStatusLabel = gmbVerificationStatus === "pending" ? "Validation Google en cours"
      : gmbVerificationStatus === "required" ? "Validation Google requise"
        : gmbVerificationStatus === "restricted" ? "Action requise chez Google"
          : gmbVerificationStatus === "unknown" && isOfficialPublicationChannelConnected(states.gmb) ? "Validation Google momentanément indisponible" : null;
    const response = {
      channels: {
        site_web: channelEnabled.site_web && isOfficialPublicationChannelConnected(states.site_web),
        inr_search: channelEnabled.inr_search && inrSearchPublished,
        gmb: channelEnabled.gmb && isOfficialPublicationChannelConnected(states.gmb) && gmbVerificationStatus === "verified",
        facebook: channelEnabled.facebook && isOfficialPublicationChannelConnected(states.facebook),
        instagram: channelEnabled.instagram && isOfficialPublicationChannelConnected(states.instagram),
        threads: channelEnabled.threads && isOfficialPublicationChannelConnected(states.threads),
        bluesky: channelEnabled.bluesky && isOfficialPublicationChannelConnected(states.bluesky),
        dailymotion: channelEnabled.dailymotion && isOfficialPublicationChannelConnected(states.dailymotion),
        snapchat: channelEnabled.snapchat && isOfficialPublicationChannelConnected(states.snapchat),
        linkedin: channelEnabled.linkedin && isOfficialPublicationChannelConnected(states.linkedin),
        tiktok: channelEnabled.tiktok && isOfficialPublicationChannelConnected(states.tiktok),
        youtube_shorts: channelEnabled.youtube_shorts && isOfficialPublicationChannelConnected(states.youtube_shorts),
        pinterest:
          channelEnabled.pinterest &&
          isOfficialPublicationChannelConnected(states.pinterest) &&
          Boolean(states.pinterest.default_board_id),
        x: channelEnabled.x && isOfficialPublicationChannelConnected(states.x),
      },
      channelDetails: {
        site_web: {
          type: "url",
          label: firstCleanLabel([states.site_web.url], "Site web connecté", displayDomain),
          href: states.site_web.url,
          connectionStatus: states.site_web.connected ? "connected" : "disconnected",
          disabled: !channelEnabled.site_web,
        },
        inr_search: {
          type: "page",
          label: inrSearchPublished ? "Page iNr'Search publiée" : "Page iNr'Search indisponible",
          href: inrSearchPublished ? inrSearchUrl : null,
          connectionStatus: inrSearchPublished ? "connected" : "disconnected",
          disabled: !channelEnabled.inr_search,
        },
        gmb: {
          type: "location",
          label: firstCleanLabel(
            [states.gmb.resource_label, states.gmb.url, states.gmb.resource_id],
            "Fiche Google connectée",
            cleanBusinessName,
          ),
          href: states.gmb.url,
          connectionStatus: states.gmb.connection_status,
          requiresReconnect: publicationChannelRequiresReconnect(states.gmb),
          verificationStatus: gmbVerificationStatus,
          statusLabel: gmbStatusLabel,
          availabilityError: channelEnabled.gmb && isOfficialPublicationChannelConnected(states.gmb) && gmbVerificationStatus === "unknown",
          disabled: !channelEnabled.gmb,
        },
        facebook: {
          type: "page",
          label: firstCleanLabel(
            [states.facebook.resource_label, states.facebook.page_url, states.facebook.resource_id],
            "Page Facebook connectée",
            cleanBusinessName,
          ),
          href: states.facebook.page_url,
          connectionStatus: states.facebook.connection_status,
          requiresReconnect: publicationChannelRequiresReconnect(states.facebook),
          disabled: !channelEnabled.facebook,
        },
        threads: {
          type: "account", label: firstCleanLabel([states.threads.username, states.threads.profile_url], "Compte Threads connecté", cleanSocialHandle),
          href: states.threads.profile_url, connectionStatus: states.threads.connection_status,
          requiresReconnect: publicationChannelRequiresReconnect(states.threads), disabled: !channelEnabled.threads,
        },
        bluesky: {
          type: "account", label: states.bluesky?.username || "Bluesky",
          href: states.bluesky?.profile_url ?? null, connectionStatus: states.bluesky?.connection_status || "disconnected",
          requiresReconnect: Boolean(states.bluesky?.requiresUpdate), disabled: !channelEnabled.bluesky,
        },
        dailymotion: {
          type: "account", label: states.dailymotion?.username || "Dailymotion",
          href: states.dailymotion?.profile_url ?? null, connectionStatus: states.dailymotion?.connection_status || "disconnected",
          requiresReconnect: Boolean(states.dailymotion?.requiresUpdate), disabled: !channelEnabled.dailymotion,
        },
        snapchat: {
          type: "account", label: states.snapchat?.username || "Snapchat",
          href: states.snapchat?.profile_url ?? null, connectionStatus: states.snapchat?.connection_status || "disconnected",
          requiresReconnect: Boolean(states.snapchat?.requiresUpdate), disabled: !channelEnabled.snapchat,
        },
        instagram: {
          type: "account",
          label: firstCleanLabel(
            [states.instagram.username, states.instagram.profile_url],
            "Compte Instagram connecté",
            cleanSocialHandle,
          ),
          href: states.instagram.profile_url,
          connectionStatus: states.instagram.connection_status,
          requiresReconnect: publicationChannelRequiresReconnect(states.instagram),
          disabled: !channelEnabled.instagram,
        },
        linkedin: {
          type: states.linkedin.organization_id ? "page" : "profile",
          label: firstCleanLabel(
            states.linkedin.organization_id
              ? [states.linkedin.organization_name, states.linkedin.organization_url, states.linkedin.display_name]
              : [states.linkedin.display_name, states.linkedin.profile_url, states.linkedin.organization_name],
            states.linkedin.organization_id ? "Page LinkedIn connectée" : "Compte LinkedIn connecté",
            cleanBusinessName,
          ),
          href: states.linkedin.organization_id
            ? states.linkedin.organization_url
            : states.linkedin.profile_url,
          connectionStatus: states.linkedin.connection_status,
          requiresReconnect: publicationChannelRequiresReconnect(states.linkedin),
          disabled: !channelEnabled.linkedin,
        },
        tiktok: {
          type: "account",
          label: firstCleanLabel(
            [states.tiktok.username, states.tiktok.profile_url],
            "Compte TikTok connecté",
            cleanSocialHandle,
          ),
          href: states.tiktok.profile_url,
          connectionStatus: states.tiktok.connection_status,
          requiresReconnect: publicationChannelRequiresReconnect(states.tiktok),
          disabled: !channelEnabled.tiktok,
        },
        youtube_shorts: {
          type: "channel",
          label: firstCleanLabel(
            [states.youtube_shorts.channel_name, states.youtube_shorts.channel_url],
            "Chaîne YouTube connectée",
            cleanBusinessName,
          ),
          href: states.youtube_shorts.channel_url,
          connectionStatus: states.youtube_shorts.connection_status,
          requiresReconnect: publicationChannelRequiresReconnect(states.youtube_shorts),
          disabled: !channelEnabled.youtube_shorts,
        },
        pinterest: {
          type: "account",
          label: firstCleanLabel(
            [states.pinterest.username, states.pinterest.default_board_name, states.pinterest.profile_url],
            "Compte Pinterest connecté",
            cleanBusinessName,
          ),
          href: states.pinterest.profile_url,
          connectionStatus: states.pinterest.connection_status,
          requiresReconnect: publicationChannelRequiresReconnect(states.pinterest),
          disabled: !channelEnabled.pinterest,
        },
        x: {
          type: "account",
          label: firstCleanLabel(
            [states.x.username, states.x.display_name, states.x.profile_url],
            "Compte X connecté",
            cleanSocialHandle,
          ),
          href: states.x.profile_url,
          connectionStatus: states.x.connection_status,
          requiresReconnect: publicationChannelRequiresReconnect(states.x),
          disabled: !channelEnabled.x,
        },
      },
    };
    for (const key of ["snapchat", "bluesky", "dailymotion", "x"] as const) {
      if (key === "x" ? xChannelAccess : key === "snapchat" ? channelEnabled.snapchat : states[key]?.premiumSocialAccess && isChannelReleased(key)) continue;
      Reflect.deleteProperty(response.channels, key);
      Reflect.deleteProperty(response.channelDetails, key);
    }
    return NextResponse.json(response);
  } catch (error) {
    log.error("booster_connected_channels_sync_failed", {
      route: "booster_connected_channels",
      error_type: error instanceof Error ? error.name : typeof error,
    });
    return NextResponse.json(
      {
        ok: false,
        code: "channel_state_unavailable",
        error: "L'état des canaux est temporairement indisponible.",
      },
      { status: 503 },
    );
  }
}

import { readLinkedInMetricNumber } from "@/lib/linkedinMetricEvidence";

const LI_API = "https://api.linkedin.com/rest";
const LI_VERSION = process.env.LINKEDIN_API_VERSION || "202604";

type Dict = Record<string, unknown>;
type MetricComponent = { totals: Record<string, number>; errors?: string[] };

function addMeasured(target: Record<string, number>, key: string, value: unknown): boolean {
  const number = readLinkedInMetricNumber(value);
  if (number === null) return false;
  target[key] = (target[key] ?? 0) + number;
  return true;
}

function measurementEvidence(totals: Record<string, number>) {
  return { version: 1, fields: Object.keys(totals).sort() };
}

function asRecord(value: unknown): Dict {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Dict)
    : {};
}

type LinkedInFetchOptions = {
  extraHeaders?: Record<string, string>;
  useRestHeaders?: boolean;
};

export function isLinkedInRateLimitMessage(message: unknown): boolean {
  const text = String(message || "").toLowerCase();
  return (
    text.includes("throttle") ||
    text.includes("rate limit") ||
    text.includes("resource level") ||
    text.includes("application day limit") ||
    text.includes("utilisation maximale") ||
    text.includes("étranglé") ||
    text.includes("etrangle")
  );
}

export function getLinkedInNextUtcResetIso(now = new Date()): string {
  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() + 1,
      0,
      15,
      0,
      0,
    ),
  ).toISOString();
}

async function fetchLinkedInJson(
  url: string,
  accessToken: string,
  options?: LinkedInFetchOptions,
) {
  const useRestHeaders = options?.useRestHeaders ?? url.includes("/rest/");
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(useRestHeaders
        ? {
            "X-Restli-Protocol-Version": "2.0.0",
            "Linkedin-Version": LI_VERSION,
          }
        : {}),
      "Content-Type": "application/json",
      ...(options?.extraHeaders || {}),
    },
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(
      data?.message ||
        data?.error_description ||
        data?.error ||
        `HTTP ${res.status}`,
    ) as Error & { status?: number; details?: unknown };
    err.status = res.status;
    err.details = data;
    throw err;
  }
  return data;
}

async function fetchFirstOk(
  urls: string[],
  accessToken: string,
  options?: LinkedInFetchOptions,
) {
  const errors: string[] = [];
  for (const url of urls) {
    try {
      return await fetchLinkedInJson(url, accessToken, options);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  throw new Error(errors[0] || "LinkedIn API error");
}

export type LinkedInMetrics = {
  range: { since: string; until: string };
  totals: Record<string, number>;
  raw?: unknown;
};

function toMs(d: Date): number {
  return d.getTime();
}

function toDateRangeParam(start: Date, end: Date): string {
  // Rest.li 2.0 requires its record delimiters to remain literal in the URL.
  // Encoding the whole record produces HTTP 400 "Invalid query parameters".
  // These fields are numeric date components, so no user text needs escaping.
  return `(start:(year:${start.getUTCFullYear()},month:${start.getUTCMonth() + 1},day:${start.getUTCDate()}),end:(year:${end.getUTCFullYear()},month:${end.getUTCMonth() + 1},day:${end.getUTCDate()}))`;
}

function toRestTimeParams(start: Date, end: Date) {
  return {
    "timeIntervals.timeGranularityType": "DAY",
    "timeIntervals.timeRange.start": String(toMs(start)),
    "timeIntervals.timeRange.end": String(toMs(end)),
  };
}

function toRestTimeIntervalValue(start: Date, end: Date): string {
  return `(timeRange:(start:${toMs(start)},end:${toMs(end)}),timeGranularityType:DAY)`;
}

function buildLinkedInTimeBoundUrls(baseUrl: string, start: Date, end: Date) {
  // LinkedIn est strict sur les paramètres Rest.li et certaines versions REST/v2
  // n'acceptent pas exactement la même écriture. On tente plusieurs formes,
  // puis le caller peut ajouter un fallback sans borne de temps si besoin.
  const sep = baseUrl.includes("?") ? "&" : "?";
  const interval = toRestTimeIntervalValue(start, end);
  const intervalAlt = `(timeGranularityType:DAY,timeRange:(start:${toMs(start)},end:${toMs(end)}))`;
  const restli2 = `${baseUrl}${sep}timeIntervals=${encodeURIComponent(interval)}`;
  const restli2Alt = `${baseUrl}${sep}timeIntervals=${encodeURIComponent(intervalAlt)}`;
  const restli2Raw = `${baseUrl}${sep}timeIntervals=${interval}`;
  const dotted = `${baseUrl}${sep}${new URLSearchParams(toRestTimeParams(start, end)).toString()}`;
  return [restli2, restli2Alt, restli2Raw, dotted];
}

function pickPageStatistics(el: Dict): Dict {
  const direct =
    el.totalPageStatistics && typeof el.totalPageStatistics === "object"
      ? (el.totalPageStatistics as Dict)
      : null;
  if (direct) return direct;
  return el.pageStatistics && typeof el.pageStatistics === "object"
    ? (el.pageStatistics as Dict)
    : {};
}

function extractOrgPageViewCount(el: Dict): number | null {
  const pageStatistics = pickPageStatistics(el);
  const views =
    pageStatistics.views && typeof pageStatistics.views === "object"
      ? (pageStatistics.views as Dict)
      : {};
  const allPageViews = readLinkedInMetricNumber(
    ((views.allPageViews as Dict | undefined) || {}).pageViews,
  );
  if (allPageViews !== null) return allPageViews;

  const overviewPageViews = readLinkedInMetricNumber(
    ((views.overviewPageViews as Dict | undefined) || {}).pageViews,
  );
  if (overviewPageViews !== null) return overviewPageViews;

  const allDesktop = readLinkedInMetricNumber(
    ((views.allDesktopPageViews as Dict | undefined) || {}).pageViews,
  );
  const allMobile = readLinkedInMetricNumber(
    ((views.allMobilePageViews as Dict | undefined) || {}).pageViews,
  );
  if (allDesktop !== null && allMobile !== null) return allDesktop + allMobile;
  const desktop = readLinkedInMetricNumber(asRecord(views.desktopOverviewPageViews).pageViews);
  const mobile = readLinkedInMetricNumber(asRecord(views.mobileOverviewPageViews).pageViews);
  return desktop !== null && mobile !== null ? desktop + mobile : null;
}

function sumCustomButtonClicks(items: unknown): number | null {
  if (!Array.isArray(items)) return null;
  const values = items.flatMap(item => {
    const rec = asRecord(item);
    const value = [rec.clicks, rec.clickCount, rec.pageClicks].map(readLinkedInMetricNumber).find(value => value !== null);
    return value === undefined ? [] : [value];
  });
  return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
}

function extractOrgPageClickCount(el: Dict): number | null {
  const pageStatistics = pickPageStatistics(el);
  const clicks =
    pageStatistics.clicks && typeof pageStatistics.clicks === "object"
      ? (pageStatistics.clicks as Dict)
      : {};
  const values = [
    readLinkedInMetricNumber(asRecord(clicks.careersPageClicks).pageClicks),
    readLinkedInMetricNumber(asRecord(clicks.overviewPageClicks).pageClicks),
    readLinkedInMetricNumber(asRecord(clicks.customButtonClicks).pageClicks),
    sumCustomButtonClicks(clicks.desktopCustomButtonClickCounts),
    sumCustomButtonClicks(clicks.mobileCustomButtonClickCounts),
  ].filter((value): value is number => value !== null);
  return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
}

function parseMetricType(metricType: unknown): string {
  if (typeof metricType === "string") return metricType;
  if (metricType && typeof metricType === "object") {
    const values = Object.values(metricType as Dict);
    for (const value of values) {
      if (typeof value === "string") return value;
    }
  }
  return "";
}

function aggregatePostAnalyticsElements(
  elements: unknown,
): Record<string, number> {
  const totals: Record<string, number> = {};
  if (!Array.isArray(elements)) return totals;
  const fields: Record<string, string> = {
    IMPRESSION: "impressionCount", MEMBERS_REACHED: "uniqueImpressionsCount",
    REACTION: "likeCount", COMMENT: "commentCount", RESHARE: "shareCount",
    POST_SEND: "postSendCount", POST_SAVE: "postSaveCount", LINK_CLICKS: "linkClickCount",
    PREMIUM_CTA_CLICKS: "premiumCtaClickCount", FOLLOWER_GAINED_FROM_CONTENT: "followerGainedFromContentCount",
    PROFILE_VIEW_FROM_CONTENT: "profileViewFromContentCount",
  };
  for (const raw of elements) {
    const row = raw && typeof raw === "object" ? (raw as Dict) : {};
    const metric = parseMetricType(row.metricType).toUpperCase();
    if (fields[metric]) addMeasured(totals, fields[metric], row.count);
  }
  return totals;
}

function normalizeTotals(
  input: Record<string, number>,
  normalizedInputs = false,
): Record<string, number> {
  const out = Object.fromEntries(Object.entries(input).filter(([, value]) => readLinkedInMetricNumber(value) !== null));
  const alias = (keys: string[]) => {
    const key = keys.find(key => Object.hasOwn(out, key));
    if (key) for (const target of keys) out[target] = out[key];
  };
  alias(["impressionCount", "impressions"]);
  alias(["uniqueImpressionsCount", "uniqueImpressions"]);
  alias(["likeCount", "likes"]); alias(["commentCount", "comments"]); alias(["shareCount", "shares"]);
  alias(["followerCount", "memberFollowersCount", "followers"]);
  alias(["profileViews", "profileViewFromContentCount"]);
  // Canonical values take precedence: normalizing an aggregate a second time
  // must not add its component aliases again or invent missing measurements.
  if (!normalizedInputs) {
    const clicks = ["clickCount", "linkClickCount", "premiumCtaClickCount", "pageClicks"].filter(key => Object.hasOwn(out, key));
    if (clicks.length) out.clickCount = clicks.reduce((sum, key) => sum + out[key], 0);
  }
  alias(["clickCount", "clicks"]);
  if (!Object.hasOwn(out, "newFollowers") && Object.hasOwn(out, "followerGainedFromContentCount")) out.newFollowers = out.followerGainedFromContentCount;
  if (!Object.hasOwn(out, "newFollowers") && ["organicFollowerCount", "paidFollowerCount"].every(key => Object.hasOwn(out, key))) out.newFollowers = out.organicFollowerCount + out.paidFollowerCount;
  if (!Object.hasOwn(out, "engagements") && ["likeCount", "commentCount", "shareCount"].every(key => Object.hasOwn(out, key))) {
    out.engagements = ["likeCount", "commentCount", "shareCount", "postSaveCount", "postSendCount"]
      .filter(key => Object.hasOwn(out, key)).reduce((sum, key) => sum + out[key], 0);
  }
  return out;
}

function mergeTotals(
  target: Record<string, number>,
  source: Record<string, number>,
) {
  for (const [key, value] of Object.entries(source)) {
    addMeasured(target, key, value);
  }
}

function hasLinkedInSignal(totals: Record<string, number>): boolean {
  return [
    "impressions",
    "impressionCount",
    "uniqueImpressionsCount",
    "engagements",
    "likes",
    "likeCount",
    "comments",
    "commentCount",
    "shares",
    "shareCount",
    "clicks",
    "clickCount",
    "linkClickCount",
    "premiumCtaClickCount",
    "pageClicks",
    "profileViews",
    "profileViewFromContentCount",
    "pageViews",
    "followers",
    "followerCount",
    "memberFollowersCount",
    "newFollowers",
    "followerGainedFromContentCount",
    "organicFollowerCount",
    "paidFollowerCount",
    "postsPublished",
    "postSaveCount",
    "postSendCount",
  ].some((key) => Object.hasOwn(totals, key) && readLinkedInMetricNumber(totals[key]) !== null);
}

async function liFetchMemberFollowers(
  accessToken: string,
  start: Date,
  end: Date,
): Promise<MetricComponent> {
  const life = await fetchFirstOk(
    [
      `${LI_API}/memberFollowersCount?q=me`,
      `https://api.linkedin.com/v2/memberFollowersCount?q=me`,
    ],
    accessToken,
    { extraHeaders: { "X-RestLi-Method": "FINDER" } },
  );
  const lifetimeFollowers = readLinkedInMetricNumber(life?.elements?.[0]?.memberFollowersCount);
  if (lifetimeFollowers === null) throw new Error("Aucune métrique LinkedIn membre exploitable.");
  const totals: Record<string, number> = { followerCount: lifetimeFollowers, memberFollowersCount: lifetimeFollowers };
  const errors: string[] = [];
  try {
    const daily = await fetchFirstOk(
      [
        `${LI_API}/memberFollowersCount?q=dateRange&dateRange=${toDateRangeParam(start, end)}`,
        `https://api.linkedin.com/v2/memberFollowersCount?q=dateRange&dateRange=${toDateRangeParam(start, end)}`,
      ],
      accessToken,
      { extraHeaders: { "X-RestLi-Method": "FINDER" } },
    );
    let count = 0;
    if (Array.isArray(daily?.elements)) for (const row of daily.elements) {
      if (addMeasured(totals, "newFollowers", asRecord(row).memberFollowersCount)) count++;
    }
    if (!count) errors.push("Aucune métrique LinkedIn de nouveaux abonnés exploitable.");
  } catch (error) { errors.push(error instanceof Error ? error.message : String(error)); }
  return { totals, errors };
}

async function liFetchMemberPostAnalytics(
  accessToken: string,
  start: Date,
  end: Date,
): Promise<MetricComponent> {
  // Quota protection: LinkedIn compte chaque queryType comme un appel.
  // On garde les signaux business essentiels et on évite les métriques de confort
  // qui faisaient exploser les quotas journaliers de l'application.
  const queryTypes = [
    "IMPRESSION",
    "REACTION",
    "COMMENT",
    "RESHARE",
    "LINK_CLICKS",
    "PROFILE_VIEW_FROM_CONTENT",
  ];
  const settled = await Promise.allSettled(
    queryTypes.map((queryType) =>
      fetchFirstOk(
        [
          `${LI_API}/memberCreatorPostAnalytics?q=me&queryType=${encodeURIComponent(queryType)}&aggregation=TOTAL&dateRange=${toDateRangeParam(start, end)}`,
          `https://api.linkedin.com/v2/memberCreatorPostAnalytics?q=me&queryType=${encodeURIComponent(queryType)}&aggregation=TOTAL&dateRange=${toDateRangeParam(start, end)}`,
        ],
        accessToken,
        { extraHeaders: { "X-RestLi-Method": "FINDER" } },
      ),
    ),
  );

  const errors: string[] = [];
  let fulfilled = 0;
  const totals = settled.reduce<Record<string, number>>((acc, result) => {
    if (result.status !== "fulfilled") {
      errors.push(result.reason instanceof Error ? result.reason.message : String(result.reason));
      return acc;
    }
    const measured = aggregatePostAnalyticsElements(result.value?.elements);
    if (!Object.keys(measured).length) {
      errors.push("Aucune statistique de publication LinkedIn exploitable.");
      return acc;
    }
    fulfilled += 1;
    mergeTotals(acc, measured);
    return acc;
  }, {});

  if (fulfilled === 0) {
    throw new Error(errors[0] || "Aucune statistique de publication LinkedIn exploitable.");
  }

  return { totals, errors };
}

export async function liResolveFirstAdminOrgUrn(
  accessToken: string,
): Promise<string> {
  const params = new URLSearchParams({
    q: "roleAssignee",
    role: "ADMINISTRATOR",
    state: "APPROVED",
    count: "10",
    start: "0",
  }).toString();

  const resp = await fetchFirstOk(
    [
      `${LI_API}/organizationAcls?${params}`,
      `https://api.linkedin.com/v2/organizationAcls?${params}`,
    ],
    accessToken,
    { extraHeaders: { "X-RestLi-Method": "FINDER" } },
  );
  const els = Array.isArray(resp?.elements) ? resp.elements : [];
  for (const el of els) {
    const row = el && typeof el === "object" ? (el as Dict) : {};
    const urn = String(row.organization || row.organizationalTarget || "");
    if (urn.startsWith("urn:li:organization:")) return urn;
  }
  return "";
}

async function liFetchOrgShareStats(
  accessToken: string,
  orgUrn: string,
  start: Date,
  end: Date,
): Promise<MetricComponent> {
  const baseParams = new URLSearchParams({
    q: "organizationalEntity",
    organizationalEntity: orgUrn,
  }).toString();
  const restBase = `${LI_API}/organizationalEntityShareStatistics?${baseParams}`;
  const v2Base = `https://api.linkedin.com/v2/organizationalEntityShareStatistics?${baseParams}`;

  const resp = await fetchFirstOk(
    [
      ...buildLinkedInTimeBoundUrls(restBase, start, end),
      ...buildLinkedInTimeBoundUrls(v2Base, start, end),
      // Fallback sécurité : certaines apps LinkedIn refusent la fenêtre de temps
      // sur cet endpoint selon les permissions/version. Mieux vaut un total global
      // qu'une erreur qui retombe visuellement à zéro.
      restBase,
      v2Base,
    ],
    accessToken,
    { extraHeaders: { "X-RestLi-Method": "FINDER" } },
  );
  const elements = Array.isArray(resp?.elements) ? resp.elements : [];

  const totals: Record<string, number> = {};
  for (const el of elements) {
    const row = el && typeof el === "object" ? (el as Dict) : {};
    const stats = (
      row.totalShareStatistics && typeof row.totalShareStatistics === "object"
        ? row.totalShareStatistics
        : row.shareStatistics && typeof row.shareStatistics === "object"
          ? row.shareStatistics
          : row.statistics && typeof row.statistics === "object"
            ? row.statistics
            : {}
    ) as Dict;
    for (const key of [
      "impressionCount",
      "uniqueImpressionsCount",
      "clickCount",
      "likeCount",
      "commentCount",
      "shareCount",
      "engagement",
    ]) {
      addMeasured(totals, key, stats[key]);
    }
  }

  if (!Object.keys(totals).length) throw new Error("Aucune métrique LinkedIn de publication exploitable.");
  return { totals };
}

async function liFetchOrgPageStats(
  accessToken: string,
  orgUrn: string,
  start: Date,
  end: Date,
): Promise<MetricComponent> {
  const baseParams = new URLSearchParams({
    q: "organization",
    organization: orgUrn,
  }).toString();
  const restBase = `${LI_API}/organizationPageStatistics?${baseParams}`;
  const v2Base = `https://api.linkedin.com/v2/organizationPageStatistics?${baseParams}`;

  const resp = await fetchFirstOk(
    [
      ...buildLinkedInTimeBoundUrls(restBase, start, end),
      ...buildLinkedInTimeBoundUrls(v2Base, start, end),
    ],
    accessToken,
    { extraHeaders: { "X-RestLi-Method": "FINDER" } },
  );
  const elements = Array.isArray(resp?.elements) ? resp.elements : [];

  const totals: Record<string, number> = {};
  for (const raw of elements) {
    const el = raw && typeof raw === "object" ? (raw as Dict) : {};
    addMeasured(totals, "pageViews", extractOrgPageViewCount(el));
    addMeasured(totals, "pageClicks", extractOrgPageClickCount(el));
  }

  if (!Object.keys(totals).length) throw new Error("Aucune métrique LinkedIn de page exploitable.");
  return { totals };
}

async function liFetchOrgFollowerStats(
  accessToken: string,
  orgUrn: string,
  start: Date,
  end: Date,
): Promise<MetricComponent> {
  const baseParams = new URLSearchParams({
    q: "organizationalEntity",
    organizationalEntity: orgUrn,
  }).toString();
  const restBase = `${LI_API}/organizationalEntityFollowerStatistics?${baseParams}`;
  const v2Base = `https://api.linkedin.com/v2/organizationalEntityFollowerStatistics?${baseParams}`;

  const resp = await fetchFirstOk(
    [
      ...buildLinkedInTimeBoundUrls(restBase, start, end),
      ...buildLinkedInTimeBoundUrls(v2Base, start, end),
    ],
    accessToken,
    { extraHeaders: { "X-RestLi-Method": "FINDER" } },
  );
  const elements = Array.isArray(resp?.elements) ? resp.elements : [];

  const totals: Record<string, number> = {};
  for (const raw of elements) {
    const el = raw && typeof raw === "object" ? (raw as Dict) : {};
    const followerGains =
      el.followerGains && typeof el.followerGains === "object"
        ? (el.followerGains as Dict)
        : {};
    const gainOrganic = readLinkedInMetricNumber(followerGains.organicFollowerGain);
    const gainPaid = readLinkedInMetricNumber(followerGains.paidFollowerGain);
    if (gainOrganic !== null || gainPaid !== null) {
      addMeasured(totals, "organicFollowerCount", gainOrganic);
      addMeasured(totals, "paidFollowerCount", gainPaid);
      continue;
    }

    const followerCounts =
      el.followerCounts && typeof el.followerCounts === "object"
        ? (el.followerCounts as Dict)
        : {};
    const directOrganic = readLinkedInMetricNumber(followerCounts.organicFollowerCount);
    const directPaid = readLinkedInMetricNumber(followerCounts.paidFollowerCount);
    if (directOrganic !== null || directPaid !== null) {
      addMeasured(totals, "organicFollowerCount", directOrganic);
      addMeasured(totals, "paidFollowerCount", directPaid);
    } else {
      const facets = Array.isArray(el.followerCountsByGeoCountry) ? el.followerCountsByGeoCountry : [];
      for (const facet of facets) {
        const counts = asRecord(asRecord(facet).followerCounts);
        addMeasured(totals, "organicFollowerCount", counts.organicFollowerCount);
        addMeasured(totals, "paidFollowerCount", counts.paidFollowerCount);
      }
    }
  }

  if (!Object.keys(totals).length) throw new Error("Aucune métrique LinkedIn d’abonnés exploitable.");
  if (["organicFollowerCount", "paidFollowerCount"].every(key => Object.hasOwn(totals, key))) totals.followerCount = totals.organicFollowerCount + totals.paidFollowerCount;
  return { totals };
}

export async function liFetchOrgAnalytics(
  accessToken: string,
  orgUrn: string,
  start: Date,
  end: Date,
): Promise<LinkedInMetrics> {
  if (!orgUrn)
    throw new Error("Le compte LinkedIn n’est pas correctement configuré.");

  const settled = await Promise.allSettled([
    liFetchOrgShareStats(accessToken, orgUrn, start, end),
    liFetchOrgPageStats(accessToken, orgUrn, start, end),
    liFetchOrgFollowerStats(accessToken, orgUrn, start, end),
  ]);

  const totals: Record<string, number> = {};
  const raw: Record<string, unknown> = {
    posts: { skipped: "quota_protection" },
  };
  const errors: string[] = [];
  const labels = ["shareStats", "pageStats", "followerStats"];

  settled.forEach((result, idx) => {
    const label = labels[idx];
    if (result.status === "fulfilled") {
      mergeTotals(totals, result.value.totals);
      raw[label] = result.value;
      for (const error of result.value.errors ?? []) errors.push(`${label}:${error}`);
    } else {
      raw[label] = {
        error:
          result.reason instanceof Error
            ? result.reason.message
            : String(result.reason),
      };
      errors.push(
        `${label}:${raw[label] && typeof raw[label] === "object" ? (raw[label] as { error?: string }).error || "error" : "error"}`,
      );
    }
  });

  const normalizedTotals = normalizeTotals(totals);
  if (!hasLinkedInSignal(normalizedTotals)) {
    throw new Error(errors[0] || "Aucune métrique LinkedIn exploitable.");
  }

  return {
    range: { since: start.toISOString(), until: end.toISOString() },
    totals: normalizedTotals,
    raw: { ...raw, errors, inrcyMeasurements: measurementEvidence(normalizedTotals) },
  };
}

export async function liFetchMemberAnalytics(
  accessToken: string,
  authorUrn: string,
  start: Date,
  end: Date,
): Promise<LinkedInMetrics> {
  const settled = await Promise.allSettled([
    liFetchMemberFollowers(accessToken, start, end),
    liFetchMemberPostAnalytics(accessToken, start, end),
  ]);

  const totals: Record<string, number> = {};
  const raw: Record<string, unknown> = {
    memberPosts: { skipped: "quota_protection" },
  };
  const errors: string[] = [];
  const labels = ["memberFollowers", "memberPostAnalytics"];

  settled.forEach((result, idx) => {
    const label = labels[idx];
    if (result.status === "fulfilled") {
      mergeTotals(totals, result.value.totals);
      raw[label] = result.value;
      for (const error of result.value.errors ?? []) errors.push(`${label}:${error}`);
    } else {
      raw[label] = {
        error:
          result.reason instanceof Error
            ? result.reason.message
            : String(result.reason),
      };
      errors.push(
        `${label}:${raw[label] && typeof raw[label] === "object" ? (raw[label] as { error?: string }).error || "error" : "error"}`,
      );
    }
  });

  const normalizedTotals = normalizeTotals(totals);
  if (!hasLinkedInSignal(normalizedTotals)) {
    throw new Error(
      errors[0] || "Aucune métrique LinkedIn membre exploitable.",
    );
  }

  return {
    range: { since: start.toISOString(), until: end.toISOString() },
    totals: normalizedTotals,
    raw: { ...raw, errors, inrcyMeasurements: measurementEvidence(normalizedTotals) },
  };
}

export function liAggregateAnalytics(
  parts: Array<{
    label: "member" | "organization" | string;
    metrics?: unknown | null;
    error?: string | null;
    mode?: string | null;
  }>,
  start: Date,
  end: Date,
): LinkedInMetrics {
  const totals: Record<string, number> = {};
  const raw: Record<string, unknown> = {};
  const errors: string[] = [];
  const activeLabels: string[] = [];
  const cacheModes: Record<string, string> = {};

  for (const part of parts) {
    const label = String(part.label || `source_${activeLabels.length}`);
    if (part.metrics) {
      const metricsRec = part.metrics && typeof part.metrics === "object"
        ? (part.metrics as Dict)
        : {};
      const totalsRec = asRecord(metricsRec.totals);
      const evidence = asRecord(asRecord(metricsRec.raw).inrcyMeasurements);
      const source = Object.keys(totalsRec).length ? totalsRec : metricsRec;
      // Old normalized caches do not prove their generated zero fields. Only
      // freshly parsed, versioned measurements can carry zero through a merge.
      const allowed = evidence.version === 1 && Array.isArray(evidence.fields) ? new Set(evidence.fields) : null;
      const measured = Object.fromEntries(Object.entries(source).flatMap(([key, value]) => {
        const number = readLinkedInMetricNumber(value);
        return number !== null && (allowed ? allowed.has(key) : number > 0) ? [[key, number]] : [];
      }));
      mergeTotals(totals, measured);
      raw[label] = metricsRec.raw || metricsRec;
      activeLabels.push(label);
      if (part.mode) cacheModes[label] = part.mode;
      continue;
    }

    if (part.error) {
      const message = String(part.error);
      raw[label] = { error: message };
      errors.push(`${label}:${message}`);
    }
  }

  const normalizedTotals = normalizeTotals(totals, true);
  if (!hasLinkedInSignal(normalizedTotals)) {
    throw new Error(errors[0] || "Aucune métrique LinkedIn exploitable.");
  }

  return {
    range: { since: start.toISOString(), until: end.toISOString() },
    totals: normalizedTotals,
    raw: {
      ...raw,
      errors,
      mode: activeLabels.includes("organization") && activeLabels.includes("member")
        ? "member_plus_organization"
        : activeLabels[0] || "unknown",
      sources: activeLabels,
      cacheModes,
      inrcyMeasurements: measurementEvidence(normalizedTotals),
    },
  };
}

export async function liFetchCombinedAnalytics(
  accessToken: string,
  authorUrn: string | null | undefined,
  orgUrn: string | null | undefined,
  start: Date,
  end: Date,
): Promise<LinkedInMetrics> {
  const tasks: Array<{
    label: "member" | "organization";
    run: () => Promise<LinkedInMetrics>;
  }> = [];

  if (typeof authorUrn === "string" && authorUrn.startsWith("urn:li:person:")) {
    tasks.push({
      label: "member",
      run: () => liFetchMemberAnalytics(accessToken, authorUrn, start, end),
    });
  }

  if (typeof orgUrn === "string" && orgUrn.startsWith("urn:li:organization:")) {
    tasks.push({
      label: "organization",
      run: () => liFetchOrgAnalytics(accessToken, orgUrn, start, end),
    });
  }

  if (!tasks.length)
    throw new Error("Le compte LinkedIn n’est pas correctement configuré.");

  const settled = await Promise.allSettled(tasks.map((task) => task.run()));
  return liAggregateAnalytics(
    settled.map((result, idx) => {
      const label = tasks[idx]?.label || `source_${idx}`;
      if (result.status === "fulfilled") return { label, metrics: result.value, mode: "live" };
      return {
        label,
        error: result.reason instanceof Error ? result.reason.message : String(result.reason),
      };
    }),
    start,
    end,
  );
}

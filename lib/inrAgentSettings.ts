import { canonicalSiteWebChannel } from "./siteWebChannel.ts";
import { parseInrAgentPublicationMediaMix, type InrAgentPublicationMediaMix } from "./inrAgentPublicationMediaMix.ts";
export const INR_AGENT_AUTOMATION_KEYS = ["publish", "grow", "loyalty", "stats"] as const;
export const INR_AGENT_FREQUENCIES = [
  "daily",
  "weekly",
  "twice_weekly",
  "three_times_weekly",
  "five_times_weekly",
  "biweekly",
  "three_times_monthly",
  "monthly",
  "quarterly",
  "one_off",
] as const;
export function getInrAgentDefaultScheduleDays(frequency: InrAgentFrequency, dayOfWeek: number): number[] {
  if (frequency === "five_times_weekly") return [1, 2, 3, 4, 5];
  const offsets = frequency === "daily" ? [0, 1, 2, 3, 4, 5, 6]
    : frequency === "three_times_weekly" ? [0, 2, 4] : frequency === "twice_weekly" ? [0, 3] : [0];
  return offsets.map(offset => (dayOfWeek + offset) % 7);
}
export const INR_AGENT_VALIDATION_MODES = [
  "admin_automatic_publish",
  "validation_required",
  "draft_only",
  "notify_before_validation",
  "automatic_report",
] as const;
export const INR_AGENT_GOALS = ["visibility", "acquisition", "loyalty", "stats"] as const;
export const INR_AGENT_TONES = ["professional", "friendly", "premium", "local", "dynamic"] as const;
export const INR_AGENT_CHANNELS = ["site_web", "gmb", "inr_search", "facebook", "instagram", "threads", "bluesky", "snapchat", "dailymotion", "linkedin", "tiktok", "youtube", "pinterest", "mails", "x"] as const;
export const INR_AGENT_THEMES = [
  "conseils",
  "realisations",
  "offres",
  "actualites",
  "coulisses",
  "temoignages",
  "services",
  "faq",
  "recrutement",
  "valoriser",
  "recolter",
  "offrir",
  "informer",
  "enqueter",
  "suivre",
  "vue_globale",
  "inrbadge",
  "mails",
  "site_web",
  "gmb",
  "inr_search",
  "facebook",
  "instagram",
  "threads",
  "bluesky",
  "snapchat",
  "dailymotion",
  "linkedin",
  "tiktok",
  "youtube",
  "pinterest",
  "x",
] as const;
export const INR_AGENT_RECIPIENT_SCOPES = ["none", "all_crm", "clients", "prospects", "recent_contacts", "inactive_contacts", "manual_selection"] as const;
export const INR_AGENT_SOURCE_STRATEGIES = ["published_history", "templates", "stats_snapshot", "mixed"] as const;
export const INR_AGENT_PREFERRED_MEDIA_SOURCES = [
  "media_library",
  "image_bank",
  "ai_generation",
] as const;
export const INR_AGENT_PLANNING_HORIZON_DAYS = [7, 15, 30] as const;
export type InrAgentPublicationsPerDay = 1 | 2 | 3;
export function normalizeInrAgentPublicationsPerDay(value: unknown): InrAgentPublicationsPerDay {
  return value === 2 || value === 3 ? value : 1;
}

export type InrAgentAutomationKey = (typeof INR_AGENT_AUTOMATION_KEYS)[number];
export type InrAgentFrequency = (typeof INR_AGENT_FREQUENCIES)[number];
export type InrAgentValidationMode = (typeof INR_AGENT_VALIDATION_MODES)[number];
export type InrAgentGoal = (typeof INR_AGENT_GOALS)[number];
export type InrAgentTone = (typeof INR_AGENT_TONES)[number];
export type InrAgentChannel = (typeof INR_AGENT_CHANNELS)[number];
export type InrAgentTheme = (typeof INR_AGENT_THEMES)[number];
export type InrAgentRecipientScope = (typeof INR_AGENT_RECIPIENT_SCOPES)[number];
export type InrAgentSourceStrategy = (typeof INR_AGENT_SOURCE_STRATEGIES)[number];
export type InrAgentPreferredMediaSource =
  (typeof INR_AGENT_PREFERRED_MEDIA_SOURCES)[number];
export type InrAgentPlanningHorizonDays =
  (typeof INR_AGENT_PLANNING_HORIZON_DAYS)[number];

/** Tous les thèmes pertinents sont activés dès la première configuration Publier. */
export const INR_AGENT_PUBLISH_THEMES = [
  "conseils",
  "realisations",
  "offres",
  "actualites",
  "coulisses",
  "temoignages",
  "services",
  "faq",
  "recrutement",
] as const satisfies readonly InrAgentTheme[];

/**
 * Part des médias IA iNrAgent qui reprennent les réglages mémorisés dans
 * iNrStudio. La valeur est exprimée en pourcentage, bornée à 0–100 et
 * alignée sur des paliers de 20 pour rester lisible dans l’interface.
 */
export const INR_AGENT_STUDIO_MEDIA_PREFERENCE_STEP = 20;
export const INR_AGENT_STUDIO_MEDIA_PREFERENCE_STEPS = [
  0,
  20,
  40,
  60,
  80,
  100,
] as const;
export const INR_AGENT_STUDIO_MEDIA_PREFERENCE_DEFAULT = 80;
export const INR_AGENT_PUBLICATION_IDEA_INITIAL_ITEMS = 6;
export const INR_AGENT_PUBLICATION_IDEA_MAX_ITEMS = 12;
export const INR_AGENT_PUBLICATION_IDEA_MAX_LENGTH = 500;

export type InrAgentPublicationMediaTypes = {
  singleImage: true;
  video: boolean;
  carousel: boolean;
};

export function normalizeInrAgentPublicationMediaTypes(value: unknown): InrAgentPublicationMediaTypes {
  const record = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
  return { singleImage: true, video: record.video === true, carousel: record.carousel === true };
}

export function normalizeInrAgentPublicationIdeas(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, INR_AGENT_PUBLICATION_IDEA_MAX_ITEMS)
    .map((idea) =>
      String(idea ?? "")
        .replace(/\u0000/g, "")
        .trim()
        .slice(0, INR_AGENT_PUBLICATION_IDEA_MAX_LENGTH),
    );
}

export function inrAgentPublicationIdeaFieldCount(value: unknown): number {
  const normalizedLength = normalizeInrAgentPublicationIdeas(value).length;
  return Math.min(
    INR_AGENT_PUBLICATION_IDEA_MAX_ITEMS,
    Math.max(INR_AGENT_PUBLICATION_IDEA_INITIAL_ITEMS, normalizedLength),
  );
}

export function appendInrAgentPublicationIdeaSlot(value: unknown): string[] {
  const normalized = normalizeInrAgentPublicationIdeas(value);
  const visibleCount = inrAgentPublicationIdeaFieldCount(normalized);
  if (visibleCount >= INR_AGENT_PUBLICATION_IDEA_MAX_ITEMS) {
    return normalized;
  }
  return Array.from(
    { length: visibleCount + 1 },
    (_, index) => normalized[index] || "",
  );
}

// Compat anciens composants / ancien vocabulaire V1.
export const INR_AGENT_MODES = INR_AGENT_VALIDATION_MODES;
export const INR_AGENT_ACTIONS = ["publication", "mailing", "review_request", "loyalty"] as const;
export type InrAgentMode = InrAgentValidationMode;
export type InrAgentAction = (typeof INR_AGENT_ACTIONS)[number];

export type InrAgentAutomationSettings = {
  enabled: boolean;
  publicationsPerDay?: InrAgentPublicationsPerDay;
  frequency: InrAgentFrequency;
  dayOfWeek: number;
  time: string;
  validationMode: InrAgentValidationMode;
  allowedChannels: InrAgentChannel[];
  allowedThemes: InrAgentTheme[];
  useImageBank: boolean;
  imageRequired: boolean;
  preferredMediaSource: InrAgentPreferredMediaSource;
  studioMediaPreferencePercent: number;
  publicationMediaTypes?: InrAgentPublicationMediaTypes;
  publicationMediaMix?: InrAgentPublicationMediaMix;
  planningHorizonDays: InrAgentPlanningHorizonDays;
  recipientScope: InrAgentRecipientScope;
  sourceStrategy: InrAgentSourceStrategy;
  lastPreparedAt: string | null;
  lastExecutedAt: string | null;
  nextRunAt: string | null;
  metadata: Record<string, unknown>;
};

export type InrAgentSettings = {
  globalEnabled: boolean;
  tone: InrAgentTone;
  timezone: string;
  automations: Record<InrAgentAutomationKey, InrAgentAutomationSettings>;

  // Champs de compatibilité V1 utilisés par l'ancien panneau Réglages.
  enabled: boolean;
  frequency: InrAgentFrequency;
  dayOfWeek: number;
  time: string;
  mode: InrAgentMode;
  goal: InrAgentGoal;
  allowedActions: InrAgentAction[];
  allowedChannels: InrAgentChannel[];
  useMediaLibrary: boolean;
  allowAiImages: boolean;
};

const DEFAULT_AUTOMATIONS: Record<InrAgentAutomationKey, InrAgentAutomationSettings> = {
  publish: {
    // iNrAgent ne prépare rien tant que le professionnel ne l'a pas
    // explicitement activé et n'a pas choisi son rythme éditorial.
    enabled: false,
    frequency: "weekly",
    dayOfWeek: 1,
    time: "09:00",
    validationMode: "notify_before_validation",
    allowedChannels: ["site_web", "gmb", "inr_search", "facebook", "instagram", "threads", "bluesky", "snapchat", "dailymotion", "linkedin", "tiktok", "youtube", "pinterest", "x"],
    allowedThemes: [...INR_AGENT_PUBLISH_THEMES],
    useImageBank: true,
    imageRequired: true,
    preferredMediaSource: "media_library",
    studioMediaPreferencePercent: INR_AGENT_STUDIO_MEDIA_PREFERENCE_DEFAULT,
    planningHorizonDays: 15,
    recipientScope: "none",
    sourceStrategy: "published_history",
    lastPreparedAt: null,
    lastExecutedAt: null,
    nextRunAt: null,
    metadata: {},
  },
  grow: {
    enabled: false,
    frequency: "biweekly",
    dayOfWeek: 3,
    time: "10:00",
    validationMode: "validation_required",
    allowedChannels: ["mails"],
    allowedThemes: ["valoriser", "recolter", "offrir"],
    useImageBank: true,
    imageRequired: false,
    preferredMediaSource: "media_library",
    studioMediaPreferencePercent: INR_AGENT_STUDIO_MEDIA_PREFERENCE_DEFAULT,
    planningHorizonDays: 15,
    recipientScope: "all_crm",
    sourceStrategy: "templates",
    lastPreparedAt: null,
    lastExecutedAt: null,
    nextRunAt: null,
    metadata: {},
  },
  loyalty: {
    enabled: false,
    frequency: "monthly",
    dayOfWeek: 5,
    time: "09:30",
    validationMode: "validation_required",
    allowedChannels: ["mails"],
    allowedThemes: ["informer", "enqueter", "suivre"],
    useImageBank: true,
    imageRequired: false,
    preferredMediaSource: "media_library",
    studioMediaPreferencePercent: INR_AGENT_STUDIO_MEDIA_PREFERENCE_DEFAULT,
    planningHorizonDays: 15,
    recipientScope: "clients",
    sourceStrategy: "templates",
    lastPreparedAt: null,
    lastExecutedAt: null,
    nextRunAt: null,
    metadata: {},
  },
  stats: {
    enabled: false,
    frequency: "weekly",
    dayOfWeek: 1,
    time: "08:30",
    validationMode: "automatic_report",
    allowedChannels: [],
    allowedThemes: ["vue_globale", "site_web", "gmb", "inr_search", "facebook", "instagram", "threads", "bluesky", "snapchat", "dailymotion", "linkedin", "tiktok", "youtube", "pinterest", "mails", "inrbadge", "x"],
    useImageBank: false,
    imageRequired: false,
    preferredMediaSource: "media_library",
    studioMediaPreferencePercent: INR_AGENT_STUDIO_MEDIA_PREFERENCE_DEFAULT,
    planningHorizonDays: 15,
    recipientScope: "none",
    sourceStrategy: "stats_snapshot",
    lastPreparedAt: null,
    lastExecutedAt: null,
    nextRunAt: null,
    metadata: {},
  },
};

export const INR_AGENT_DEFAULT_SETTINGS: InrAgentSettings = {
  globalEnabled: false,
  tone: "professional",
  timezone: "Europe/Paris",
  automations: DEFAULT_AUTOMATIONS,

  enabled: false,
  frequency: "weekly",
  dayOfWeek: 1,
  time: "09:00",
  mode: "notify_before_validation",
  goal: "visibility",
  allowedActions: ["publication", "mailing", "review_request", "loyalty"],
  allowedChannels: ["site_web", "gmb", "inr_search", "facebook", "instagram", "threads", "bluesky", "snapchat", "dailymotion", "linkedin", "tiktok", "youtube", "pinterest", "mails", "x"],
  useMediaLibrary: true,
  allowAiImages: false,
};

export const INR_AGENT_LABELS = {
  automations: {
    publish: "Publier",
    grow: "Propulser",
    loyalty: "Fidéliser",
    stats: "Statistiques",
  } satisfies Record<InrAgentAutomationKey, string>,
  frequencies: {
    daily: "Tous les jours",
    weekly: "1 fois / semaine",
    twice_weekly: "2 fois / semaine",
    three_times_weekly: "3 fois / semaine",
    five_times_weekly: "5 fois / semaine",
    biweekly: "2 fois / mois",
    three_times_monthly: "3 fois / mois",
    monthly: "1 fois / mois",
    quarterly: "1 fois / trimestre",
    one_off: "Ponctuel",
  } satisfies Record<InrAgentFrequency, string>,
  modes: {
    admin_automatic_publish: "Publier sans validation préalable",
    validation_required: "Validation obligatoire",
    draft_only: "Brouillon uniquement",
    notify_before_validation: "Notification avant validation",
    automatic_report: "Automatique pour les bilans",
  } satisfies Record<InrAgentMode, string>,
  validationModes: {
    admin_automatic_publish: "Publier sans validation préalable",
    validation_required: "Validation obligatoire",
    draft_only: "Brouillon uniquement",
    notify_before_validation: "Notification avant validation",
    automatic_report: "Automatique pour les bilans",
  } satisfies Record<InrAgentValidationMode, string>,
  goals: {
    visibility: "Visibilité",
    acquisition: "Acquisition",
    loyalty: "Fidélisation",
    stats: "Statistiques",
  } satisfies Record<InrAgentGoal, string>,
  tones: {
    professional: "Professionnel",
    friendly: "Accessible",
    premium: "Premium",
    local: "Local",
    dynamic: "Dynamique",
  } satisfies Record<InrAgentTone, string>,
  actions: {
    publication: "Publications",
    mailing: "Campagnes mails",
    review_request: "Demandes d'avis",
    loyalty: "Fidélisation",
  } satisfies Record<InrAgentAction, string>,
  channels: {
    site_web: "Site Web",
    gmb: "Google Business",
    inr_search: "iNr'Search",
    facebook: "Facebook",
    instagram: "Instagram",
    threads: "Threads",
    bluesky: "Bluesky",
    snapchat: "Snapchat",
    dailymotion: "Dailymotion",
    linkedin: "LinkedIn",
    x: "X",
    tiktok: "TikTok",
    youtube: "YouTube",
    pinterest: "Pinterest",
    mails: "Mails",
  } satisfies Record<InrAgentChannel, string>,
  themes: {
    conseils: "Conseils",
    realisations: "Réalisations",
    offres: "Offres",
    actualites: "Actualités",
    coulisses: "Coulisses",
    temoignages: "Avis clients",
    services: "Services",
    faq: "Questions fréquentes",
    recrutement: "Recrutement",
    valoriser: "Valoriser",
    recolter: "Récolter",
    offrir: "Offrir",
    informer: "Informer",
    enqueter: "Enquêter",
    suivre: "Suivre",
    vue_globale: "Vue globale",
    inrbadge: "iNrBadge",
    mails: "Mails",
    site_web: "Site Web",
    gmb: "Google Business",
    inr_search: "iNr'Search",
    facebook: "Facebook",
    instagram: "Instagram",
    threads: "Threads",
    bluesky: "Bluesky",
    snapchat: "Snapchat",
    dailymotion: "Dailymotion",
    linkedin: "LinkedIn",
    x: "X",
    tiktok: "TikTok",
    youtube: "YouTube",
    pinterest: "Pinterest",
  } satisfies Record<InrAgentTheme, string>,
  recipientScopes: {
    none: "Aucun destinataire",
    all_crm: "Tout le CRM",
    clients: "Clients",
    prospects: "Prospects",
    recent_contacts: "Contacts récents",
    inactive_contacts: "Contacts inactifs",
    manual_selection: "Sélection manuelle",
  } satisfies Record<InrAgentRecipientScope, string>,
};

export const INR_AGENT_DAYS = [
  { value: 1, label: "Lundi" },
  { value: 2, label: "Mardi" },
  { value: 3, label: "Mercredi" },
  { value: 4, label: "Jeudi" },
  { value: 5, label: "Vendredi" },
  { value: 6, label: "Samedi" },
  { value: 0, label: "Dimanche" },
] as const;

function includesValue<T extends readonly string[]>(values: T, value: unknown): value is T[number] {
  return typeof value === "string" && values.includes(value as T[number]);
}

function cloneDefaults(): InrAgentSettings {
  return {
    ...INR_AGENT_DEFAULT_SETTINGS,
    automations: Object.fromEntries(
      INR_AGENT_AUTOMATION_KEYS.map((key) => [key, { ...DEFAULT_AUTOMATIONS[key], metadata: { ...DEFAULT_AUTOMATIONS[key].metadata } }]),
    ) as Record<InrAgentAutomationKey, InrAgentAutomationSettings>,
    allowedActions: [...INR_AGENT_DEFAULT_SETTINGS.allowedActions],
    allowedChannels: [...INR_AGENT_DEFAULT_SETTINGS.allowedChannels],
  };
}

function sanitizeStringArray<T extends readonly string[]>(values: T, input: unknown, fallback: T[number][]): T[number][] {
  if (!Array.isArray(input)) return [...fallback];
  const sanitized = input.map(canonicalSiteWebChannel).filter((value): value is T[number] => includesValue(values, value));
  return sanitized.length > 0 ? Array.from(new Set(sanitized)) : [...fallback];
}

function sanitizeMaybeEmptyStringArray<T extends readonly string[]>(values: T, input: unknown, fallback: T[number][]): T[number][] {
  if (!Array.isArray(input)) return [...fallback];
  return Array.from(new Set(input.map(canonicalSiteWebChannel).filter((value): value is T[number] => includesValue(values, value))));
}

function sanitizeTime(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : fallback;
}

function sanitizeDay(value: unknown, fallback: number): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  const rounded = Math.round(numeric);
  return rounded >= 0 && rounded <= 6 ? rounded : fallback;
}

function sanitizeBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function sanitizeNullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function sanitizeMetadata(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function sanitizePlanningHorizonDays(
  value: unknown,
  fallback: InrAgentPlanningHorizonDays,
): InrAgentPlanningHorizonDays {
  return Number(value) === 30
    ? 30
    : Number(value) === 15
      ? 15
      : Number(value) === 7
        ? 7
        : fallback;
}

export function normalizeInrAgentStudioMediaPreferencePercent(
  value: unknown,
  fallback: number,
): number {
  const numeric = typeof value === "number" ? value : Number(value);
  const fallbackNumeric =
    typeof fallback === "number" ? fallback : Number(fallback);
  const source = Number.isFinite(numeric)
    ? numeric
    : Number.isFinite(fallbackNumeric)
      ? fallbackNumeric
      : INR_AGENT_STUDIO_MEDIA_PREFERENCE_DEFAULT;
  const bounded = Math.min(100, Math.max(0, source));
  return Math.min(
    100,
    Math.max(
      0,
      Math.round(
        bounded / INR_AGENT_STUDIO_MEDIA_PREFERENCE_STEP,
      ) * INR_AGENT_STUDIO_MEDIA_PREFERENCE_STEP,
    ),
  );
}

const INR_SEARCH_PUBLISH_MIGRATION_FLAG = "inrSearchChannelAdded";
export const INR_AGENT_PINTEREST_PUBLISH_MIGRATION_FLAG = "pinterestChannelAdded";
export const INR_AGENT_X_PUBLISH_MIGRATION_FLAG = "xChannelAdded";
const INR_AGENT_PUBLISH_THEMES_MIGRATION_FLAG = "allPublishThemesEnabled";
const LEGACY_DEFAULT_PUBLISH_THEMES = [
  "conseils",
  "realisations",
  "offres",
  "actualites",
] as const satisfies readonly InrAgentTheme[];

function hasExactlyTheseValues(
  values: readonly string[],
  expected: readonly string[],
) {
  return (
    values.length === expected.length &&
    values.every((value) => expected.includes(value))
  );
}

export function sanitizeInrAgentAutomationSettings(
  key: InrAgentAutomationKey,
  input: Partial<InrAgentAutomationSettings> | null | undefined,
): InrAgentAutomationSettings {
  const defaults = DEFAULT_AUTOMATIONS[key];
  const source = input ?? {};
  const allowedChannels = sanitizeMaybeEmptyStringArray(
    INR_AGENT_CHANNELS,
    source.allowedChannels,
    defaults.allowedChannels,
  );
  const metadata = sanitizeMetadata(source.metadata);
  const publicationsPerDay = key === "publish"
    ? normalizeInrAgentPublicationsPerDay(source.publicationsPerDay ?? metadata.publicationsPerDay)
    : 1;
  const allowedThemes = sanitizeMaybeEmptyStringArray(
    INR_AGENT_THEMES,
    source.allowedThemes,
    defaults.allowedThemes,
  );
  const shouldMigratePublishChannels =
    key === "publish" &&
    Array.isArray(source.allowedChannels) &&
    allowedChannels.length > 0 &&
    !allowedChannels.includes("inr_search") &&
    metadata[INR_SEARCH_PUBLISH_MIGRATION_FLAG] !== true;
  const normalizedAllowedChannels: InrAgentChannel[] = [...allowedChannels];
  if (shouldMigratePublishChannels) normalizedAllowedChannels.push("inr_search");
  // Les quatre thèmes ci-dessous étaient le réglage initial historique. On
  // les fait évoluer vers la sélection complète, sans modifier une sélection
  // personnalisée (y compris une sélection volontairement vide) du pro.
  const shouldMigratePublishThemes =
    key === "publish" &&
    Array.isArray(source.allowedThemes) &&
    hasExactlyTheseValues(allowedThemes, LEGACY_DEFAULT_PUBLISH_THEMES) &&
    metadata[INR_AGENT_PUBLISH_THEMES_MIGRATION_FLAG] !== true;
  const normalizedAllowedThemes: InrAgentTheme[] = shouldMigratePublishThemes
    ? [...INR_AGENT_PUBLISH_THEMES]
    : allowedThemes;
  const preferredMediaSourceInput =
    source.preferredMediaSource ?? metadata.preferredMediaSource;
  const preferredMediaSource = includesValue(
    INR_AGENT_PREFERRED_MEDIA_SOURCES,
    preferredMediaSourceInput,
  )
    ? preferredMediaSourceInput
    : defaults.preferredMediaSource;
  const planningHorizonDays = sanitizePlanningHorizonDays(
    source.planningHorizonDays ?? metadata.planningHorizonDays,
    defaults.planningHorizonDays,
  );
  const publicationMediaMix = key === "publish" ? parseInrAgentPublicationMediaMix(source.publicationMediaMix ?? metadata.publicationMediaMix) : undefined;
  const studioMediaPreferencePercent = publicationMediaMix ? 100 : normalizeInrAgentStudioMediaPreferencePercent(
    source.studioMediaPreferencePercent ?? metadata.studioMediaPreferencePercent,
    defaults.studioMediaPreferencePercent,
  );
  const normalizedMetadataBase: Record<string, unknown> = {
    ...metadata,
    ...(shouldMigratePublishChannels
      ? { [INR_SEARCH_PUBLISH_MIGRATION_FLAG]: true }
      : {}),
    ...(shouldMigratePublishThemes
      ? { [INR_AGENT_PUBLISH_THEMES_MIGRATION_FLAG]: true }
      : {}),
  };
  delete normalizedMetadataBase.publicationMediaMix;
  if (key !== "publish") delete normalizedMetadataBase.publicationsPerDay;
  if (publicationMediaMix) delete normalizedMetadataBase.studioMediaPreferencePercent;
  const normalizedMetadata = {
    ...normalizedMetadataBase,
    ...(key === "publish" ? { publicationsPerDay } : {}),
    preferredMediaSource,
    ...(publicationMediaMix ? { publicationMediaMix } : { studioMediaPreferencePercent }),
    planningHorizonDays,
    ...(key === "publish"
      ? {
          publicationMediaTypes: normalizeInrAgentPublicationMediaTypes(
            source.publicationMediaTypes ?? metadata.publicationMediaTypes,
          ),
          publicationIdeas: normalizeInrAgentPublicationIdeas(
            normalizedMetadataBase.publicationIdeas,
          ),
        }
      : {}),
  };

  const validationMode =
    key === "publish"
      ? source.validationMode === "admin_automatic_publish" ? "admin_automatic_publish" : "notify_before_validation"
      : includesValue(INR_AGENT_VALIDATION_MODES, source.validationMode) && source.validationMode !== "admin_automatic_publish"
        ? source.validationMode
        : defaults.validationMode;

  return {
    enabled: sanitizeBoolean(source.enabled, defaults.enabled),
    ...(key === "publish" ? { publicationsPerDay } : {}),
    frequency: includesValue(INR_AGENT_FREQUENCIES, source.frequency) && (key === "publish" || (source.frequency !== "daily" && source.frequency !== "five_times_weekly")) ? source.frequency : defaults.frequency,
    dayOfWeek: sanitizeDay(source.dayOfWeek, defaults.dayOfWeek),
    time: sanitizeTime(source.time, defaults.time),
    // This is structural normalization only; server boundaries authorize the
    // explicit admin option. Legacy `automatic_publish` never reactivates it.
    validationMode,
    allowedChannels: normalizedAllowedChannels,
    allowedThemes: normalizedAllowedThemes,
    useImageBank: sanitizeBoolean(source.useImageBank, defaults.useImageBank),
    imageRequired: sanitizeBoolean(source.imageRequired, defaults.imageRequired),
    preferredMediaSource,
    studioMediaPreferencePercent,
    planningHorizonDays,
    ...(publicationMediaMix ? {publicationMediaMix} : {}),
    publicationMediaTypes: normalizeInrAgentPublicationMediaTypes(
      source.publicationMediaTypes ?? metadata.publicationMediaTypes,
    ),
    recipientScope: includesValue(INR_AGENT_RECIPIENT_SCOPES, source.recipientScope) ? source.recipientScope : defaults.recipientScope,
    sourceStrategy: includesValue(INR_AGENT_SOURCE_STRATEGIES, source.sourceStrategy) ? source.sourceStrategy : defaults.sourceStrategy,
    lastPreparedAt: sanitizeNullableString(source.lastPreparedAt) ?? defaults.lastPreparedAt,
    lastExecutedAt: sanitizeNullableString(source.lastExecutedAt) ?? defaults.lastExecutedAt,
    nextRunAt: sanitizeNullableString(source.nextRunAt) ?? defaults.nextRunAt,
    metadata: normalizedMetadata,
  };
}

export function sanitizeInrAgentSettings(input: Partial<InrAgentSettings> | null | undefined): InrAgentSettings {
  const defaults = cloneDefaults();
  const source = input ?? {};
  const legacyEnabled = sanitizeBoolean(source.enabled, defaults.enabled);
  const globalEnabled = sanitizeBoolean(source.globalEnabled, legacyEnabled);
  const legacyFrequency = includesValue(INR_AGENT_FREQUENCIES, source.frequency) ? source.frequency : defaults.frequency;
  const legacyDay = sanitizeDay(source.dayOfWeek, defaults.dayOfWeek);
  const legacyTime = sanitizeTime(source.time, defaults.time);
  const legacyMode = includesValue(INR_AGENT_VALIDATION_MODES, source.mode) ? source.mode : defaults.mode;
  const useMediaLibrary = sanitizeBoolean(source.useMediaLibrary, defaults.useMediaLibrary);

  const sourceAutomations = source.automations && typeof source.automations === "object" ? source.automations : {};
  const automations = Object.fromEntries(
    INR_AGENT_AUTOMATION_KEYS.map((key) => {
      const rawAutomation = (sourceAutomations as Partial<Record<InrAgentAutomationKey, Partial<InrAgentAutomationSettings>>>)[key];
      const fallbackFromLegacy = key === "publish" && !rawAutomation
        ? {
            enabled: legacyEnabled,
            frequency: legacyFrequency,
            dayOfWeek: legacyDay,
            time: legacyTime,
            validationMode: legacyMode,
            allowedChannels: sanitizeStringArray(INR_AGENT_CHANNELS, source.allowedChannels, defaults.allowedChannels),
            useImageBank: useMediaLibrary,
          }
        : rawAutomation;
      return [key, sanitizeInrAgentAutomationSettings(key, fallbackFromLegacy)];
    }),
  ) as Record<InrAgentAutomationKey, InrAgentAutomationSettings>;

  return {
    globalEnabled,
    tone: includesValue(INR_AGENT_TONES, source.tone) ? source.tone : defaults.tone,
    timezone: typeof source.timezone === "string" && source.timezone.trim().length > 0 ? source.timezone : defaults.timezone,
    automations,

    enabled: globalEnabled,
    frequency: automations.publish.frequency,
    dayOfWeek: automations.publish.dayOfWeek,
    time: automations.publish.time,
    mode: automations.publish.validationMode,
    goal: includesValue(INR_AGENT_GOALS, source.goal) ? source.goal : defaults.goal,
    allowedActions: sanitizeStringArray(INR_AGENT_ACTIONS, source.allowedActions, defaults.allowedActions),
    allowedChannels: automations.publish.allowedChannels,
    useMediaLibrary: automations.publish.useImageBank,
    allowAiImages: sanitizeBoolean(source.allowAiImages, defaults.allowAiImages),
  };
}

export function automationSettingsToDbRow(userId: string, key: InrAgentAutomationKey, automation: InrAgentAutomationSettings) {
  return {
    user_id: userId,
    automation_key: key,
    enabled: automation.enabled,
    frequency: automation.frequency,
    day_of_week: automation.dayOfWeek,
    time: automation.time,
    validation_mode: automation.validationMode,
    allowed_channels: automation.allowedChannels,
    allowed_themes: automation.allowedThemes,
    use_image_bank: automation.useImageBank,
    image_required: automation.imageRequired,
    recipient_scope: automation.recipientScope,
    source_strategy: automation.sourceStrategy,
    last_prepared_at: automation.lastPreparedAt,
    last_executed_at: automation.lastExecutedAt,
    next_run_at: automation.nextRunAt,
    metadata: {
      ...automation.metadata,
      ...(key === "publish" ? { publicationsPerDay: normalizeInrAgentPublicationsPerDay(automation.publicationsPerDay ?? automation.metadata.publicationsPerDay) } : {}),
      ...(key === "publish" && automation.publicationMediaMix ? { publicationMediaMix: automation.publicationMediaMix } : {}),
      ...(key === "publish" ? { publicationMediaTypes: normalizeInrAgentPublicationMediaTypes(
        automation.publicationMediaTypes ?? automation.metadata.publicationMediaTypes,
      ) } : {}),
    },
    updated_at: new Date().toISOString(),
  };
}

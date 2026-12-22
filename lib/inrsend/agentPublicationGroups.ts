import { isBoosterPublicationChannel } from "../boosterPublicationPolicy.ts";

type Json = Record<string, unknown>;
function record(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
}
function uuid(value: unknown): value is string {
  return typeof value === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
}

type Publication = {
  id: string;
  source: string;
  folder: string;
  status: string;
  created_at: string;
  channels?: string[];
  raw?: unknown;
};
type Schedule = {
  id: string;
  scheduled_at: string;
  source: string | null;
  channels: string[] | null;
  payload: unknown;
};
type Slot = { id: string; actionId: string; publicationId: string; channel: string; time: string; source: string };

function slot(row: Schedule): Slot | null {
  const payload = record(row.payload);
  const actionId = payload.sourceActionId;
  const publicationId = record(payload.lastExecution).publicationId;
  if (!uuid(row.id) || !uuid(actionId) || !uuid(publicationId) ||
      (row.source !== "automatic" && row.source !== "manual") ||
      record(payload.publishPayload).inrAgentActionId !== actionId ||
      !Number.isFinite(Date.parse(row.scheduled_at)) ||
      row.channels?.length !== 1 || !isBoosterPublicationChannel(row.channels[0])) return null;
  return { id: row.id, actionId, publicationId, channel: row.channels[0], time: row.scheduled_at, source: row.source };
}

function candidate(item: Publication) {
  if (item.source !== "app_events" || item.folder !== "publications" || item.status === "draft") return null;
  const event = record(item.raw), payload = record(event.payload), origin = record(payload.origin);
  if (event.module !== "booster" || event.type !== "publish" || origin.source !== "inr_agent" ||
      !uuid(origin.agentActionId) || !uuid(origin.scheduledActionId) ||
      !uuid(item.id) || payload.publication_id !== item.id) return null;
  return { actionId: origin.agentActionId, scheduleId: origin.scheduledActionId };
}

function matchesSlot(item: Publication, row: Slot) {
  const link = candidate(item);
  if (link?.actionId !== row.actionId || link.scheduleId !== row.id || item.id !== row.publicationId) return false;
  const payload = record(record(item.raw).payload);
  const channels = new Set([
    ...(item.channels ?? []),
    ...(Array.isArray(payload.attemptedChannels) ? payload.attemptedChannels : []),
    ...Object.keys(record(payload.results)),
  ]);
  return channels.size === 1 && channels.has(row.channel);
}

function combine<T extends Publication>(members: T[]): T & { publicationMembers: T[] } {
  const first = members[0];
  const firstPayload = record(record(first.raw).payload);
  const results: Json = {}, postByChannel: Json = {};
  const channels: string[] = [], successChannels: string[] = [], failedChannels: string[] = [];
  const entries: unknown[] = [];
  let pendingCount = 0, warningCount = 0;
  let video = false;
  for (const member of members) {
    const channel = member.channels![0];
    const payload = record(record(member.raw).payload), summary = record(payload.summary);
    if (payload.mediaType === "video") video = true;
    channels.push(channel);
    results[channel] = record(payload.results)[channel];
    postByChannel[channel] = record(payload.postByChannel)[channel] ?? payload.post;
    if (member.status === "processing" || member.status === "queued") pendingCount++;
    else if (member.status === "failed" || member.status === "error") failedChannels.push(channel);
    else {
      successChannels.push(channel);
      if (member.status === "partial") failedChannels.push(channel);
    }
    if (Array.isArray(summary.entries)) entries.push(...summary.entries);
    if (typeof summary.warningCount === "number") warningCount += summary.warningCount;
  }
  const allFailed = members.every(item => item.status === "failed" || item.status === "error");
  const status = pendingCount ? "processing" : allFailed ? "failed" : failedChannels.length ? "partial" : "sent";
  // The aggregate is a list projection. Only a member has a mutation target.
  return {
    ...first, channels, target: channels.join(" / "), status, publicationMembers: members,
    raw: { module: "booster", type: "publish", payload: {
      status, channels, attemptedChannels: channels, post: firstPayload.post, postByChannel, results,
      mediaType: video ? "video" : firstPayload.mediaType, origin: { source: "inr_agent" },
      summary: { total: channels.length, successChannels, failedChannels, successCount: successChannels.length,
        failureCount: failedChannels.length, pendingCount, warningCount, entries, allFailed, allSucceeded: status === "sent" },
    } },
  };
}

/** Per-request registry. A scheduled action can fan out to independent
 * publications for channel-specific videos. Only its explicit roster and
 * exact scheduled times bind them back together, never media, text or dates
 * of delivery. All three sources are read under the same active account. */
export class AgentPublicationGroups {
  private readonly rosters = new Map<string, string[]>();
  private readonly slots = new Map<string, Slot | null>();
  private readonly checkedEvents = new Set<string>();

  addActions(rows: { id: string; payload: unknown }[]) {
    for (const row of rows) {
      const ids = record(record(row.payload).scheduledExecution).scheduledActionIds;
      this.rosters.set(row.id, Array.isArray(ids) && ids.length > 1 && ids.length <= 32 &&
        ids.every(uuid) && new Set(ids).size === ids.length ? ids : []);
    }
  }

  addSchedules(rows: Schedule[]) {
    for (const row of rows) this.slots.set(row.id, slot(row));
  }

  private groups(items: Publication[]) {
    const actions = new Set(items.flatMap(item => candidate(item)?.actionId ?? []));
    const groups = new Map<string, Slot[]>();
    for (const actionId of actions) {
      for (const id of this.rosters.get(actionId) ?? []) {
        const row = this.slots.get(id);
        if (row?.actionId !== actionId) continue;
        const key = [actionId, row.source, row.time].join("|");
        const group = groups.get(key) ?? [];
        group.push(row);
        groups.set(key, group);
      }
    }
    return [...groups.values()].filter(rows => rows.length > 1 &&
      new Set(rows.map(row => row.channel)).size === rows.length &&
      new Set(rows.map(row => row.publicationId)).size === rows.length);
  }

  /** Source scans have independent offsets. Fill only missing primary keys
   * before counting visible rows, even when a group straddles a batch. */
  async complete<T extends Publication>(items: T[], read: {
    actions: (ids: string[]) => Promise<{ id: string; payload: unknown }[]>;
    schedules: (ids: string[]) => Promise<Schedule[]>;
    events: (ids: string[]) => Promise<T[]>;
  }) {
    const actions = [...new Set(items.flatMap(item => candidate(item)?.actionId ?? []))];
    if (!actions.length) return [];
    const missingActions = actions.filter(id => !this.rosters.has(id));
    if (missingActions.length) {
      this.addActions(await read.actions(missingActions));
      for (const id of missingActions) if (!this.rosters.has(id)) this.rosters.set(id, []);
    }
    const schedules = [...new Set(actions.flatMap(id => this.rosters.get(id) ?? []))];
    const missingSchedules = schedules.filter(id => !this.slots.has(id));
    if (missingSchedules.length) {
      this.addSchedules(await read.schedules(missingSchedules));
      for (const id of missingSchedules) if (!this.slots.has(id)) this.slots.set(id, null);
    }
    const existing = new Map(items.filter(item => candidate(item)).map(item => [item.id, item]));
    const missing = this.groups(items).filter(rows => rows.some(row => {
      const current = existing.get(row.publicationId);
      return current && matchesSlot(current, row);
    })).flatMap(rows => rows.map(row => row.publicationId))
      .filter(id => !existing.has(id) && !this.checkedEvents.has(id));
    if (!missing.length) return [];
    const events = await read.events(missing);
    for (const id of missing) this.checkedEvents.add(id);
    return events.filter(item => candidate(item));
  }

  group<T extends Publication>(items: T[]): T[] {
    const byId = new Map(items.filter(item => candidate(item)).map(item => [item.id, item]));
    const groups = new Map<string, T[]>();
    for (const rows of this.groups(items)) {
      const members: T[] = [];
      for (const row of rows) {
        const item = byId.get(row.publicationId);
        if (!item || item.channels?.length !== 1 || !matchesSlot(item, row)) break;
        members.push(item);
      }
      if (members.length !== rows.length) continue;
      members.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || a.id.localeCompare(b.id));
      for (const member of members) groups.set(member.id, members);
    }
    return items.flatMap(item => {
      const members = item.source === "app_events" ? groups.get(item.id) : undefined;
      if (!members) return [item];
      return item === members[0] ? [combine(members)] : [];
    });
  }
}

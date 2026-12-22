import type { OutboxItem } from "./mailboxPhase1";

type NormalizeChannel = (channel: string) => string;

/** A group represents a list row only. Never use its payload for actions. */
export function publicationForChannel(
  row: OutboxItem | null,
  channel: string | null | undefined,
  normalizeChannel: NormalizeChannel,
): OutboxItem | null {
  if (!row?.publicationMembers?.length) return row;
  if (!channel) return null;
  const key = normalizeChannel(channel);
  const matches = row.publicationMembers.filter(member =>
    member.channels?.length === 1 && normalizeChannel(member.channels[0]) === key,
  );
  return matches.length === 1 ? matches[0] : null;
}

/** Studio keeps the actual event id, even if a newer channel joins the group. */
export function resolveStudioPublication(
  items: OutboxItem[],
  itemId: string | null | undefined,
  channel: string,
  normalizeChannel: NormalizeChannel,
) {
  if (!itemId) return null;
  const row = items.find(item =>
    item.id === itemId || item.publicationMembers?.some(member => member.id === itemId),
  );
  if (!row) return null;
  const member = publicationForChannel(row, channel, normalizeChannel);
  return member?.id === itemId ? { row, member } : null;
}

/** Update only the affected event and its indicator while history refreshes. */
export function patchPublicationMember(
  row: OutboxItem,
  itemId: string,
  publicationId: string,
  channel: string,
  payload: Record<string, any>,
): OutboxItem {
  if (row.source !== "app_events") return row;
  const members = row.publicationMembers;
  const target = members?.length ? members.find(member => member.id === itemId) : row;
  if (target?.id !== itemId || String(target.raw?.payload?.publication_id || "") !== publicationId) return row;
  const updated = { ...target, raw: { ...target.raw, payload } };
  if (!members?.length) return updated;
  const summary = row.raw.payload;
  return {
    ...row,
    publicationMembers: members.map(member => member === target ? updated : member),
    raw: {
      ...row.raw,
      payload: {
        ...summary,
        results: { ...summary.results, [channel]: payload.results?.[channel] },
      },
    },
  };
}

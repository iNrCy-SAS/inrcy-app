import { readDirectSiteState } from "./siteDirectClient";
import { readSiteDraftRecovery } from "./siteDraftRecoveryClient";
import { readSiteGenerationJournal } from "./siteGenerationRecoveryClient";

// Only the two initial effects of the same workspace can share this read.
// Publication, reconciliation and subsequent navigations always read fresh state.
export function startSiteCreationReads(accountId: string, signal: AbortSignal, canPublish: boolean) {
  const direct = canPublish ? readDirectSiteState(accountId, signal) : null;
  const recovery = Promise.allSettled([
    readSiteDraftRecovery(accountId, signal, direct),
    readSiteGenerationJournal(accountId, signal),
  ]);
  let pending: { direct: typeof direct; recovery: typeof recovery } | null = { direct, recovery };
  return {
    availableFor(account: string, publish: boolean) {
      return account === accountId && canPublish === publish && !signal.aborted && pending !== null;
    },
    directForPreview(account: string) {
      if (account !== accountId || signal.aborted || !pending) return null;
      const read = pending.direct;
      pending.direct = null;
      return read;
    },
    takeRecovery(account: string) {
      if (account !== accountId || signal.aborted || !pending) return null;
      const read = pending;
      pending = null;
      return read;
    },
  };
}
export type SiteCreationReads = ReturnType<typeof startSiteCreationReads>;
